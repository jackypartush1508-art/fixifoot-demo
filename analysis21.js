// v21: ask the engine for pair/single diagnostics when the customer reaches the foot assessment.
// Real engine data only: if the engine is unreachable or sends no diagnostics, nothing new is shown.
// v21.1: after a 2xx analysis, run POST /run per scanned foot and GET /jobs/{job_id}/verify; the order gate uses the verify result.
import { engineUrl, engineKeyHeaders } from './engine.js';

const TIMEOUT_MS = 60000;
const RUN_TIMEOUT_MS = 180000;
let lastKey = null, inflight = null;
let overrides = { side: false, orientation: false };
// Staff choices for /run side per slot: { L: { side: 'L'|'R', override: bool } }
let sideChoice = {};
export function setRunSideChoice(slot, side, override = false) { if (side) sideChoice[slot] = { side, override: !!override }; else delete sideChoice[slot]; lastKey = null; }
export function resetRunSideChoices() { sideChoice = {}; }
export function runSideChoice(slot) { return sideChoice[slot] ? sideChoice[slot].side : null; }

// Engine 8001 (Stage 4b) accepts these event types (api/kpi.py VALID_EVENTS). scan_done is not accepted and stays off.
const KPI_ALLOWED = new Set(['scan_started', 'analysis_viewed', 'order_placed', 'reprint_requested', 'model_chosen', 'pdf_downloaded', 'shared']);
export function kpiEvent(event_type, meta) {
  if (!KPI_ALLOWED.has(event_type)) return;
  try {
    let sid = sessionStorage.getItem('fxKpiSession'); if (!sid) { sid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()); sessionStorage.setItem('fxKpiSession', sid); }
    const body = JSON.stringify({ session_id: sid, event_type, branch: localStorage.getItem('fxBranch') || undefined, model: meta?.model, meta: meta || undefined });
    fetch(engineUrl() + '/kpi/event', { method: 'POST', headers: { 'Content-Type': 'application/json', ...engineKeyHeaders() }, body, keepalive: true }).catch(() => {});
  } catch {}
}

export function setAnalysisOverride(kind, on = true) { overrides = { ...overrides, [kind]: !!on }; lastKey = null; }
export function resetAnalysisOverrides() { overrides = { side: false, orientation: false }; sideChoice = {}; lastKey = null; }
export function analysisOverrides() { return { ...overrides }; }

async function post(path, fd, timeout = TIMEOUT_MS) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetch(engineUrl() + path, { method: 'POST', body: fd, signal: ac.signal, headers: engineKeyHeaders() });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, json: j };
  } finally { clearTimeout(t); }
}
async function get(path, timeout = TIMEOUT_MS) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetch(engineUrl() + path, { method: 'GET', signal: ac.signal, cache: 'no-store', headers: engineKeyHeaders() });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, json: j };
  } finally { clearTimeout(t); }
}

const has = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const fire = () => { try { window.dispatchEvent(new CustomEvent('fixi-analysis', { detail: window.__fixiV21Analysis })); } catch {} };

