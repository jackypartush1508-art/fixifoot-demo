import { engineFitFields, engineFitBlock, FIT_FIELDS } from './engine-fit.js';
import { hasFitBelowThreshold, isFitBelowThreshold } from './production-gate.js';
// v21: ask the engine for pair/single diagnostics when the customer reaches the foot assessment.
// Real engine data only: if the engine is unreachable or sends no diagnostics, nothing new is shown.
// v21.1: after a 2xx analysis, run POST /run per scanned foot and GET /jobs/{job_id}/verify; the order gate uses the verify result.
import { engineUrl, engineKeyHeaders } from './engine.js';
import { fetchEngineWithRetry } from './engine-retry.js';
import { gcodeReviewBlocked, GCODE_REVIEW_REASON, latestValue, canApproveGcode, getStaffKey, clearStaffKey } from './engine-warnings.js';

const TIMEOUT_MS = 120000;
const RUN_TIMEOUT_MS = 300000;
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

async function request(method, path, fd, timeout, external = null) {
  const ac = new AbortController();
  let t = setTimeout(() => ac.abort(), timeout);
  const abort = () => ac.abort();
  if (external) {
    if (external.aborted) ac.abort();
    else external.addEventListener('abort', abort, { once: true });
  }
  try {
    const init = method === 'POST'
      ? { method, body: fd, signal: ac.signal, headers: engineKeyHeaders() }
      : { method, signal: ac.signal, cache: 'no-store', headers: engineKeyHeaders() };
    const r = await fetchEngineWithRetry(engineUrl() + path, init, {
      onWait: () => clearTimeout(t),
      onResume: () => { clearTimeout(t); t = setTimeout(() => ac.abort(), timeout); }
    });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, json: j };
  } finally {
    clearTimeout(t);
    external?.removeEventListener('abort', abort);
  }
}
const post = (path, fd, timeout = TIMEOUT_MS, external = null) => request('POST', path, fd, timeout, external);
const get = (path, timeout = TIMEOUT_MS, external = null) => request('GET', path, null, timeout, external);

