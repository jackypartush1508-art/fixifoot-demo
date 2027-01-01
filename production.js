// Fixifoot v15 – production workflow (Podform3D-style): orders board, structured prescription, 3D validation with the
// total-contact check, printers, re-order / reprint, labels, customer report, management dashboard, Android photo capture, POS hook.
// Works offline (on-device CRM) and with the Supabase cloud CRM (orders.stage / orders.workflow + new tables, see supabase/migrations/20261217*).
import { updateOrderWorkflowCloud, hasWorkflowCols } from './cloud.js';
import { orderEngineBlock, transitionNeedsCheck } from './production-gate.js';
import { orderWarnings, orderAck, writeOrderAck, warningsHtml, approvalsOf , currentAck } from './engine-warnings.js';
import { renderValidate, openRxForm, buildCustomerReport, reportSheet } from './prod-validate.js';
import { renderPrinters, renderReports, renderCapture, renderIntegrations, labelsPdf, packingPdf, packingCsv, assignPrinter, filamentFor } from './prod-ops.js';
import { rxSummary } from './rx.js';
import { engineMetaRows } from './engine.js';

export const STAGES = [['order_form', 'Order form'], ['validation', 'Validation'], ['manufacture', 'Manufacture'], ['printing', 'Printing'], ['printed', 'Printed'], ['delivered', 'Delivered']];
const STAGE_IDS = STAGES.map(s => s[0]);
export const stageName = id => (STAGES.find(s => s[0] === id) || [, id === 'cancelled' ? 'Cancelled' : id])[1];
// legacy v11 status <-> v15 stage (both are kept in sync so the old board and exports stay correct)
const FROM_STATUS = { new: 'order_form', printing: 'printing', ready: 'printed', delivered: 'delivered', cancelled: 'cancelled' };
const TO_STATUS = { order_form: 'new', validation: 'new', manufacture: 'new', printing: 'printing', printed: 'ready', delivered: 'delivered', cancelled: 'cancelled' };

const ctx = { A: null, view: 'board', F: { q: '', from: '', to: '', stage: '', branch: '', clinician: '', category: '' }, sel: null, queue: null };
export const getCtx = () => ctx;

/* ---------------- small helpers ---------------- */
export const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const dShort = iso => iso ? new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', day: 'numeric', month: 'short', year: '2-digit' }) : '–';
export const dTime = iso => iso ? new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : '–';
export const manilaDay = iso => new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 10);
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } };
export const who = () => ctx.A.staffName() || ctx.A.Cloud.profile?.email || 'staff';
export const isTestCust = c => /test/i.test(c?.name || '');

/* ---------------- generic store: Supabase table when signed in (and migrated), else this device ---------------- */
export function Store(table, key, { idField = 'id' } = {}) {
  let cache = null, cloudOk = true;
  const local = () => lsGet(key, []);
  return {
    async list(force = false) {
      if (ctx.A.cloudOn() && cloudOk) { if (cache && !force) return cache; const r = await ctx.A.Cloud.client.from(table).select('*').limit(2000);
        if (!r.error) return (cache = r.data || []); console.warn(table, r.error.message); if (/relation|does not exist|schema cache/i.test(r.error.message)) cloudOk = false; else throw new Error(r.error.message); }
      return local();
    },
    cached() { return ctx.A.cloudOn() && cloudOk && cache ? cache : local(); },
    async upsert(row) {
      if (ctx.A.cloudOn() && cloudOk) { const r = await ctx.A.Cloud.client.from(table).upsert(row, { onConflict: idField }).select('*'); if (r.error) throw new Error(r.error.message); const d = r.data?.[0] || row; cache = [...(cache || []).filter(x => x[idField] !== d[idField]), d]; return d; }
      const l = local().filter(x => x[idField] !== row[idField]); l.push(row); lsSet(key, l); return row;
    },
    async insert(row) { if (ctx.A.cloudOn() && cloudOk) { const r = await ctx.A.Cloud.client.from(table).insert(row).select('*'); if (r.error) throw new Error(r.error.message); cache = [...(cache || []), ...(r.data || [])]; return r.data?.[0]; } const l = local(); l.push(row); lsSet(key, l.slice(-2000)); return row; },
    get cloud() { return ctx.A.cloudOn() && cloudOk; }
  };
}
export const stores = {};

/* ---------------- branches & device settings ---------------- */
export const curBranch = () => localStorage.getItem('fxBranch') || '';
export const setCurBranch = id => localStorage.setItem('fxBranch', id || '');
export const branchName = id => (stores.branches.cached().find(b => b.id === id)?.name) || (id ? id : 'No branch');