// POST /run for each scanned foot, then GET /jobs/{job_id}/verify. Result: window.__fixiV21Print.
// Send side=auto when the analysis could not determine that slot's side reliably, so /run answers
// "staff must choose Left or Right" and staff picks the side (instead of silently trusting the slot).
function sideUnreliable(analysis, s, sides) {
  const j = analysis?.json; if (!j || typeof j !== 'object') return false;
  const w = String(j.side_warning ?? j.diagnostics?.side_warning ?? '');
  if (sides.length === 2) return new RegExp('side of the scan in the ' + (s === 'L' ? 'left' : 'right') + ' slot could not be determined', 'i').test(w);
  const one = j.side_warning ?? j.diagnostics?.side_warning;
  return typeof one === 'string' && /could not be (determined|confirmed)/i.test(one);
}
async function runPrintChecks(files, sides, seq, analysis) {
  const out = { pending: false, sides, feet: {}, legacy: false, seq };
  for (const s of sides) {
    const foot = { side: s };
    try {
      const fd = new FormData(); fd.append('file', files[s], s.toLowerCase() + '.stl');
      const ch = sideChoice[s];
      fd.append('side', ch ? ch.side : (sideUnreliable(analysis, s, sides) ? 'auto' : s));
      if (ch?.override) fd.append('allow_side_override', 'true');
      foot.sentSide = ch ? ch.side : (sideUnreliable(analysis, s, sides) ? 'auto' : s);
      const r = await post('/run', fd, RUN_TIMEOUT_MS);
      foot.runStatus = r.status; foot.run = r.json;
      const j = r.json;
      if (r.status >= 200 && r.status < 300 && has(j, 'print_ok')) {
        foot.job_id = j.job_id ?? j.jobId ?? null;
        foot.stl_sha256 = j.stl_sha256 ?? null;
        foot.print_gate = j.print_gate ?? null;
        foot.runPrintOk = j.print_ok === true;
        if (foot.job_id) {
          const v = await get('/jobs/' + encodeURIComponent(foot.job_id) + '/verify');
          foot.verifyStatus = v.status; foot.verify = v.json;
          if (v.status >= 200 && v.status < 300 && v.json && typeof v.json === 'object') {
            foot.verifyPrintOk = v.json.print_ok === true;
            if (v.json.stl_sha256) foot.stl_sha256 = v.json.stl_sha256;
            if (v.json.print_gate && typeof v.json.print_gate === 'object') foot.print_gate = v.json.print_gate;
          } else foot.verifyPrintOk = false;
        } else { foot.verifyStatus = 404; foot.verifyPrintOk = false; }
      } else if (r.status >= 200 && r.status < 300) {
        foot.legacy = true; // 2xx /run without a print_ok field: older engine
      }
    } catch (e) { foot.runStatus = 0; foot.error = String(e?.name || e); }
    out.feet[s] = foot;
  }
  out.legacy = sides.length > 0 && sides.every(s => out.feet[s]?.legacy);
  return out;
}