let runProvider = null, runContext = null, runAbort = null, changeTimer = null;
export function setRunRequestProvider(fn) { runProvider = fn; }
function cancelRunRequests() {
  clearTimeout(changeTimer); changeTimer = null;
  runAbort?.abort(); runAbort = null;
}
function configFor(c) {
  if (!runProvider) return null;
  return runProvider(c.sides);
}
function currentContext() {
  const c = runContext;
  return c && c.seq === window.__fixiV21Seq && window.__fixiV21Analysis === c.analysis ? c : null;
}
function lockOrderButtons() {
  for (const id of ['orderBtn', 'sendBtn']) {
    const b = document.querySelector('#' + id);
    if (b) b.disabled = true;
  }
}
export function runSettingsStale() {
  if (!runProvider) return false;
  const p = window.__fixiV21Print;
  if (!p) return false;
  const cfg = runProvider(p.sides || []);
  if (p.waitingForModel) return !!cfg;
  return !cfg || JSON.stringify(cfg) !== JSON.stringify(p.config ?? null);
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
async function runPrintChecks(files, sides, seq, analysis, cfg = null, incompleteOverrides = [], retained = {}) {
  const out = { pending: false, sides, feet: { ...retained }, legacy: false, seq };
  if (cfg) out.config = cfg;
  runAbort = new AbortController();
  const signal = runAbort.signal;
  const completed = new Array(sides.length);
  await Promise.allSettled(sides.map(async (s, index) => {
    if (seq !== window.__fixiV21Seq || signal.aborted) return;
    if (retained[s]) return;
    const foot = { side: s };
    try {
      const fd = new FormData(); fd.append('file', files[s], s.toLowerCase() + '.stl');
      const ch = sideChoice[s];
      fd.append('side', ch ? ch.side : (sideUnreliable(analysis, s, sides) ? 'auto' : s));
      if (ch?.override) fd.append('allow_side_override', 'true');
      if (analysis?.overrides?.orientation) fd.append('allow_orientation_override', 'true');
      foot.sentSide = ch ? ch.side : (sideUnreliable(analysis, s, sides) ? 'auto' : s);
      if (incompleteOverrides.includes(s)) {
        fd.append('staff_override_incomplete', 'true');
        foot.incompleteOverrideSent = true;
      }
      const q = cfg?.[s];
      if (q) {
        fd.append('rx', JSON.stringify(q.rx));
        if (q.shoe != null) fd.append('shoe', String(q.shoe));
        fd.append('length_mode', q.length_mode || 'full');
        fd.append('product_type', q.product_type || 'insole');
        if (q.patient_info) fd.append('patient_info', JSON.stringify(q.patient_info));
        foot.model = q.model;
        foot.shoe = q.shoe ?? null;
        foot.rx = q.rx;
      }
      const r = await post('/run', fd, RUN_TIMEOUT_MS, signal);
      if (seq !== window.__fixiV21Seq || signal.aborted) return;
      foot.runStatus = r.status; foot.run = r.json;
      const j = r.json;
      if (r.status >= 200 && r.status < 300 && (has(j, 'print_ok') || has(j, 'order_ok'))) {
        foot.job_id = j.job_id ?? j.jobId ?? null;
        foot.stl_sha256 = j.stl_sha256 ?? null;
        foot.print_gate = j.print_gate ?? null;
        foot.runPrintOk = j.print_ok === true;
        if (foot.job_id && has(j, 'order_ok')) {
          // /run already contains the order decision. Verification only updates slicing details later.
          foot.fromRun = true;
          foot.verify = compactRun(j);
          foot.verifyPrintOk = j.print_ok === true;
        } else if (foot.job_id) {
          const v = await get('/jobs/' + encodeURIComponent(foot.job_id) + '/verify', TIMEOUT_MS, signal);
          if (seq !== window.__fixiV21Seq || signal.aborted) return;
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
    if (seq !== window.__fixiV21Seq || signal.aborted) return;
    captureModelFields(foot);
    completed[index] = { s, foot };
  })).then(results => {
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
  });
  if (seq !== window.__fixiV21Seq || signal.aborted) {
    out.feet = { ...retained };
    return out;
  }
  for (const item of completed) if (item) out.feet[item.s] = item.foot;
  out.legacy = sides.length > 0 && sides.every(s => out.feet[s]?.legacy);
  return out;
}

// Orders depend on order_ok, or print_ok for engines that do not return order_ok.
// Slicing continues in the background and does not control the order gate.
const SLICE_POLL_MS = 4000, SLICE_WAIT_MS = 600000;
const ok2 = st => typeof st === 'number' && st >= 200 && st < 300;
export function sliceStatus(f) { return f?.verify?.slice_status ?? f?.verify?.print_gate?.slice_status ?? f?.run?.slice_status ?? null; }
export function sliceFields(f) {
  const v = f?.verify && typeof f.verify === 'object' ? f.verify : (f?.run && typeof f.run === 'object' ? f.run : {});
  return {
    slice_status: sliceStatus(f) ?? null,
    print_time_min: typeof v.print_time_min === 'number' && Number.isFinite(v.print_time_min) ? v.print_time_min : null,
    filament_g: typeof v.filament_g === 'number' && Number.isFinite(v.filament_g) ? v.filament_g : null,
    gcode_url: typeof v.gcode_url === 'string' && v.gcode_url ? v.gcode_url : null
  };
}
export function isSlicingReason(r) {
  return typeof r === 'string' && (
    /^slicing (in progress|failed|timeout)$/i.test(r.trim()) ||
    /^G-code check failed:/i.test(r.trim()) ||
    /^Slicing not requested/i.test(r.trim()) ||
    /^slicing status unknown/i.test(r.trim())
  );
}
const hasCheck = f => !!f && (ok2(f.verifyStatus) || (f.fromRun === true && f.verifyStatus === undefined && ok2(f.runStatus)));
export function reasonText(r) {
  if (typeof r === 'string') return r;
  if (!r || typeof r !== 'object') return '';
  const parts = [];
  for (const k of ['code', 'reason', 'error', 'type', 'message', 'detail', 'description']) {
    if (typeof r[k] === 'string' && r[k] && !parts.includes(r[k])) parts.push(r[k]);
    else if (r[k] && typeof r[k] === 'object') {
      const t = reasonText(r[k]); if (t && !parts.includes(t)) parts.push(t);
    }
  }
  for (const [k, v] of Object.entries(r)) {
    if (typeof v === 'number' && /contact|percent|pct/i.test(k)) parts.push(k.replace(/_/g, ' ') + ': ' + v);
  }
  return parts.join(' — ');
}
function indicatesIncomplete(v) {
  if (typeof v === 'string') return /incomplete[_ -]scan/i.test(v);
  if (Array.isArray(v)) return v.some(indicatesIncomplete);
  if (v && typeof v === 'object') return ['code', 'status', 'reason', 'error', 'type', 'id', 'message', 'detail'].some(k => indicatesIncomplete(v[k]));
  return false;
}
export function scanQuality(f) {
  if (!f) return null;
  for (const j of [f.verify, f.run, f]) {
    if (j?.scan_quality && typeof j.scan_quality === 'object') return j.scan_quality;
  }
  return null;
}
export function incompleteOverridden(f) {
  const q = scanQuality(f);
  return !!f?.incompleteOverrideSent && q?.override_used === true;
}
export function isIncompleteReason(r) { return indicatesIncomplete(r); }
export function incompleteScanDetails(f) {
  if (!f || incompleteOverridden(f)) return [];
  const out = [];
  const add = v => { const t = reasonText(v); if (t && !out.includes(t)) out.push(t); };
  let found = false;
  const q = scanQuality(f);
  if (q && q.status && q.status !== 'ok') {
    found = true;
    add(q.status === 'incomplete_scan_suspected' ? 'Suspected incomplete scan' : 'Incomplete scan');
    const pc = v => typeof v === 'number' && Number.isFinite(v) ? (Math.round(v * 10) / 10) + '%' : 'not reported';
    add('Contact: ' + pc(q.contact_pct) + ' · Heel contact: ' + pc(q.heel_contact_pct));
  }
  for (const j of [f.run, f.verify, f]) {
    if (!j || typeof j !== 'object') continue;
    if (j !== f && j.incomplete_scan) {
      found = true; add(j === f ? '' : 'incomplete_scan');
      if (typeof j.incomplete_scan !== 'boolean') add(j.incomplete_scan);
    }
    const pg = j.print_gate && typeof j.print_gate === 'object' ? j.print_gate : null;
    if (pg?.incomplete_scan) { found = true; add('incomplete_scan'); add(pg.incomplete_scan); }
    for (const v of [j.reason, j.reasons, j.error, j.detail, j.code, pg?.reasons, pg?.code, pg?.reason]) {
      for (const x of Array.isArray(v) ? v : [v]) {
        if (indicatesIncomplete(x)) {
          found = true;
          const t = reasonText(x);
          if (!q || !/^incomplete_scan(?:_suspected)?$/i.test(t)) add(x);
        }
      }
    }
  }
  return found ? out : [];
}
function captureModelFields(f) {
  for (const k of ['model_requested', 'model_generated', 'heel_cup_mm', 'scan_quality', 'gcode_needs_review', 'gcode_review_approved', 'engraving_warning']) {
    if (has(f.verify, k) && f.verify[k] !== undefined) f[k] = f.verify[k];
    else if (has(f.run, k) && f.run[k] !== undefined) f[k] = f.run[k];
  }
}
export function modelMismatch(f, chosen = f?.model) {
  if (!f) return null;
  const generated = f.verify?.model_generated ?? f.run?.model_generated ?? f.model_generated;
  if (generated == null || generated === '') return { generated: null, chosen, missing: true };
  for (const src of [f.verify, f.run]) {
    if (has(src, 'model_generated') && src.model_generated != null && src.model_generated !== '' && src.model_generated !== chosen) {
      return { generated: src.model_generated, chosen };
    }
  }
  if (generated !== chosen) return { generated, chosen };
  return null;
}
export function footGateOk(f) {
  if (!f || !ok2(f.runStatus) || !hasCheck(f) || !f.verify || typeof f.verify !== 'object') return false;
  if (gcodeReviewBlocked(f)) return false;
  if (modelMismatch(f) || incompleteScanDetails(f).length || hasFitBelowThreshold(f) || engineFitBlock(f.side || '', engineFitFields(f))) return false;
  const v = f.verify;
  const resp = v;
  if (has(resp, 'order_ok')) {
    if (resp.order_ok !== true) return false;
    const reasons = Array.isArray(v.print_gate?.reasons) ? v.print_gate.reasons : [];
    return !reasons.some(r => !isSlicingReason(r) && !(incompleteOverridden(f) && indicatesIncomplete(r)));
  }
  return v.print_ok === true;
}
function slicingPending(f) {
  if (!f || f.legacy || !f.job_id || !hasCheck(f)) return false;
  const status = sliceStatus(f);
  return status === 'pending' || status === 'queued';
}
function mergeBackgroundVerification(f, v) {
  const before = footGateOk(f);
  const beforeInfo = JSON.stringify([f.verify?.gcode_needs_review, f.verify?.scan_quality, ...FIT_FIELDS.map(k=>f.verify?.[k])]);
  const next = { ...f.verify };
  for (const k of ['slice_status','queue_position','gcode_ok','print_time_min','filament_g','gcode_url','gcode_warnings','gcode_reasons','print_ok','model','model_requested', 'model_generated','incomplete_scan','heel_cup_mm','scan_quality','gcode_needs_review','gcode_review_approved','engraving_warning','print_gate_reasons','order_reasons','order_warnings']) {
    if (has(v, k)) next[k] = v[k];
  }
  for (const k of FIT_FIELDS) if (has(v,k) && v[k] !== undefined) next[k]=v[k];
  if (Array.isArray(v.print_gate_reasons)) {
    const blocking=v.print_gate_reasons.filter(r=>!isSlicingReason(r));
    if (blocking.length) {
      const old=next.print_gate && typeof next.print_gate==='object' ? next.print_gate : {};
      const reasons=[...(Array.isArray(old.reasons)?old.reasons:[])];
      for(const r of blocking) if(!reasons.some(x=>reasonText(x)===reasonText(r))) reasons.push(r);
      next.print_gate={...old,reasons};
      const oldFoot=f.print_gate && typeof f.print_gate==='object' ? f.print_gate : {};
      const footReasons=[...(Array.isArray(oldFoot.reasons)?oldFoot.reasons:[])];
      for(const r of blocking) if(!footReasons.some(x=>reasonText(x)===reasonText(r))) footReasons.push(r);
      f.print_gate={...oldFoot,reasons:footReasons};
    }
  }
  f.verify = next;
  if (incompleteScanDetails({ verify: v }).length) {
    next.reasons = Array.isArray(v.reasons) ? v.reasons : next.reasons;
    if (typeof v.reason === 'string') next.reason = v.reason;
    if (v.code) next.code = v.code;
    if (v.detail) next.detail = v.detail;
    if (v.error && typeof v.error !== 'undefined') next.error = v.error;
    const old = f.print_gate && typeof f.print_gate === 'object' ? f.print_gate : {};
    const reasons = [...(Array.isArray(old.reasons) ? old.reasons : [])];
    for (const r of incompleteScanDetails({ verify: v })) {
      if (!reasons.some(x => reasonText(x) === r)) reasons.push(r);
    }
    f.print_gate = { ...old, reasons, incomplete_scan: true };
  }
  if (has(v, 'order_ok')) {
    // A later verification can close the gate, but cannot open a gate that the run rejected.
    next.order_ok = f.verify.order_ok === false ? false : v.order_ok;
  }
  if (v.print_gate && typeof v.print_gate === 'object' && Array.isArray(v.print_gate.reasons)) {
    const reasons = [...(Array.isArray(next.print_gate?.reasons) ? next.print_gate.reasons : [])];
    for (const r of v.print_gate.reasons) {
      if (!isSlicingReason(r) && !reasons.some(x => reasonText(x) === reasonText(r))) reasons.push(r);
    }
    next.print_gate = { ...(next.print_gate || {}), reasons };
  }
  if (v.print_gate && isFitBelowThreshold(v.print_gate.reasons)) {
    const old = f.print_gate && typeof f.print_gate === 'object' ? f.print_gate : {};
    const reasons = [...(Array.isArray(old.reasons) ? old.reasons : [])];
    for (const r of v.print_gate.reasons) if (isFitBelowThreshold(r) && !reasons.some(x => reasonText(x) === reasonText(r))) reasons.push(r);
    f.print_gate = { ...old, reasons };
  }
  if (v.fit_below_threshold === true) next.fit_below_threshold = true;
  if (v.print_ok === true && (v.gcode_review_approved === true || f.gcodeApproval)) {
    // Only the engine's confirmed approval removes this specific review reason.
    const strip = o => ({...o, reasons:o.reasons.filter(r=>r!==GCODE_REVIEW_REASON)});
    for (const o of [next,f,f.run]) {
      if (!o || typeof o!=='object') continue;
      if (Array.isArray(o.print_gate?.reasons)) o.print_gate=strip(o.print_gate);
      if (Array.isArray(o.print_gate_reasons)) o.print_gate_reasons=o.print_gate_reasons.filter(r=>r!==GCODE_REVIEW_REASON);
    }
    f.gcodeCheckPending=false;
    delete f.gcodeApprovalError;
  }
  captureModelFields(f);
  if (has(v, 'print_ok')) f.verifyPrintOk = v.print_ok === true;
  return before !== footGateOk(f) || beforeInfo !== JSON.stringify([f.verify?.gcode_needs_review, f.verify?.scan_quality]);
}
// Unlocking can still use /run order_ok; verify every new job immediately in the background.
async function verifyNewJobs(p, seq) {
  const active = () => seq === window.__fixiV21Seq && window.__fixiV21Print === p;
  for (const s of p.sides || []) {
    if (!active()) return;
    const f = p.feet?.[s];
    if (!f?.job_id || f.legacy || f.verificationDone || f.fromRun !== true) continue;
    try {
      const v = await get('/jobs/' + encodeURIComponent(f.job_id) + '/verify', TIMEOUT_MS, runAbort?.signal);
      if (!active()) return;
      if (ok2(v.status) && v.json && typeof v.json === 'object') {
        if (!has(v.json, 'model_generated') || v.json.model_generated == null) {
          v.json.model_generated = null;
          delete f.run?.model_generated;
          delete f.model_generated;
        }
        const changed = mergeBackgroundVerification(f, v.json);
        f.verificationDone = true;
        if (changed) fire();
      } else if (v.status === 404 || v.status === 422) {
        f.verifyStatus = v.status;
        f.verify = v.json;
        f.verifyPrintOk = false;
        fire();
      }
    } catch (e) { /* Keep the run decision; restore will verify again. */ }
  }
  if (active()) window.dispatchEvent(new CustomEvent('fixi-slices-updated', { detail: p }));
}
async function pollStatus(f, timeout, signal) {
  const s = await get('/status/' + encodeURIComponent(f.job_id), timeout, signal);
  if (signal?.aborted) return s;
  if (s.status === 404 || s.status === 405 || s.status === 501) {
    return get('/jobs/' + encodeURIComponent(f.job_id) + '/verify', timeout, signal);
  }
  return s;
}
async function pollSlicing(p, seq) {
  delete p.pollTimeout;
  p.backgroundSlicing = true;
  const deadline = Date.now() + SLICE_WAIT_MS;
  const active = () => seq === window.__fixiV21Seq && window.__fixiV21Print === p;
  try {
    while (active()) {
      const waiting = (p.sides || []).map(s => p.feet[s]).filter(slicingPending);
      if (!waiting.length) break;
      if (Date.now() >= deadline) break;
      await new Promise(r => setTimeout(r, Math.min(SLICE_POLL_MS, deadline - Date.now())));
      if (!active()) break;
      if (Date.now() >= deadline) break;
      for (const f of waiting) {
        if (!active()) break;
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        try {
          const v = await pollStatus(f, Math.min(15000, remaining), runAbort?.signal);
          if (!active()) break;
          if (ok2(v.status) && v.json && typeof v.json === 'object') {
            if (mergeBackgroundVerification(f, v.json)) fire();
          }
        } catch (e) { /* Retry background update until the time limit; keep the order gate unchanged. */ }
      }
      if (active()) window.dispatchEvent(new CustomEvent('fixi-slices-updated', { detail: p }));
    }
  } finally {
    p.backgroundSlicing = false;
    if (active()) window.dispatchEvent(new CustomEvent('fixi-slices-updated', { detail: p }));
  }
}
async function finishPrintChecks(p, seq) {
  if (seq !== window.__fixiV21Seq) return;
  delete p.pollTimeout;
  delete p.slicing;
  restoredPreviousPrint = null;
  window.__fixiV21Print = p;
  fire();
  (async () => {
    await verifyNewJobs(p, seq);
    if (seq === window.__fixiV21Seq && window.__fixiV21Print === p && (p.sides || []).some(s => slicingPending(p.feet[s]))) {
      await pollSlicing(p, seq);
    }
  })().catch(e => console.warn('background slicing update', e));
}

async function startConfiguredRuns(c, incompleteOverrides = [], retained = {}) {
  const seq = c.seq;
  const cfg = configFor(c);
  c.key = JSON.stringify(cfg);
  if (runProvider && !cfg) {
    window.__fixiV21Print = { pending: true, waitingForModel: true, sides: c.sides, feet: {}, seq };
    fire();
    return;
  }
  window.__fixiV21Print = { pending: true, sides: c.sides, feet: {}, seq, ...(cfg ? { config: cfg } : {}) };
  const p = await runPrintChecks(c.files, c.sides, seq, c.analysis, cfg, incompleteOverrides, retained);
  if (seq !== window.__fixiV21Seq) return;
  await finishPrintChecks(p, seq);
}

export async function overrideIncompleteScans(slots) {
  const c = currentContext();
  if (!c) return false;
  const previous = window.__fixiV21Print;
  if (!previous || previous.pending || runSettingsStale()) return false;
  const allowed = ['L','R'].filter(s => slots.includes(s) && incompleteScanDetails(previous.feet?.[s]).length > 0);
  if (!allowed.length) return false;
  cancelRunRequests();
  const seq = (window.__fixiV21Seq = (window.__fixiV21Seq || 0) + 1);
  c.seq = seq; c.analysis.seq = seq;
  const cfg = configFor(c); c.key = JSON.stringify(cfg);
  const retained = {};
  for (const s of c.sides) if (!allowed.includes(s) && previous.feet?.[s]) retained[s] = { ...previous.feet[s] };
  restoredPreviousPrint = null;
  window.__fixiV21Print = { pending: true, sides: c.sides, feet: {}, seq, ...(cfg ? { config: cfg } : {}) };
  lockOrderButtons(); fire();
  inflight = startConfiguredRuns(c, allowed, retained).catch(e => {
    if (seq === window.__fixiV21Seq) {
      window.__fixiV21Print = { pending: false, sides: c.sides, legacy: false, seq, config: cfg, feet: Object.fromEntries(c.sides.map(s => [s, { side: s, runStatus: 0, verifyPrintOk: false }])) };
      fire();
    }
  });
  await inflight;
  return true;
}

export function syncRunSettings() {
  const c = currentContext(); if (!c || !runProvider) return;
  const cfg = configFor(c), key = JSON.stringify(cfg);
  if (key === c.key) return;
  cancelRunRequests();
  const seq = (window.__fixiV21Seq = (window.__fixiV21Seq || 0) + 1);
  c.seq = seq; c.analysis.seq = seq; c.key = key;
  restoredPreviousPrint = null;
  window.__fixiV21Print = { pending: true, waitingForModel: !cfg, sides: c.sides, feet: {}, seq, ...(cfg ? { config: cfg } : {}) };
  lockOrderButtons();
  fire();
  if (!cfg) { inflight = Promise.resolve(null); return; }
  inflight = new Promise(resolve => {
    changeTimer = setTimeout(async () => {
      changeTimer = null;
      try {
        if (seq === window.__fixiV21Seq && runContext === c) await startConfiguredRuns(c);
      } catch (e) {
        if (seq === window.__fixiV21Seq) {
          window.__fixiV21Print = { pending: false, sides: c.sides, legacy: false, seq, config: cfg, feet: Object.fromEntries(c.sides.map(s => [s, { side: s, runStatus: 0, verifyPrintOk: false }])) };
          fire();
        }
      }
      resolve(null);
    }, 700);
  });
}

export async function fetchAnalysisDiagnostics(A, force = false) {
  if ((A.state.pendingRescan || []).some(s => !A.state.feet[s])) return null;
  const st = A.state, files = A.rawMeshFiles ? A.rawMeshFiles() : {};
  const sides = ['L', 'R'].filter(s => files[s]);
  if (!sides.length) return null;
  const key = sides.map(s => s + ':' + (st.feet[s]?.mapId || '') + ':' + (st.rawScans?.[s]?.name || '')).join('|') + '|' + engineUrl() + '|o' + (overrides.side ? 1 : 0) + (overrides.orientation ? 1 : 0) + '|c' + JSON.stringify(sideChoice);
  if (key === lastKey && !force) return inflight;
  lastKey = key;
  cancelRunRequests(); runContext = null;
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
        runContext = { files, sides, analysis: window.__fixiV21Analysis, seq, key: null };
        await startConfiguredRuns(runContext);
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
  for (const k of ['job_id', 'jobId', 'stl_sha256', 'print_ok', 'print_gate', 'side_warning', 'orientation_warning',  'error', 'status', 'slice_status', 'gcode_ok', 'print_time_min', 'filament_g', 'gcode_url', 'stl_print_ok', 'order_ok', 'queue_position', 'gcode_warnings', 'gcode_reasons', 'model', 'model_requested', 'model_generated', 'incomplete_scan', 'reason', 'reasons', 'code', 'detail', 'heel_cup_mm', 'scan_quality', 'gcode_needs_review', 'fit_below_threshold', 'overall_fit_pct', 'fit_zones', 'fit_threshold_pct', 'fit_ok', 'print_gate_reasons','gcode_review_approved','engraving_warning','order_reasons','order_warnings']) if (has(j, k)) out[k] = j[k];
  if (j.effective_params && typeof j.effective_params === 'object') out.effective_params = { heel_cup_depth_mm: j.effective_params.heel_cup_depth_mm ?? null };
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
    print = { ...(p.warningsAck ? {warningsAck:p.warningsAck} : {}), pending: interrupted, sides: p.sides || [], legacy: !!p.legacy, feet: {}, ...(p.config ? { config: p.config } : {}), ...(p.waitingForModel ? { waitingForModel: true } : {}) };
    if (!interrupted) for (const s of p.sides || []) {
      const f = p.feet?.[s]; if (!f) continue;
      print.feet[s] = { ...f, run: compactRun(f.run), verify: compactRun(f.verify) };
      delete print.feet[s].gcodeApprovalBusy;
      // Preserve the field's presence for legacy detection.
      if (has(f.run, 'print_ok')) print.feet[s].run.print_ok = f.run.print_ok;
      if (has(f.run, 'order_ok')) print.feet[s].run.order_ok = f.run.order_ok;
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
  cancelRunRequests(); runContext = null;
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
  const cfgNow = runProvider ? runProvider(sides) : null;
  const sameConfig = !runProvider || (!!cfgNow && JSON.stringify(previous?.config ?? null) === JSON.stringify(cfgNow));
  const ctx = runContext = { files, sides, analysis: a, seq, key: JSON.stringify(cfgNow) };
  window.__fixiV21Print = { pending: true, waitingForModel: !!runProvider && !cfgNow, sides, feet: {}, seq, ...(cfgNow ? { config: cfgNow } : {}) };
  runAbort = new AbortController();
  const restoreSignal = runAbort.signal;
  restoredPreviousPrint = sameConfig && previous && !previous.pending ? previous : null;
  inflight = (async () => {
    try {
      let p;
      if (runProvider && !cfgNow) {
        await startConfiguredRuns(ctx);
        return d;
      } else if (sameConfig && previous && !previous.pending && previous.sides && sides.every(s => previous.feet?.[s])) {
        p = { ...previous, pending: false, seq, feet: {} };
        for (const s of sides) {
          const f = { ...previous.feet[s] };
          if (!f.legacy && f.runStatus >= 200 && f.runStatus < 300 && f.job_id) {
            try {
              const v = await get('/jobs/' + encodeURIComponent(f.job_id) + '/verify', TIMEOUT_MS, restoreSignal);
              if (seq !== window.__fixiV21Seq) return d;
              delete f.fromRun;
              f.verifyStatus = v.status; f.verify = v.json;
              f.verifyPrintOk = v.status >= 200 && v.status < 300 && !!v.json && typeof v.json === 'object' && v.json.print_ok === true;
              if (v.status >= 200 && v.status < 300 && v.json && typeof v.json === 'object') {
                if (v.json.stl_sha256) f.stl_sha256 = v.json.stl_sha256;
                if (v.json.print_gate && typeof v.json.print_gate === 'object') f.print_gate = v.json.print_gate;
                if (!has(v.json, 'model_generated') || v.json.model_generated == null) {
                  f.verify = { ...f.verify, model_generated: null };
                  delete f.run?.model_generated;
                  delete f.model_generated;
                }
                f.verificationDone = true;
                captureModelFields(f);
              }
            } catch (e) { delete f.fromRun; f.verifyStatus = 0; f.verify = null; f.verifyPrintOk = false; }
          }
          p.feet[s] = f;
        }
      } else {
        restoredPreviousPrint = null;
        p = await runPrintChecks(files, sides, seq, a, cfgNow);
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

// The POST records staff approval. Only a fresh engine status can unlock printing.
export async function approveGcode(jobId, by) {
  const p=window.__fixiV21Print;
  const f=Object.values(p?.feet||{}).find(x=>x?.job_id===jobId);
  const seq=window.__fixiV21Seq;
  const stored=()=>window.__fixiApp?.crmAll?.() || [];
  const storedJob=stored().flatMap(c=>c.orders||[]).flatMap(o=>Object.values(o.engineJob?.jobs||{})).find(j=>j?.job_id===jobId);
  if (!f && !storedJob) return {ok:false,error:'Load the order and run the print check again.'};
  const target=f || storedJob;
  if(target.gcodeApprovalBusy)return {ok:false,error:'G-code approval is already in progress.'};
  if(!canApproveGcode(target))return {ok:false,error:'This printer file does not need G-code approval.'};
  const staffKey=getStaffKey();
  if(!staffKey)return {ok:false,needsStaffKey:true,error:'Enter the staff key to approve G-code.'};
  const active=()=>!f || (seq===window.__fixiV21Seq && window.__fixiV21Print===p && Object.values(p.feet||{}).includes(f));
  const notify=()=>window.dispatchEvent(new CustomEvent('fixi-warnings-changed'));
  target.gcodeApprovalBusy=true;
  delete target.gcodeApprovalError;
  notify();
  try {
    {
      const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),30000);
      let r;
      try {
        r=await fetchEngineWithRetry(engineUrl()+'/jobs/'+encodeURIComponent(jobId)+'/approve-gcode',{
          method:'POST',headers:{'Content-Type':'application/json',...engineKeyHeaders(),'X-Staff-Key':staffKey},
          body:JSON.stringify({staff:by||'Staff'}),signal:ac.signal
        });
      } finally {clearTimeout(timer);}
      if(r.status===401||r.status===403){
        clearStaffKey();
        target.gcodeApprovalError='Staff key missing or wrong';
        return {ok:false,needsStaffKey:true,error:target.gcodeApprovalError};
      }
      if(r.status===503){
        target.gcodeApprovalError='G-code approval is not set up on the engine yet. Ask the engine admin to configure the staff key.';
        return {ok:false,error:target.gcodeApprovalError};
      }
      if(r.status===404){
        target.gcodeApprovalError='G-code approval failed: the job was not found on the engine. Run the print check again.';
        return {ok:false,error:target.gcodeApprovalError};
      }
      let j=null;try{j=await r.json();}catch{}
      if(!r.ok || j?.approved!==true || j.job_id!==jobId || !j.by || j.ts==null || j.ts==='') {
        target.gcodeApprovalError='The engine did not record the G-code approval. Try again.';
        return {ok:false,error:target.gcodeApprovalError};
      }
      target.gcodeApproval={by:j.by,at:j.ts,job_id:jobId};
    }
    target.gcodeCheckPending=true;
    const status=await get('/status/'+encodeURIComponent(jobId),TIMEOUT_MS,f?runAbort?.signal:null);
    if(!active())return {ok:false,error:'The job changed. Check the current print file.'};
    const v=status.json;
    if(!ok2(status.status)||!v||typeof v!=='object'||(v.job_id&&v.job_id!==jobId)) {
      target.gcodeApprovalError='Approval recorded, but engine status could not be checked. Printing remains locked.';
      saveApprovalRecords(jobId,target,null);
      return {ok:false,error:target.gcodeApprovalError};
    }
    if(f)mergeBackgroundVerification(f,v.print_ok===undefined?{...v,print_ok:false}:v);
    if(v.print_ok!==true) {
      target.gcodeApprovalError='Approval recorded. The engine still reports that this printer file is not ready.';
      saveApprovalRecords(jobId,target,v);
      return {ok:false,error:target.gcodeApprovalError};
    }
    target.gcodeCheckPending=false;
    delete target.gcodeApprovalError;
    saveApprovalRecords(jobId,target,v);
    return {ok:true};
  } catch(e) {
    target.gcodeApprovalError='Could not confirm G-code approval with the engine. Printing remains locked.';
    if(target.gcodeApproval)saveApprovalRecords(jobId,target,null);
    return {ok:false,error:target.gcodeApprovalError};
  } finally {
    target.gcodeApprovalBusy=false;
    window.__fixiApp?.persistWarningSession?.();
    notify();
    if(active())fire();
  }
}
function saveApprovalRecords(jobId,target,v) {
  const A=window.__fixiApp;if(!A)return;
  const list=A.crmAll(),changed=[];
  for(const c of list||[])for(const o of c.orders||[]){
    let hit=false;
    for(const j of Object.values(o.engineJob?.jobs||{})){
      if(j?.job_id!==jobId)continue;
      hit=true;
      j.gcode_approval={...target.gcodeApproval};
      j.gcodeApproval={...target.gcodeApproval};
      if(v){
        for(const k of ['print_ok','gcode_needs_review','gcode_review_approved','gcode_warnings','engraving_warning','slice_status','gcode_url']){
          if(Object.prototype.hasOwnProperty.call(v,k))j[k]=v[k];
        }
        if(v.order_ok===false)j.order_ok=false;
        if(v.print_ok===true&&(v.gcode_review_approved===true||target.gcodeApproval)){
          if(Array.isArray(j.print_gate?.reasons))j.print_gate={...j.print_gate,reasons:j.print_gate.reasons.filter(r=>r!==GCODE_REVIEW_REASON)};
          if(Array.isArray(j.print_gate_reasons))j.print_gate_reasons=j.print_gate_reasons.filter(r=>r!==GCODE_REVIEW_REASON);
        }
      }
      j.gcodeCheckPending=v?.print_ok!==true;
    }
    if(hit){
      o.engineJob.print_ok=Object.values(o.engineJob.jobs).every(j=>j?.print_ok===true);
      changed.push(o);
    }
  }
  if(changed.length){
    A.crmSave(list);
  }
  // Cloud copies are persisted by the app.
  A.persistApprovedOrders?.(changed);
}