/* ---------------- hooks (POS / inventory / telemetry) ---------------- */
const hookLog = lsGet('fxHookLog', []);
export const FixiHooks = {
  handlers: {}, log: hookLog,
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); },
  emit(ev, payload) {
    const e = { event: ev, at: new Date().toISOString(), branch: curBranch() || null, payload }; this.log.unshift(e); this.log.length = Math.min(this.log.length, 100); lsSet('fxHookLog', this.log);
    for (const fn of [...(this.handlers[ev] || []), ...(this.handlers['*'] || [])]) try { fn(e); } catch (er) { console.warn('hook', er); }
    const pos = window.FIXI_POS; // config.js: window.FIXI_POS = { webhookUrl: 'https://…' } – only sent when configured
    if (pos?.webhookUrl && (!pos.events || pos.events.includes(ev))) fetch(pos.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(pos.headers || {}) }, body: JSON.stringify(e), keepalive: true }).catch(er => console.warn('POS webhook', er));
  }
};
window.FixiHooks = FixiHooks;

/* ---------------- orders + workflow ---------------- */
export const allOrders = () => ctx.A.crmAll().flatMap(c => (c.orders || []).map(o => ({ c, o }))).sort((a, b) => new Date(b.o.date) - new Date(a.o.date));
export function wfOf(o) {
  if (o.wf?.stage) return o.wf;
  const st = FROM_STATUS[o.status || 'new'] || 'order_form';
  return { ...(o.wf || {}), stage: st, derived: true };
}
export const stageOf = o => wfOf(o).stage;
export function newWorkflow({ by, rx, extra } = {}) {
  if (extra?.stage && ['manufacture','printing','printed','delivered'].includes(extra.stage)) {
    const ack=currentAck();
    const block = orderEngineBlock({ ...extra, engineJob:extra.engineJob ? {...extra.engineJob,...(ack?{warningsAck:ack}:{})} : extra.engineJob, productId: ctx.A?.state?.product?.id, scanPending: false });
    if (block) { ctx.A?.toast(block, 4500); extra = { ...extra, stage: 'order_form' }; }
  }
  const at = new Date().toISOString();
  const wf = { v: 1, stage: 'order_form', stageHistory: [{ stage: 'order_form', at, by: who() }], branch: curBranch() || null, clinician: ctx.A?.state?.staff ? who() : null, rx: rx ? JSON.parse(JSON.stringify(rx)) : null, edit: ctx.A?.state?.edit ? JSON.parse(JSON.stringify(ctx.A.state.edit)) : null, ...(extra || {}) };
  setTimeout(() => FixiHooks.emit(extra?.reprintOf ? 'reprint.created' : 'order.created', { by, branch: wf.branch, reprintOf: extra?.reprintOf || null }), 0);
  return wf;
}
export function saveWf(c, o, patch, { status } = {}) {
  const A = ctx.A, list = A.crmAll(), cc = list.find(x => x.id === c.id) || c, oo = cc.orders.find(x => x.id === o.id) || o;
  const base = wfOf(oo);
  const target = patch?.stage ?? base.stage;
  const derivedStatus = { printing:'printing', ready:'printed', printed:'printed', manufacture:'manufacture', delivered:'delivered' }[status];
  const needs = transitionNeedsCheck(base.stage, target) ||
    (!!derivedStatus && derivedStatus !== base.stage && transitionNeedsCheck(base.stage, derivedStatus));
  if (needs) {
    const candidate = { ...oo, wf: { ...base, ...patch } };
    const block = orderEngineBlock(candidate);
    if (block) { A.toast(block, 4500); return { c:cc, o:oo, blocked:block }; }
    const ack=orderAck(candidate);
    if(ack){writeOrderAck(oo,ack);if(oo.wf)patch={...patch,warningsAck:JSON.parse(JSON.stringify(ack))};Object.assign(base,oo.wf||{});}
  }
  delete base.derived;
  oo.wf = { ...base, ...patch };
  const st = status || TO_STATUS[oo.wf.stage];
  if (st && st !== (oo.status || 'new')) { const at = new Date().toISOString(); oo.statusHistory = [...(oo.statusHistory || []), { status: st, at, by: who() }]; oo.status = st; oo.statusAt = at; }
  A.crmSave(list);
  if (A.cloudOn()) A.cloudJob('workflow', () => updateOrderWorkflowCloud(oo.id, oo.wf, st ? { status: st } : {}).then(r => { if (r?.[0]) { oo.statusHistory = r[0].status_history; oo.statusAt = r[0].status_updated_at; } }));
  return { c: cc, o: oo };
}
function findExisting(c, o) {
  const cc = ctx.A?.crmAll?.().find(x => x.id === c?.id);
  const oo = cc?.orders?.find(x => x.id === o?.id);
  return { c:cc || c, o:oo || o };
}
export function moveStage(c, o, to, note) {
  const fresh = findExisting(c, o);
  const w = wfOf(fresh.o), at = new Date().toISOString();
  if (transitionNeedsCheck(w.stage, to)) {
    const block = orderEngineBlock(fresh.o);
    if (block) { ctx.A.toast(block,4500); return { ...fresh, blocked:block }; }
  }
  const patch = { stage: to, stageHistory: [...(w.stageHistory || [{ stage: w.stage, at: o.date, by: o.by || 'staff' }]), { stage: to, at, by: who(), ...(note ? { note } : {}) }] };
  if (to === 'delivered') patch.deliveredAt = at;
  if (to === 'printed') patch.printedAt = at;
  if (to === 'printing') { patch.printStartedAt = at; if (!w.printerId) { const p = assignPrinter(c, o); if (p) patch.printerId = p.id; } }
  const r = saveWf(c, o, patch);
  if (r.blocked) return r;
  FixiHooks.emit(to === 'delivered' ? 'order.delivered' : 'order.stage', { orderNo: o.id, customerId: c.id, from: w.stage, to, product: o.product, sides: o.sides, branch: r.o.wf.branch || null, printerId: r.o.wf.printerId || null, filamentG: to === 'printing' ? filamentFor(o) : undefined });
  return r;
}
// gate for the next step: returns null when allowed, else the reason
export function gate(c, o) {
  const w = wfOf(o), s = w.stage;
  if (s === 'order_form') { if (!w.rx || !Object.keys(w.rx).length) return 'Fill in the prescription first'; if (o.scanPending) return 'Scan pending – add the scan first'; }
  if (s === 'validation' && w.validation?.status !== 'approved') return 'Approve the 3D validation first';
  if (s === 'delivered' || s === 'cancelled') return 'Done';
  const nx = nextOf(s);
  if (nx && transitionNeedsCheck(s,nx)) return orderEngineBlock(o);
  return null;
}
export const nextOf = s => STAGE_IDS[STAGE_IDS.indexOf(s) + 1] || null;