// Default: the order unlocks only after slicing is done and the engine verifies print_ok.
// Set to false to allow ordering once the STL itself passes; slicing then continues in the background.
export const GATE_REQUIRE_SLICE = true;
const SLICE_POLL_MS = 3000, SLICE_WAIT_MS = 240000;
const ok2 = st => typeof st === 'number' && st >= 200 && st < 300;
export function sliceStatus(f) { return f?.verify?.slice_status ?? f?.verify?.print_gate?.slice_status ?? null; }
export function sliceFields(f) {
  const v = f?.verify && typeof f.verify === 'object' ? f.verify : {};
  return {
    slice_status: sliceStatus(f) ?? f?.run?.slice_status ?? null,
    print_time_min: typeof v.print_time_min === 'number' && Number.isFinite(v.print_time_min) ? v.print_time_min : null,
    filament_g: typeof v.filament_g === 'number' && Number.isFinite(v.filament_g) ? v.filament_g : null,
    gcode_url: typeof v.gcode_url === 'string' && v.gcode_url ? v.gcode_url : null
  };
}
export function footGateOk(f) {
  if (!f || !ok2(f.runStatus) || !ok2(f.verifyStatus) || !f.verify || typeof f.verify !== 'object') return false;
  const v = f.verify;
  if (GATE_REQUIRE_SLICE) return f.verifyPrintOk === true && v.print_ok === true && sliceStatus(f) === 'done';
  if (v.stl_print_ok !== true) return false;
  if (f.stl_sha256 && v.stl_sha256 && f.stl_sha256 !== v.stl_sha256) return false;
  const reasons = Array.isArray(v.print_gate?.reasons) ? v.print_gate.reasons : [];
  const sliceOnly = r => typeof r === 'string' && (/^slicing (in progress|failed|timeout)$/i.test(r.trim()) || /^G-code check failed:/i.test(r.trim()));
  if (reasons.some(r => !sliceOnly(r))) return false;
  if (v.print_ok === true) return true;
  // Print verification can be false solely because slicing is pending or its G-code check failed.
  return reasons.length > 0;
}
function slicingPending(f) {
  if (!f || f.legacy || !f.job_id || !ok2(f.verifyStatus)) return false;
  const v = f.verify;
  if (!v || typeof v !== 'object') return false;
  const status = sliceStatus(f);
  if (status !== null) return status === 'pending';
  const reasons = v.print_gate?.reasons;
  return Array.isArray(reasons) && reasons.some(r => typeof r === 'string' && /^slicing in progress$/i.test(r.trim()));
}
async function waitForSlicing(p, seq) {
  p.pollTimeout = false;
  const deadline = Date.now() + SLICE_WAIT_MS;
  while (seq === window.__fixiV21Seq) {
    const waiting = (p.sides || []).map(s => p.feet[s]).filter(slicingPending);
    if (!waiting.length) break;
    if (Date.now() >= deadline) { p.pollTimeout = true; break; }
    await new Promise(r => setTimeout(r, Math.min(SLICE_POLL_MS, deadline - Date.now())));
    for (const f of waiting) {
      if (seq !== window.__fixiV21Seq) return p;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      try {
        const v = await get('/jobs/' + encodeURIComponent(f.job_id) + '/verify', Math.min(15000, remaining));
        if (seq !== window.__fixiV21Seq) return p;
        f.verifyStatus = v.status; f.verify = v.json;
        f.verifyPrintOk = ok2(v.status) && !!v.json && typeof v.json === 'object' && v.json.print_ok === true;
        if (ok2(v.status) && v.json && typeof v.json === 'object') {
          if (v.json.stl_sha256) f.stl_sha256 = v.json.stl_sha256;
          if (v.json.print_gate && typeof v.json.print_gate === 'object') f.print_gate = v.json.print_gate;
        }
      } catch (e) {
        if (seq !== window.__fixiV21Seq) return p;
        if (Date.now() >= deadline) { p.pollTimeout = true; break; }
        f.verifyStatus = 0; f.verify = null; f.verifyPrintOk = false;
      }
    }
    window.dispatchEvent(new CustomEvent('fixi-slices-updated', { detail: p }));
    if (p.pollTimeout) break;
  }
  return p;
}
async function finishPrintChecks(p, seq) {
  if (seq !== window.__fixiV21Seq) return;
  const waiting = (p.sides || []).some(s => slicingPending(p.feet[s]));
  if (waiting && !GATE_REQUIRE_SLICE) {
    restoredPreviousPrint = null;
    window.__fixiV21Print = p;
    fire();
    waitForSlicing(p, seq).then(() => {
      if (seq === window.__fixiV21Seq && window.__fixiV21Print === p) fire();
    }).catch(() => {});
    return;
  }
  if (waiting) {
    // Save existing jobs so a refresh during slicing verifies them again instead of rerunning.
    restoredPreviousPrint = p;
    window.__fixiV21Print = { ...window.__fixiV21Print, pending: true, slicing: true, sides: p.sides, seq };
    fire();
    await waitForSlicing(p, seq);
    if (seq !== window.__fixiV21Seq) return;
  }
  restoredPreviousPrint = null;
  window.__fixiV21Print = p;
  fire();
}

