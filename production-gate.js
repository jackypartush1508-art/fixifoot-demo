import { engineFitBlock, currentEngineFit } from './engine-fit.js';
import { gcodeReviewBlocked, orderWarningBlock } from './engine-warnings.js';
// Shared manufacturing gate for stored orders and the staff wizard.
export function fitMinimum() {
  const v = window.FIT_MIN_PCT;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : 90;
}
export function fitValueBlock(s, value, threshold = null) {
  const n = s === 'L' ? 'Left' : s === 'R' ? 'Right' : String(s);
  const min = typeof threshold === 'number' && Number.isFinite(threshold) ? threshold : fitMinimum();
  if (typeof value !== 'number' || !Number.isFinite(value)) return n + ': Overall fit is not available, needs ' + min + '%+';
  if (value < min) return n + ': Overall fit ' + value.toFixed(1).replace(/\.0$/, '') + '%, needs ' + min + '%+';
  return null;
}
export function isFitBelowThreshold(r) {
  if (typeof r === 'string') return /fit_below_(?:threshold|90)/i.test(r);
  if (Array.isArray(r)) return r.some(isFitBelowThreshold);
  if (r && typeof r === 'object') return ['code','reason','status','error','type','message','detail'].some(k => isFitBelowThreshold(r[k]));
  return false;
}
export function hasFitBelowThreshold(f) {
  if (!f) return false;
  return [f, f.run, f.verify].some(j => !!j && (isFitBelowThreshold(j.print_gate?.reasons) || isFitBelowThreshold(j.print_gate_reasons) || j.fit_below_threshold === true || j.fit_ok === false));
}
const MODELS = ['everyday', 'sport', 'work', 'diabetic', 'kids', 'dress'];
export function expectedOrderModel(id) {
  if (!id) return null;
  return MODELS.includes(id) ? id : 'everyday';
}
export function orderEngineBlock(o) {
  if (!o) return 'No order is available for the print check.';
  const e = o.engineJob;
  if (o.scanPending) return 'Scan pending – add the scan and run the print check first.';
  if (!e || !e.jobs || typeof e.jobs !== 'object') return 'Print check required before manufacturing. Load this order and run the engine check.';
  const sides = Array.isArray(o.sides) && o.sides.length ? o.sides : ['L','R'];
  const chosen = expectedOrderModel(o.productId);
  if (!chosen) return 'The order has no model.';
  for (const s of sides) {
    const n = s === 'L' ? 'Left' : s === 'R' ? 'Right' : String(s);
    const j = e.jobs[s];
    if (!j?.job_id) return n + ' foot: print check required before manufacturing.';
    if (j.model_generated == null || j.model_generated === '') return n + ' foot: Engine did not confirm model.';
    if (j.model !== chosen || j.model_generated !== chosen) return n + ' foot: the generated model does not match the ordered model.';
    const q = j.scan_quality;
    if (q?.status && q.status !== 'ok' && !(j.incomplete_override_sent === true && q.override_used === true)) return n + ' foot: incomplete scan. Rescan before manufacturing.';
    const live = Object.values(window.__fixiV21Print?.feet || {}).find(f => f?.job_id === j.job_id);
    if (live) {
      const lq = live.verify?.scan_quality || live.run?.scan_quality || live.scan_quality;
      if (lq?.status && lq.status !== 'ok' && !(live.incompleteOverrideSent && lq.override_used === true)) return n + ' foot: incomplete scan. Rescan before manufacturing.';
      if (live.verify?.order_ok === false) return n + ' foot: the print check did not pass.';
      const lm = live.verify?.model_generated;
      if (lm !== undefined && lm !== chosen) return n + ' foot: ' + (lm == null ? 'Engine did not confirm model.' : 'the generated model does not match the ordered model.');
    }
    if (hasFitBelowThreshold(j) || (live && hasFitBelowThreshold(live))) { const threshold=live?.verify?.fit_threshold_pct ?? live?.run?.fit_threshold_pct ?? j.fit?.engine?.fit_threshold_pct; const min=typeof threshold==='number' && Number.isFinite(threshold)?threshold:fitMinimum(); const value=live?.verify?.overall_fit_pct ?? live?.run?.overall_fit_pct ?? j.fit?.engine?.overall_fit_pct; return n+': Overall fit '+(typeof value==='number'&&Number.isFinite(value)?value.toFixed(1).replace(/\.0$/,'')+'%,': 'is below the required level,')+' needs '+min+'%+'; }
    const liveEngineValue=live?.verify && Object.prototype.hasOwnProperty.call(live.verify,'overall_fit_pct') ? live.verify.overall_fit_pct : live?.run && Object.prototype.hasOwnProperty.call(live.run,'overall_fit_pct') ? live.run.overall_fit_pct : undefined;
    const authoritative=liveEngineValue!==undefined || !!j.fit?.engine && Object.prototype.hasOwnProperty.call(j.fit.engine,'overall_fit_pct');
    const fitValue = liveEngineValue!==undefined ? liveEngineValue : authoritative ? j.fit.engine.overall_fit_pct : j.fit?.fitMatch;
    if (!authoritative && typeof fitValue === 'number' && !['pair','engine'].includes(j.fit?.source)) return n + ': Overall fit is not available from the fitting engine, needs ' + fitMinimum() + '%+';
    const savedEngine=j.fit?.engine || null;
    const liveFields=live ? [live.run,live.verify].filter(Boolean).reduce((acc,x)=>{ for(const k of ['overall_fit_pct','fit_zones','fit_threshold_pct','fit_ok']) if(x[k]!==undefined) acc[k]=x[k]; return acc; },{}) : {};
    const engineFields={...(savedEngine||{}),...liveFields};
    const min=typeof engineFields.fit_threshold_pct==='number' && Number.isFinite(engineFields.fit_threshold_pct) ? engineFields.fit_threshold_pct : fitMinimum();
    const fitBlock = engineFitBlock(s,Object.keys(engineFields).length ? engineFields : null) || fitValueBlock(s, fitValue, min);
    if (fitBlock) return fitBlock;
    const approved = Object.prototype.hasOwnProperty.call(j, 'order_ok') && j.order_ok != null ? j.order_ok === true : j.print_ok === true;
    if (!approved) return n + ' foot: the print check did not pass.';
    if (gcodeReviewBlocked(live || j)) return n + ' foot: the engine has not approved this printer file.';
  }
  const w = o.wf || {};
  if (e.sourceRx !== undefined || e.sourceEdit !== undefined) {
    if (!equal(w.rx || null, e.sourceRx || null)) return 'The prescription changed after its print check. Run the print check again.';
    if (!equal(w.edit || null, e.sourceEdit || null)) return 'The order was edited after its print check. Run the print check again.';
  }
  return orderWarningBlock(o);
}
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]));
  return v;
}
function equal(a,b) { return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b)); }
export function transitionNeedsCheck(from, to) {
  if (from === to) return false;
  if (to === 'manufacture' || to === 'printing') return true;
  return ['printed','delivered'].includes(to) && !['manufacture','printing','printed','delivered'].includes(from);
}
