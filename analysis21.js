// v21: ask the engine for pair/single diagnostics when the customer reaches the foot assessment.
// Real engine data only: if the engine is unreachable or sends no diagnostics, nothing new is shown.
import { engineUrl } from './engine.js';

const TIMEOUT_MS = 60000;
let lastKey = null, inflight = null;

// 8001 accepts only these event types (api/kpi.py VALID_EVENTS); others would answer 422 and log a console error, so they wait for the engine.
const KPI_ALLOWED = new Set(['scan_started', 'analysis_viewed', 'order_placed', 'reprint_requested']);
export function kpiEvent(event_type, meta) {
  if (!KPI_ALLOWED.has(event_type)) return;
  try {
    let sid = sessionStorage.getItem('fxKpiSession'); if (!sid) { sid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()); sessionStorage.setItem('fxKpiSession', sid); }
    const body = JSON.stringify({ session_id: sid, event_type, branch: localStorage.getItem('fxBranch') || undefined, model: meta?.model, meta: meta || undefined });
    fetch(engineUrl() + '/kpi/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  } catch {}
}

async function post(path, fd) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(engineUrl() + path, { method: 'POST', body: fd, signal: ac.signal });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, json: j };
  } finally { clearTimeout(t); }
}

export async function fetchAnalysisDiagnostics(A, force = false) {
  const st = A.state, files = A.rawMeshFiles ? A.rawMeshFiles() : {};
  const sides = ['L', 'R'].filter(s => files[s]);
  if (!sides.length) return null;
  const key = sides.map(s => s + ':' + (st.feet[s]?.mapId || '') + ':' + (st.rawScans?.[s]?.name || '')).join('|') + '|' + engineUrl();
  if (key === lastKey && !force) return inflight;
  lastKey = key;
  inflight = (async () => {
    try {
      let res;
      if (sides.length === 2) {
        const fd = new FormData(); fd.append('left_file', files.L, 'left.stl'); fd.append('right_file', files.R, 'right.stl');
        res = await post('/analyze-pair', fd);
      } else {
        const fd = new FormData(); fd.append('file', files[sides[0]], sides[0].toLowerCase() + '.stl'); fd.append('side', sides[0]);
        res = await post('/analyze', fd);
      }
      window.__fixiV21Analysis = { status: res?.status ?? 0, json: res?.json ?? null, sides };
      try { window.dispatchEvent(new CustomEvent('fixi-analysis', { detail: window.__fixiV21Analysis })); } catch {}
      const j = res?.json;
      const d = j && typeof j === 'object' ? (j.diagnostics || j.analysis?.diagnostics || null) : null;
      if (res?.status === 200 && d && typeof d === 'object') {
        st.diagnostics = d;
        if (j.jobId || j.job_id) st.analysisJobId = j.jobId || j.job_id;
        try { window.__fixiV20?.captureEngineDiagnostics(sides.length === 2 ? null : sides[0], j); } catch {}
        try { window.__fixiV20?.renderV20Analysis(); } catch {}
        return d;
      }
      return null;
    } catch (e) { window.__fixiV21Analysis = { status: 0, error: String(e?.name || e), sides }; try { window.dispatchEvent(new CustomEvent('fixi-analysis', { detail: window.__fixiV21Analysis })); } catch {} return null; }
  })();
  return inflight;
}