export async function fetchAnalysisDiagnostics(A, force = false) {
  if ((A.state.pendingRescan || []).some(s => !A.state.feet[s])) return null;
  const st = A.state, files = A.rawMeshFiles ? A.rawMeshFiles() : {};
  const sides = ['L', 'R'].filter(s => files[s]);
  if (!sides.length) return null;
  const key = sides.map(s => s + ':' + (st.feet[s]?.mapId || '') + ':' + (st.rawScans?.[s]?.name || '')).join('|') + '|' + engineUrl() + '|o' + (overrides.side ? 1 : 0) + (overrides.orientation ? 1 : 0) + '|c' + JSON.stringify(sideChoice);
  if (key === lastKey && !force) return inflight;
  lastKey = key;
  const initialSignature = scanSignature(st);
  const seq = (window.__fixiV21Seq = (window.__fixiV21Seq || 0) + 1);
  inflight = (async () => {
    let d = null;
    try {
      let res;
      if (sides.length === 2) {
        const fd = new FormData(); fd.append('left_file', files.L, 'left.stl'); fd.append('right_file', files.R, 'right.stl');
        if (overrides.side) fd.append('allow_side_override', 'true');
        if (overrides.orientation) fd.append('allow_orientation_override', 'true');
        res = await post('/analyze-pair', fd);
      } else {
        const fd = new FormData(); fd.append('file', files[sides[0]], sides[0].toLowerCase() + '.stl'); fd.append('side', sides[0]);
        res = await post('/analyze', fd);
      }
      if (seq !== window.__fixiV21Seq) return null;
      restoredPreviousPrint = null;
      window.__fixiV21Analysis = { status: res?.status ?? 0, json: res?.json ?? null, sides, overrides: { ...overrides }, seq, scanSignature: initialSignature };
      const ok = res?.status >= 200 && res?.status < 300;
      window.__fixiV21Print = ok ? { pending: true, sides, feet: {}, seq } : null;
      fire();
      const j = res?.json;
      d = j && typeof j === 'object' ? (j.diagnostics || j.analysis?.diagnostics || null) : null;
      if (res?.status === 200 && d && typeof d === 'object') {
        st.diagnostics = d;
        if (j.jobId || j.job_id) st.analysisJobId = j.jobId || j.job_id;
        try { window.__fixiV20?.captureEngineDiagnostics(sides.length === 2 ? null : sides[0], j); } catch {}
        try { window.__fixiV20?.renderV20Analysis(); } catch {}
      }
      if (ok) {
        const p = await runPrintChecks(files, sides, seq, window.__fixiV21Analysis);
        if (seq !== window.__fixiV21Seq) return d;
        await finishPrintChecks(p, seq);
        if (seq !== window.__fixiV21Seq) return d;
      }
      return d && typeof d === 'object' ? d : null;
    } catch (e) {
      if (seq !== window.__fixiV21Seq) return null;
      window.__fixiV21Analysis = { status: 0, error: String(e?.name || e), sides, seq, scanSignature: initialSignature }; window.__fixiV21Print = null; fire(); return null;
    }
  })();
  return inflight;
}