/* ---------------- v15.3 product categories: insoles vs sandals & flip-flops ---------------- */
export const CATEGORIES = [['insole', 'Insoles'], ['sandal', 'Sandals & flip-flops']];
export const catName = k => (CATEGORIES.find(x => x[0] === k) || CATEGORIES[0])[1];
export const catOfProduct = p => (p && p.kind !== 'insole' ? 'sandal' : 'insole');
export function catOf(o) { const w = wfOf(o); if (w.category) return w.category; return catOfProduct(ctx.A?.R?.PRODUCTS.find(x => x.id === o.productId)); }
/* ---------------- filters ---------------- */
function matches({ c, o }) {
  const F = ctx.F, w = wfOf(o), d = manilaDay(o.date);
  if (F.q) { const q = F.q.toLowerCase(); if (![c.name, c.phone, c.email, o.id].some(v => String(v || '').toLowerCase().includes(q))) return false; }
  if (F.from && d < F.from) return false; if (F.to && d > F.to) return false;
  if (F.stage && w.stage !== F.stage) return false;
  if (F.category && catOf(o) !== F.category) return false;
  if (F.branch && (w.branch || '') !== (F.branch === '-' ? '' : F.branch)) return false;
  if (F.clinician && (w.clinician || o.payment?.staffName || '') !== F.clinician) return false;
  return true;
}
export const filtered = () => allOrders().filter(matches);
export const clinicians = () => [...new Set(allOrders().map(({ o }) => wfOf(o).clinician || o.payment?.staffName).filter(Boolean))].sort();

/* ---------------- shell ---------------- */
const TABS = [['board', '📋 Orders board'], ['validate', '🧪 Validation'], ['printers', '🖨 Printers'], ['reports', '📈 Management'], ['capture', '📷 Photo scan'], ['integrations', '🔌 POS & hooks']];
export function render() {
  const root = $('#prodRoot'); if (!root) return;
  const b = curBranch();
  root.innerHTML = '<div class="row-between"><h2>Production</h2><span class="tag" id="prodWhere"></span></div>' +
    '<div class="pd-branchbar"><label class="field">This device’s branch <select id="pdBranch"><option value="">– choose –</option>' + stores.branches.cached().map(x => '<option value="' + esc(x.id) + '" ' + (x.id === b ? 'selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></label><button class="btn ghost small-btn" id="pdBranches">Manage branches</button></div>' +
    '<div class="crm-tabs" id="pdTabs">' + TABS.map(([k, n]) => '<button data-t="' + k + '" class="' + (ctx.view === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div><div id="pdBody"></div>';
  $('#prodWhere').textContent = ctx.A.cloudOn() ? (hasWorkflowCols() ? '☁️ Cloud CRM' : '☁️ Cloud (workflow columns missing – saved on this device)') : 'On this device';
  $('#pdBranch').onchange = e => { setCurBranch(e.target.value); ctx.A.toast('This device is now: ' + branchName(e.target.value)); };
  $('#pdBranches').onclick = openBranches;
  $$('#pdTabs button').forEach(x => x.onclick = () => { ctx.view = x.dataset.t; render(); });
  const v = ctx.view, body = $('#pdBody');
  if (v === 'board') renderBoard(body);
  else if (v === 'validate') renderValidate(body, ctx);
  else if (v === 'printers') renderPrinters(body, ctx);
  else if (v === 'reports') renderReports(body, ctx);
  else if (v === 'capture') renderCapture(body, ctx);
  else if (v === 'integrations') renderIntegrations(body, ctx);
}

function filterBar(withStage = true) {
  const F = ctx.F, br = stores.branches.cached();
  return '<div class="pd-filters"><input class="search" id="pfQ" type="search" placeholder="Patient name, phone or order no." value="' + esc(F.q) + '">' +
    '<label class="field">From<input type="date" id="pfFrom" value="' + F.from + '"></label><label class="field">To<input type="date" id="pfTo" value="' + F.to + '"></label>' +
    (withStage ? '<label class="field">Status<select id="pfStage"><option value="">All</option>' + STAGES.map(([k, n]) => '<option value="' + k + '" ' + (F.stage === k ? 'selected' : '') + '>' + n + '</option>').join('') + '<option value="cancelled" ' + (F.stage === 'cancelled' ? 'selected' : '') + '>Cancelled</option></select></label>' : '') +
    '<label class="field">Type<select id="pfCat"><option value="">All</option>' + CATEGORIES.map(([k, n]) => '<option value="' + k + '" ' + (F.category === k ? 'selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label class="field">Branch<select id="pfBranch"><option value="">All branches</option>' + br.map(x => '<option value="' + esc(x.id) + '" ' + (F.branch === x.id ? 'selected' : '') + '>' + esc(x.name) + '</option>').join('') + '<option value="-" ' + (F.branch === '-' ? 'selected' : '') + '>No branch</option></select></label>' +
    '<label class="field">Clinician<select id="pfClin"><option value="">All</option>' + clinicians().map(n => '<option ' + (F.clinician === n ? 'selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></label>' +
    '<button class="btn ghost small-btn" id="pfClear">Clear</button></div>';
}
export function bindFilters(rerender) {
  const F = ctx.F, on = (id, k, ev = 'onchange') => { const el = $(id); if (el) el[ev] = e => { F[k] = e.target.value; rerender(); }; };
  on('#pfQ', 'q', 'onchange'); on('#pfFrom', 'from'); on('#pfTo', 'to'); on('#pfStage', 'stage'); on('#pfBranch', 'branch'); on('#pfClin', 'clinician'); on('#pfCat', 'category');
  const q = $('#pfQ'); if (q) q.onkeyup = e => { if (e.key === 'Enter') { F.q = q.value; rerender(); } };
  $('#pfClear') && ($('#pfClear').onclick = () => { Object.assign(F, { q: '', from: '', to: '', stage: '', branch: '', clinician: '', category: '' }); rerender(); });
}
export { filterBar };

/* ---------------- 1. orders board ---------------- */
function renderBoard(body) {
  const rows = filtered(), F = ctx.F;
  const cols = F.stage ? STAGES.filter(s => s[0] === F.stage) : STAGES;
  const contactTag = w => { const ct = w.contact; if (!ct) return ''; const L = ['L', 'R'].filter(s => ct[s]).map(s => s + ' ' + ct[s].score + '%').join(' · '); return '<i class="pd-ct pd-ct-' + (ct.verdict || 'REVIEW').toLowerCase() + '">◉ ' + L + '</i>'; };
  const card = ({ c, o }) => { const w = wfOf(o), g = gate(c, o), nx = nextOf(w.stage);
    const flags = [o.scanPending ? '<i class="st st-pending">📷 Scan pending</i>' : '', w.reprintOf ? '<i class="pd-flag">↻ Reprint ' + esc((w.reprintSides || []).join('+')) + '</i>' : '', w.returned ? '<i class="pd-flag pd-red">⤺ Returned</i>' : '', w.validation?.status === 'revision' ? '<i class="pd-flag pd-red">✎ Revision ' + (w.revisions || 1) + '</i>' : '', w.validation?.status === 'approved' && w.stage === 'validation' ? '<i class="pd-flag pd-ok">✓ Approved</i>' : ''].join('');
    return '<div class="kb-card pd-card" data-cid="' + esc(c.id) + '" data-oid="' + esc(o.id) + '"><div class="kb-top"><b>' + esc(c.name) + '</b><small class="muted">' + esc(o.id) + '</small></div>' +
      '<small>' + esc(o.product) + ' · ' + esc((o.sides || []).join('+') || '–') + (w.branch ? ' · ' + esc(branchName(w.branch)) : '') + '</small><small class="muted">' + dShort(o.date) + (w.clinician ? ' · ' + esc(w.clinician) : '') + (w.printerId && (w.stage === 'printing' || w.stage === 'manufacture') ? ' · 🖨 ' + esc(printerName(w.printerId)) : '') + '</small>' +
      '<div class="pd-flags">' + (catOf(o) === 'sandal' ? '<i class="pd-flag pd-cat">🩴 Sandal</i>' : '') + flags + contactTag(w) + '</div>' +
      (nx ? '<button class="btn ' + (g ? 'ghost' : 'primary') + ' pd-next" data-next="' + nx + '" ' + (g ? 'title="' + esc(g) + '"' : '') + '>' + (g ? (w.stage === 'order_form' ? '✎ Prescription' : w.stage === 'validation' ? '🧪 Validate' : esc(g)) : 'Next: ' + stageName(nx) + ' ▶') + '</button>' : '') + '</div>'; };
  body.innerHTML = filterBar() + '<p class="tiny muted">' + rows.length + ' order(s). “Begin” works through every pending order of that step.</p>' +
    '<div class="kanban pd-kanban">' + cols.map(([k, n]) => { const col = rows.filter(r => wfOf(r.o).stage === k), ready = col.filter(r => !gate(r.c, r.o)).length;
      return '<div class="kb-col pd-col pd-' + k + '"><div class="kb-h"><b>' + n + '</b><span>' + col.length + '</span></div>' + (k !== 'delivered' && col.length ? '<button class="btn ' + (k === 'validation' || k === 'order_form' ? 'ghost' : 'primary') + ' pd-begin" data-st="' + k + '">▶ Begin' + (k === 'validation' ? ' validation (' + col.length + ')' : k === 'order_form' ? ' (' + ready + ' ready)' : ' – all ' + col.length) + '</button>' : '') + (col.map(card).join('') || '<p class="tiny muted center">–</p>') + '</div>'; }).join('') + '</div>' +
    (F.stage === 'cancelled' ? '' : '') +
    '<div class="card"><h3>Downloads</h3><p class="tiny muted">For the orders shown above (filters apply).</p><div class="staff-dl"><button class="btn ghost big" id="pdLabels">🏷 Labels (PDF)</button><button class="btn ghost big" id="pdPack">📦 Packing / shipping summary (PDF)</button><button class="btn ghost big" id="pdPackCsv">⬇ Summary (CSV)</button></div></div>';
  bindFilters(() => renderBoard(body));
  $$('.pd-card').forEach(el => el.onclick = e => { const { c, o } = find(el.dataset.cid, el.dataset.oid); if (!o) return; const nb = e.target.closest('.pd-next'); if (nb) { e.stopPropagation(); nextStep(c, o); return; } openOrder(c, o); });
  $$('.pd-begin').forEach(b => b.onclick = () => begin(b.dataset.st));
  $('#pdLabels').onclick = () => labelsPdf(ctx, rows.filter(r => wfOf(r.o).stage !== 'cancelled'));
  $('#pdPack').onclick = () => packingPdf(ctx, rows);
  $('#pdPackCsv').onclick = () => packingCsv(ctx, rows);
}
export const printerName = id => (stores.printers.cached().find(p => p.id === id)?.name) || 'printer';
export function find(cid, oid) { const c = ctx.A.crmAll().find(x => x.id === cid); return { c, o: c?.orders?.find(o => o.id === oid) }; }
export function nextStep(c, o) {
  const w = wfOf(o), g = gate(c, o);
  if (w.stage === 'order_form' && g && g.startsWith('Fill')) return openRxForm(ctx, c, o, () => render());
  if (w.stage === 'validation' && g) { ctx.sel = { cid: c.id, oid: o.id }; ctx.view = 'validate'; return render(); }
  if (g) return ctx.A.toast(g, 3500);
  const to = nextOf(w.stage); const r = moveStage(c, o, to); if (!r?.blocked) ctx.A.toast(o.id + ' → ' + stageName(to)); render();
}
function begin(stage) {
  const rows = filtered().filter(r => wfOf(r.o).stage === stage);
  if (stage === 'validation') { ctx.queue = rows.map(r => ({ cid: r.c.id, oid: r.o.id })); ctx.sel = ctx.queue[0]; ctx.view = 'validate'; return render(); }
  let n = 0, skipped = 0; const to = nextOf(stage);
  for (const { c, o } of rows) { if (gate(c, o)) { skipped++; continue; } const r = moveStage(c, o, to); if (r?.blocked) skipped++; else n++; }
  ctx.A.toast(n + ' order(s) → ' + stageName(to) + (skipped ? ' · ' + skipped + ' skipped (need prescription / scan)' : ''), 4000); render();
}

/* ---------------- order detail ---------------- */
let currentOrderDetail=null;
document.addEventListener('fixi-order-warnings',e=>{
  const d=currentOrderDetail,A=ctx.A;
  if(!d||!A||$('#sheet').classList.contains('hidden'))return;
  if(!e.detail?.approval&&e.detail?.orderId!==d.oid)return;
  if($('#sheetBody [data-order-detail]')?.dataset.orderDetail!==d.oid)return;
  const c=A.crmAll().find(x=>x.id===d.cid);
  const o=c?.orders?.find(x=>x.id===d.oid);
  if(c&&o)openOrder(c,o);
});
window.addEventListener('fixi-slices-updated',()=>document.dispatchEvent(new CustomEvent('fixi-order-warnings',{detail:{approval:true}})));
export function openOrder(c, o) {
  const A = ctx.A, w = wfOf(o), rx = w.rx || {}, hist = (w.stageHistory || []).map(h => '<li><b>' + stageName(h.stage) + '</b> · ' + dTime(h.at) + ' · ' + esc(h.by || '') + (h.note ? ' – ' + esc(h.note) : '') + '</li>').join('');
  const scans = (c.scanHistory || []).slice().sort((a, b) => new Date(b.date) - new Date(a.date));
  const rxRows = s => { const r = rxSummary(rx[s]); return r.length ? '<table class="params">' + r.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>' : '<p class="tiny muted">No prescription yet.</p>'; };
  A.sheet('<div data-order-detail="' + esc(o.id) + '"></div><div class="row-between"><h3 style="margin:0">' + esc(o.id) + ' · ' + esc(c.name) + '</h3></div>' +
    '<p class="small muted">' + esc(o.product) + ' · ' + esc((o.sides || []).join(' + ')) + ' · ' + dTime(o.date) + ' · ' + esc(branchName(w.branch)) + (w.clinician ? ' · ' + esc(w.clinician) : '') + '</p>' +
    storedPrintCheckHtml(c,o) + '<p><span class="tag">' + stageName(w.stage) + '</span> ' + (w.contact ? '<span class="tag">Contact ' + ['L', 'R'].filter(s => w.contact[s]).map(s => s + ' ' + w.contact[s].score + '%').join(' / ') + '</span>' : '') + (w.reprintOf ? ' <span class="tag warn">Reprint of ' + esc(w.reprintOf) + '</span>' : '') + '</p>' +
    '<div class="pd-actions"><button class="btn primary" id="odRx">✎ Prescription</button><button class="btn primary" id="odVal">🧪 3D validation</button><button class="btn ghost" id="odRep">📄 Customer report</button><button class="btn ghost" id="odLbl">🏷 Label</button>' +
    '<button class="btn ghost" id="odAgain">↻ Order again</button><button class="btn ghost" data-rp="L">Reprint left</button><button class="btn ghost" data-rp="R">Reprint right</button><button class="btn ghost" data-rp="LR">Reprint both</button>' +
    '<button class="btn ghost" id="odRet">' + (w.returned ? '↺ Undo return' : '⤺ Mark returned') + '</button><button class="btn ghost" id="odCust">📇 Customer card</button>' + (w.stage !== 'cancelled' && w.stage !== 'delivered' ? '<button class="btn ghost pd-red" id="odCancel">✕ Cancel order</button>' : w.stage === 'cancelled' ? '<button class="btn ghost" id="odReopen">↺ Re-open</button>' : '') + '</div>' +
    intakeDetailHtml(w) +
    '<details open><summary><b>Prescription</b></summary>' + ['L', 'R'].filter(s => (o.sides || ['L', 'R']).includes(s)).map(s => '<h4>' + (s === 'L' ? 'Left' : 'Right') + '</h4>' + rxRows(s)).join('') + '</details>' +
    '<details><summary><b>Stage history</b></summary><ul class="pd-hist">' + (hist || '<li>' + stageName(w.stage) + ' (from the v11 status)</li>') + '</ul>' + (w.validation?.notes ? '<p class="small">Validation note: ' + esc(w.validation.notes) + '</p>' : '') + '</details>' +
    '<details><summary><b>Scan history (' + scans.length + ')</b></summary>' + (scans.length ? '<table class="params">' + scans.map(h => '<tr><td>' + dTime(h.date) + ' · ' + (h.side === 'L' ? 'Left' : 'Right') + '</td><td>' + (h.length || '–') + ' mm · ' + esc(h.archType || '') + (h.meshPath ? ' · 3D file' : h.source === 'self' ? ' · self-measured' : '') + '</td></tr>').join('') + '</table>' : '<p class="tiny muted">No scans.</p>') + '</details>');
  currentOrderDetail={cid:c.id,oid:o.id};
  $('#odPrintCheck') && ($('#odPrintCheck').onclick = () => {
    $('#sheet').classList.add('hidden');
    const A=ctx.A;
    if (A.state.customerId === c.id && A.currentProductionCheck().started && A.state.product?.id === o.productId) {
      if (A.currentProductionCheck().ok && A.attachCurrentCheck(c.id,o.id)) { render(); return; }
    }
    loadOrderSession(c,o);
    A.state.wfExtra = { intake: w.intake ? JSON.parse(JSON.stringify(w.intake)) : {} };
    import('./wizard.js').then(m => { m.startRecheck(c,o); A.show('s-wiz'); });
  });
  $('#odAttachCheck') && ($('#odAttachCheck').onclick = () => {
    if (ctx.A.attachCurrentCheck(c.id,o.id)) { $('#sheet').classList.add('hidden'); render(); }
  });
  $('#odRx').onclick = () => openRxForm(ctx, c, o, () => { render(); });
  $('#odVal').onclick = () => { $('#sheet').classList.add('hidden'); ctx.sel = { cid: c.id, oid: o.id }; ctx.view = 'validate'; render(); };
  $('#odRep').onclick = () => reportSheet(ctx, c, o);
  $('#odLbl').onclick = () => labelsPdf(ctx, [{ c, o }]);
  $('#odAgain').onclick = () => { $('#sheet').classList.add('hidden'); orderAgain(c, o); };
  $$('[data-rp]').forEach(b => b.onclick = () => reprint(c, o, b.dataset.rp === 'LR' ? ['L', 'R'] : [b.dataset.rp]));
  $('#odRet').onclick = () => { if (w.returned) saveWf(c, o, { returned: null }); else { const why = prompt('Return reason (e.g. too hard, wrong size, discomfort):', ''); if (why === null) return; saveWf(c, o, { returned: { at: new Date().toISOString(), by: who(), reason: why } }); FixiHooks.emit('return.recorded', { orderNo: o.id, reason: why }); } $('#sheet').classList.add('hidden'); render(); };
  $('#odCust').onclick = () => { A.show('s-crm'); setTimeout(() => A.openCustomer(c.id), 50); };
  $('#odCancel') && ($('#odCancel').onclick = () => { if (!confirm('Cancel order ' + o.id + '?')) return; moveStage(c, o, 'cancelled'); $('#sheet').classList.add('hidden'); render(); });
  $('#odReopen') && ($('#odReopen').onclick = () => { moveStage(c, o, 'order_form', 're-opened'); $('#sheet').classList.add('hidden'); render(); });
}

/* ---------------- 6. order again / reprint ---------------- */
function storedPrintCheckHtml(c,o) {
  const block=orderEngineBlock(o);
  let warnings='';
  if(ctx.A.state.staff){
    const feet={};
    for(const [s,j] of Object.entries(o.engineJob?.jobs||{})){
      feet[s]=Object.values(window.__fixiV21Print?.feet||{}).find(f=>f?.job_id===j?.job_id)||j;
    }
    let hard=false;
    if(block){
      const ack={by:'check',at:new Date().toISOString(),signature:JSON.stringify(orderWarnings(o).map(w=>[w.side,w.job_id,w.text]))};
      hard=!!orderEngineBlock({...o,warningsAckCleared:false,engineJob:o.engineJob?{...o.engineJob,warningsAck:ack}:o.engineJob});
    }
    const h=warningsHtml(orderWarnings(o),orderAck(o),{orderId:o.id,feet,hard,approvals:approvalsOf(feet)});
    if(h)warnings='<div class="ew-panel staff-only">'+h+'</div>';
  }
  const pending=['order_form','validation'].includes(wfOf(o).stage);
  if (!block && !pending) return warnings;
  return warnings + '<div class="card pd-printcheck"><b>Print check</b><p>' + esc(block || 'Print check passed for the ordered model.') + '</p>' +
    (block && pending ? '<div class="pd-actions"><button type="button" class="btn ghost" id="odPrintCheck">Run print check</button>' +
    (ctx.A.state.customerId === c.id ? '<button type="button" class="btn ghost" id="odAttachCheck">Save current print check to this order</button>' : '') + '</div>' : '') + '</div>';
}
function loadOrderSession(c, o) {
  const A = ctx.A, s = A.state; A.loadCustomer(c);
  const p = A.R.PRODUCTS.find(x => x.id === o.productId); if (s.design && p && s.design.productId !== p.id) s.design = null;
  if (p) { s.product = p; s.color = o.color || p.colors[0]; }
  s.rx = wfOf(o).rx ? JSON.parse(JSON.stringify(wfOf(o).rx)) : null;
  s.edit = wfOf(o).edit ? JSON.parse(JSON.stringify(wfOf(o).edit)) : null;
  A.recompute(); return s;
}
export { loadOrderSession };
function orderAgain(c, o) {
  const A = ctx.A; if (!Object.keys(c.feet || {}).length) return A.toast('No saved scan for this customer – take a new scan first', 4000);
  loadOrderSession(c, o); const s = A.state;
  A.state.wfExtra = { reorderOf: o.id };
  const id = A.newOrderId(), stls = Object.keys(s.feet).map(sd => A.buildStl(sd, id));
  const spec = { ...A.buildSpec(id, stls.map(x => x.info)), customer: { id: c.id, name: c.name, phone: c.phone }, reorderFromSavedScan: true, reorderOf: o.id };
  A.recordOrder(id, 'reorder', spec, stls); A.toast('Order again: ' + id + ' created from the saved scan and prescription', 4000); render();
}
function reprint(c, o, sides) {
  const A = ctx.A; const have = sides.filter(sd => c.feet?.[sd]); if (!have.length) return A.toast('No saved scan for that foot', 3500);
  const reason = prompt('Reprint ' + have.join(' + ') + ' – reason (e.g. print failure, wear, damage, size change):', 'Print failure'); if (reason === null) return;
  loadOrderSession(c, o);
  A.state.wfExtra = { reprintOf: o.id, reprintSides: have, reprintReason: reason, rx: wfOf(o).rx || null, validation: wfOf(o).validation?.status === 'approved' ? { ...wfOf(o).validation, inherited: o.id } : null };
  const id = A.newOrderId(), stls = have.map(sd => A.buildStl(sd, id));
  const spec = { ...A.buildSpec(id, stls.map(x => x.info)), customer: { id: c.id, name: c.name, phone: c.phone }, reprintOf: o.id, reprintSides: have, reprintReason: reason };
  A.recordOrder(id, 'reprint', spec, stls);
  { const l = A.crmAll(), cc = l.find(x => x.id === c.id), no = cc?.orders?.find(x => x.id === id); if (no) { no.sides = have; A.crmSave(l); } } // only the reprinted foot / feet
  // a reprint of an approved design skips straight to Manufacture
  const fresh = find(c.id, id); if (fresh.o && wfOf(o).validation?.status === 'approved') moveStage(fresh.c, fresh.o, 'manufacture', 'reprint of approved ' + o.id);
  $('#sheet').classList.add('hidden'); A.toast('Reprint ' + id + ' (' + have.join('+') + ') created', 3800); render();
}

/* ---------------- branches ---------------- */
function openBranches() {
  const A = ctx.A, list = stores.branches.cached();
  A.sheet('<h3>Branches</h3><p class="tiny muted">Each order is stamped with the branch of the device it was made on. ' + (stores.branches.cloud ? 'Saved in the cloud.' : 'Saved on this device (sign in to share with all branches).') + '</p>' +
    '<table class="params">' + (list.map(b => '<tr><td><b>' + esc(b.name) + '</b><br><small class="muted">' + esc([b.city, b.phone].filter(Boolean).join(' · ')) + '</small></td><td><small>' + esc(b.id) + '</small></td></tr>').join('') || '<tr><td class="muted">No branches yet.</td></tr>') + '</table>' +
    '<h4>Add branch</h4><label class="field">Name<input id="brName" placeholder="e.g. SM Megamall"></label><label class="field">City<input id="brCity" placeholder="e.g. Mandaluyong"></label><label class="field">Phone<input id="brPhone"></label><button class="btn primary big" id="brAdd">Add branch</button>');
  $('#brAdd').onclick = async () => { const name = $('#brName').value.trim(); if (!name) return A.toast('Name required'); const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'branch';
    try { await stores.branches.upsert({ id, name, city: $('#brCity').value.trim() || null, phone: $('#brPhone').value.trim() || null, active: true }); if (!curBranch()) setCurBranch(id); A.toast('Branch added'); openBranches(); render(); } catch (e) { A.toast('Could not save: ' + e.message, 4000); } };
}

/* ---------------- init ---------------- */
export async function enter() { try { await Promise.all([stores.branches.list(), stores.printers.list(), stores.templates.list()]); } catch (e) { console.warn(e); } render(); }
export function init(A) {
  ctx.A = A;
  stores.branches = Store('branches', 'fxBranches');
  stores.printers = Store('printers', 'fxPrinters');
  stores.templates = Store('rx_templates', 'fxRxTemplates');
  stores.feedback = Store('rx_feedback', 'fxRxFeedback');
  stores.captures = Store('capture_sessions', 'fxCaptures');
  import('./wizard.js').then(m => m.initWizard(A, { find, moveStage, catOf, CATEGORIES })).catch(e => console.warn('wizard', e));
  window.FixiProd = { catOf, CATEGORIES, newWorkflow, enter, render, ctx, stageOf, wfOf, moveStage, gate, allOrders, FixiHooks, stores };
}

/* v15.8: intake + engine metadata on the order detail */
function intakeDetailHtml(w) {
  const it = w.intake || null, em = w.engineMeta || {}; const sides = ['L', 'R'].filter(sd => em[sd]);
  if (!it && !sides.length) return '';
  const tbl = rows => '<table class="params">' + rows.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>';
  return '<details open><summary><b>Shoe, support & engine settings</b></summary>' + (sides.length ? sides.map(sd => '<h4>' + (sd === 'L' ? 'Left' : 'Right') + ' · engine</h4>' + tbl(engineMetaRows(em[sd], it))).join('') : tbl(engineMetaRows(null, it)) + '<p class="tiny muted">Engine values appear after the order is sent to the print engine.</p>') + '</details>';
}