/* ---------------- v21.2: persist engine analysis and print gate across refresh ---------------- */
function scanSignature(st) {
  return ['L', 'R'].filter(s => st.feet?.[s]).map(s => s + ':' + (st.feet[s].source || '') + ':' + (st.feet[s].mapId || '') + ':' + (st.feet[s].file || '')).join('|');
}
function cacheKey(st, sides) {
  return sides.map(s => s + ':' + (st.feet[s]?.mapId || '') + ':' + (st.rawScans?.[s]?.name || '')).join('|') + '|' + engineUrl() + '|o' + (overrides.side ? 1 : 0) + (overrides.orientation ? 1 : 0) + '|c' + JSON.stringify(sideChoice);
}
function compactRun(j) {
  if (!j || typeof j !== 'object') return null;
  const out = {};
  for (const k of ['job_id', 'jobId', 'stl_sha256', 'print_ok', 'print_gate', 'side_warning', 'orientation_warning',  'error', 'status', 'slice_status', 'gcode_ok', 'print_time_min', 'filament_g', 'gcode_url', 'stl_print_ok', 'gcode_reasons']) if (has(j, k)) out[k] = j[k];
  if (j.diagnostics && typeof j.diagnostics === 'object') out.diagnostics = { side_warning: j.diagnostics.side_warning ?? null, orientation_warning: j.diagnostics.orientation_warning ?? null };
  return out;
}
let restoredPreviousPrint = null;
export function snapshotEngineSession(st) {
  const a = window.__fixiV21Analysis;
  if (!a || (st.pendingRescan || []).some(s => !st.feet?.[s])) return null;
  const signature = scanSignature(st);
  if (a.scanSignature && a.scanSignature !== signature) return null;
  let p = window.__fixiV21Print;
  let interrupted = !!p?.pending;
  if (interrupted && restoredPreviousPrint) { p = restoredPreviousPrint; interrupted = false; }
  let print = null;
  if (p) {
    print = { pending: interrupted, sides: p.sides || [], legacy: !!p.legacy, feet: {} };
    if (!interrupted) for (const s of p.sides || []) {
      const f = p.feet?.[s]; if (!f) continue;
      print.feet[s] = { ...f, run: compactRun(f.run), verify: compactRun(f.verify) };
      // Preserve the field's presence for legacy detection.
      if (has(f.run, 'print_ok')) print.feet[s].run.print_ok = f.run.print_ok;
    }
  }
  return JSON.parse(JSON.stringify({
    signature, engine: engineUrl(),
    analysis: { ...a, seq: 0 },
    diagnostics: st.diagnostics || null,
    analysisJobId: st.analysisJobId || null,
    overrides, sideChoice, print
  }));
}
export function restoreEngineSession(A, saved) {
  const st = A.state;
  if (!saved || !saved.analysis || saved.engine !== engineUrl() || saved.signature !== scanSignature(st)) return false;
  if ((st.pendingRescan || []).some(s => !st.feet?.[s])) return false;
  const files = A.rawMeshFiles ? A.rawMeshFiles() : {};
  const sides = ['L', 'R'].filter(s => files[s]);
  if (!sides.length) return false;
  overrides = { side: !!saved.overrides?.side, orientation: !!saved.overrides?.orientation };
  sideChoice = saved.sideChoice && typeof saved.sideChoice === 'object' ? saved.sideChoice : {};
  const seq = (window.__fixiV21Seq = (window.__fixiV21Seq || 0) + 1);
  const a = { ...saved.analysis, seq };
  window.__fixiV21Analysis = a;
  const orderButton = document.querySelector('#orderBtn');
  if (orderButton) orderButton.disabled = true;
  const ok = a.status >= 200 && a.status < 300;
  const d = ok ? (saved.diagnostics || a.json?.diagnostics || a.json?.analysis?.diagnostics || null) : null;
  if (d) {
    st.diagnostics = d;
    if (saved.analysisJobId) st.analysisJobId = saved.analysisJobId;
    try { window.__fixiV20?.captureEngineDiagnostics(sides.length === 2 ? null : sides[0], { diagnostics: d }); } catch {}
  }
  lastKey = cacheKey(st, sides);
  if (!ok) { window.__fixiV21Print = null; inflight = Promise.resolve(null); return true; }

  const previous = saved.print;
  window.__fixiV21Print = { pending: true, sides, feet: {}, seq,
    slicing: GATE_REQUIRE_SLICE && !!(saved.print && !saved.print.pending && Object.values(saved.print.feet || {}).some(slicingPending)) };
  restoredPreviousPrint = previous && !previous.pending ? previous : null;
  inflight = (async () => {
    try {
      let p;
      if (previous && !previous.pending && previous.sides && sides.every(s => previous.feet?.[s])) {
        p = { ...previous, pending: false, seq, feet: {} };
        for (const s of sides) {
          const f = { ...previous.feet[s] };
          if (!f.legacy && f.runStatus >= 200 && f.runStatus < 300 && f.job_id) {
            try {
              const v = await get('/jobs/' + encodeURIComponent(f.job_id) + '/verify');
              if (seq !== window.__fixiV21Seq) return d;
              f.verifyStatus = v.status; f.verify = v.json;
              f.verifyPrintOk = v.status >= 200 && v.status < 300 && !!v.json && typeof v.json === 'object' && v.json.print_ok === true;
              if (v.status >= 200 && v.status < 300 && v.json && typeof v.json === 'object') {
                if (v.json.stl_sha256) f.stl_sha256 = v.json.stl_sha256;
                if (v.json.print_gate && typeof v.json.print_gate === 'object') f.print_gate = v.json.print_gate;
              }
            } catch (e) { f.verifyStatus = 0; f.verify = null; f.verifyPrintOk = false; }
          }
          p.feet[s] = f;
        }
      } else {
        restoredPreviousPrint = null;
        p = await runPrintChecks(files, sides, seq, a);
      }
      if (seq !== window.__fixiV21Seq) return d;
      await finishPrintChecks(p, seq);
    } catch (e) {
      if (seq !== window.__fixiV21Seq) return d;
      restoredPreviousPrint = null;
      window.__fixiV21Print = { pending: false, sides, legacy: false, seq, feet: Object.fromEntries(sides.map(s => [s, { side: s, runStatus: 0, verifyPrintOk: false }])) };
      fire();
    }
    return d;
  })();
  return true;
}

export function retrySliceVerification(A) {
  const p = window.__fixiV21Print;
  const a = window.__fixiV21Analysis;
  if (!p || p.pending || !p.pollTimeout || !a) return null;
  return restoreEngineSession(A, snapshotEngineSession(A.state));
}
