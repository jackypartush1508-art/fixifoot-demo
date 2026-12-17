// Fixifoot v15.2 – simple 4-step staff wizard (default staff screen): Customer → Scan → Check → Print.
// Smart defaults: auto-prescription from the scan, FIXIFOOT logo + L/R + order no. on the underside, plain-language checks.
// Everything else (full Rx form, edits, sections, numbers) lives behind the Advanced switch and in Orders → Validation.
import { contactCheck, drawContactMap, plainVerdict, plainWarnings } from './contact.js';
import { suggestRx, rxSummary } from './rx.js';
import { cleanName, SHOE_TYPES, SUPPORT_LEVELS, supportFromWeight, supportLabel, STAFF_PARAMS, clampStaff, engineMeta, SIZE_SYSTEMS } from './engine.js';
import { mountFit3D, engineFor, viewerHtml, legendHtml, fitSummary, sourceLabel, reducedMotion, setExplode, setView } from './fit3d.js'; // v16.0 fit studio
import { BANDS, verdictOf, ZONES } from './gapfit.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let A = null, P = null; // app internals, production module
const W = { step: 1, cat: null, q: '', newMode: false, cust: null, res: {}, sug: {}, showName: false, done: null, busy: false, sandal: {}, intake: null, engineMeta: {}, fit: {}, tab: 'fit', advSec: 'map' };
export const isAdvanced = () => localStorage.getItem('fxAdvanced') === '1';
export function setAdvanced(on) { localStorage.setItem('fxAdvanced', on ? '1' : '0'); document.body.classList.toggle('fx-adv', !!on); }
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SIDES = ['R', 'L'], sideName = s => (s === 'L' ? 'Left' : 'Right');
const STEPS = [['Type', '🧩'], ['Customer', '👤'], ['Scan', '🦶'], ['Check', '✔'], ['Print', '🖨']];
const catOfP = p => (p && p.kind !== 'insole' ? 'sandal' : 'insole'), DEFAULT_P = { insole: 'fullcontact', sandal: 'flipflop_scan' };

export function initWizard(app, prod) {
  A = app; P = prod; setAdvanced(isAdvanced());
  window.FixiWizard = { enter, reset, state: W };
}
export function reset() { Object.assign(W, { step: 1, cat: null, q: '', newMode: false, cust: null, res: {}, sug: {}, showName: false, done: null, sandal: {}, intake: null, engineMeta: {}, fit: {}, tab: 'fit', advSec: 'map' }); }

/* v15.8 intake: shoe type + weight (support level) + Advanced staff sliders */
const intake = () => (W.intake ||= { shoe_type: 'casual', weight_kg: null, support_level: null, staff: {} });
function intakeFromCustomer(c) { const it = c?.settings?.intake; W.intake = { shoe_type: it?.shoe_type || 'casual', weight_kg: it?.weight_kg ?? null, support_level: null, staff: {}, shoe_size: it?.shoe_size ?? null, size_system: it?.size_system || 'eu' }; }
function levelNow() { const it = intake(); return it.support_level || supportFromWeight(it.weight_kg); }
function intakeHtml() {
  const it = intake(), lvl = levelNow();
  return '<div class="card wz-card wz-intake"><b>Which shoes?</b><div class="wz-shoes">' + SHOE_TYPES.map(([k, t, cup]) => '<button class="wz-shoe ' + (it.shoe_type === k ? 'on' : '') + '" data-shoe="' + k + '"><b>' + t + '</b><small>heel cup ' + cup + ' mm' + (k === 'dress' ? ' · slimmer' : '') + '</small></button>').join('') + '</div>' +
    '<label class="field wz-wt">Weight (kg, optional)<input id="wzWeight" class="wz-in" type="number" inputmode="decimal" min="10" max="250" step="0.5" placeholder="e.g. 75" value="' + (it.weight_kg ?? '') + '"></label>' +
    '<div class="wz-size"><label class="field">Shoe size (optional)<input id="wzShoeSize" class="wz-in" type="number" inputmode="decimal" min="1" max="60" step="0.5" placeholder="e.g. 41" value="' + (it.shoe_size ?? '') + '"></label><label class="field">System<select id="wzSizeSys" class="wz-in">' + SIZE_SYSTEMS.map(([k, t]) => '<option value="' + k + '" ' + ((it.size_system || 'eu') === k ? 'selected' : '') + '>' + t + '</option>').join('') + '</select></label></div>' +
    '<p class="wz-level">Support level: <b id="wzLevel" class="lvl-' + lvl + '">' + supportLabel(lvl) + '</b>' + (it.support_level ? ' <small>(set by staff)</small>' : it.weight_kg ? ' <small>(from weight)</small>' : ' <small>(no weight yet)</small>') + '</p>' +
    '<div class="adv-only wz-advbox wz-staff"><b>Advanced: support & build</b>' + staffHtml() + '</div></div>';
}
function staffHtml() {
  const it = intake();
  return '<label class="field">Support level<select id="wzSupp" class="wz-in"><option value="">Auto from weight</option>' + SUPPORT_LEVELS.map(([k, t]) => '<option value="' + k + '" ' + (it.support_level === k ? 'selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
    STAFF_PARAMS.map(([k, t, lo, hi, st, u]) => { const v = it.staff?.[k]; return '<div class="wz-slider"><div class="row-between"><span>' + t + '</span><b id="wzSv_' + k + '">' + (v == null ? 'Auto' : v + ' ' + u) + '</b></div><input type="range" data-staff="' + k + '" min="' + lo + '" max="' + hi + '" step="' + st + '" value="' + (v == null ? (lo + hi) / 2 : v) + '"><small class="muted">' + lo + ' to ' + hi + ' ' + u + (v == null ? ' · auto' : ' · set by staff') + '</small></div>'; }).join('') +
    '<button class="btn ghost" id="wzStaffReset">↺ Reset to auto</button>';
}
function bindIntake() {
  $$('[data-shoe]').forEach(b => b.onclick = () => { intake().shoe_type = b.dataset.shoe; W.engineMeta = {}; render(); });
  const w = $('#wzWeight'); if (w) w.oninput = () => { const v = w.value.trim(); intake().weight_kg = v === '' ? null : Math.max(0, +v) || null; const lvl = levelNow(), el = $('#wzLevel'); if (el) { el.textContent = supportLabel(lvl); el.className = 'lvl-' + lvl; const sm = el.nextElementSibling; if (sm && sm.tagName === 'SMALL' && !intake().support_level) sm.textContent = intake().weight_kg ? '(from weight)' : '(no weight yet)'; } W.engineMeta = {}; };
  const ss = $('#wzShoeSize'); if (ss) ss.oninput = () => { const v = ss.value.trim(); intake().shoe_size = v === '' ? null : (+v > 0 ? +v : null); W.engineMeta = {}; };
  const sy = $('#wzSizeSys'); if (sy) sy.onchange = () => { intake().size_system = sy.value || 'eu'; W.engineMeta = {}; };
  const sp = $('#wzSupp'); if (sp) sp.onchange = () => { intake().support_level = sp.value || null; W.engineMeta = {}; render(); };
  $$('[data-staff]').forEach(sl => sl.oninput = () => { const k = sl.dataset.staff; intake().staff = { ...(intake().staff || {}), [k]: clampStaff(k, sl.value) }; const b = $('#wzSv_' + k); if (b) b.textContent = intake().staff[k] + ' mm'; W.engineMeta = {}; });
  $$('[data-staff]').forEach(sl => sl.onchange = () => render());
  $('#wzStaffReset') && ($('#wzStaffReset').onclick = () => { intake().staff = {}; intake().support_level = null; W.engineMeta = {}; render(); });
}

export function enter() { if (W.done) reset(); render(); }

function nav() {
  return '<div class="wz-nav"><button class="wz-tab on" data-wn="wiz">＋ New fitting</button><button class="wz-tab" data-wn="orders">📋 Orders</button><button class="wz-tab" data-wn="crm">📇 Customers</button><button class="wz-tab" data-wn="more">⋯ More</button>' +
    '<label class="wz-adv"><input type="checkbox" id="wzAdv" ' + (isAdvanced() ? 'checked' : '') + '> Advanced</label></div>';
}
function moreSheet() {
  A.sheet('<h3>More</h3><div class="wz-more">' + [['printers', '🖨 Printers'], ['reports', '📊 Dashboard'], ['capture', '📷 Phone photo scan'], ['integrations', '🔌 POS / inventory']].map(([t, n]) => '<button class="btn ghost big" data-mt="' + t + '">' + n + '</button>').join('') + '<button class="btn ghost big" data-mt="staff">🛠 Full staff dashboard</button></div>');
  $$('[data-mt]').forEach(x => x.onclick = () => { $('#sheet').classList.add('hidden'); if (x.dataset.mt === 'staff') return A.show('s-staff'); A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=' + x.dataset.mt + ']')?.click(), 50); });
}
function bindNav() {
  $$('[data-wn]').forEach(b => b.onclick = () => { const k = b.dataset.wn;
    if (k === 'orders') { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=board]')?.click(), 50); }
    else if (k === 'crm') A.show('s-crm');
    else if (k === 'more') moreSheet();
  });
  $('#wzAdv').onchange = e => { setAdvanced(e.target.checked); render(); };
  $('#wzGear') && ($('#wzGear').onclick = moreSheet);
  $$('[data-pill]').forEach(b => b.onclick = () => { const k = +b.dataset.pill, have = SIDES.some(x => A.state.feet[x]);
    if (k === 0) go(W.step <= 3 ? W.step : 3); else if (!have) A.toast('Add the foot scan first'); else if (k === 1 || k === 2) { W.tab = 'fit'; go(4); } else if (k === 3) { W.tab = 'adv'; go(4); } else if (k === 4) go(5); });
}
/* v16.0 studio top bar: brand, pill stepper (Scan · Analyze · Fit & Validate · Optimize · Export STL), patient chip */
const PILLS = ['Scan', 'Analyze', 'Fit & Validate', 'Optimize', 'Export STL'];
function pillNow() { return W.step <= 3 ? 0 : W.step === 4 ? (W.tab === 'adv' ? 3 : 2) : 4; }
function head() {
  const act = W.done ? 5 : pillNow(), sub = ['Type', 'Customer', 'Scan'];
  const pills = PILLS.map((n, k) => { const done = k < act || (k === 1 && act >= 2), on = k === act, busy = k === 1 && W.step === 4 && !Object.keys(W.fit).length;
    return '<button class="st-pill ' + (on ? 'on' : done ? 'ok' : '') + (busy ? ' busy' : '') + '" data-pill="' + k + '"><span>' + (done ? '✓' : k + 1) + '</span><b>' + n + '</b></button>'; }).join('<i class="st-link"></i>');
  const nm = W.cust?.name || '', id = W.cust?.id ? String(W.cust.id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() : (nm ? 'NEW' : '');
  return '<div class="st-top"><div class="st-brand"><b>FIXIFOOT</b><small>AI ORTHOTIC DESIGN STUDIO</small></div><div class="st-steps">' + pills + '</div>' +
    '<div class="st-patient">' + (nm ? '<span class="st-av">' + esc(nm.trim()[0] || '?').toUpperCase() + '</span><div><small>Patient</small><b>' + esc(nm) + '</b>' + (id ? '<small>ID: ' + esc(id) + '</small>' : '') + '</div>' : '<div><small>Patient</small><b>Not chosen</b></div>') + '<button class="st-gear" id="wzGear" aria-label="Settings">⚙</button></div></div>' +
    (W.step <= 3 && !W.done ? '<div class="st-sub">' + sub.map((n, k) => '<span class="' + (k + 1 === W.step ? 'on' : k + 1 < W.step ? 'ok' : '') + '">' + (k + 1 < W.step ? '✓ ' : '') + n + '</span>').join('<i>›</i>') + '</div>' : '');
}
function render() {
  const root = $('#wizRoot'); if (!root) return;
  const body = W.done ? doneHtml() : [null, step0, step1, step2, step3, step4][W.step]();
  const key = W.done ? 'done' : W.step + (W.step === 4 ? W.tab : ''), anim = key !== W._lastKey && !reducedMotion(); W._lastKey = key;
  root.innerHTML = head() + nav() + '<div class="wz-body ' + (anim ? 'wz-anim' : '') + ' wz-s' + W.step + '">' + body + '</div>';
  bindNav(); (W.done ? bindDone : [null, bind0, bind1, bind2, bind3, bind4][W.step])();
}
const go = n => { W.step = n; render(); window.scrollTo(0, 0); };
const bottom = (back, next, nextLabel, dis) => '<div class="wz-bottom">' + (back ? '<button class="btn ghost big" id="wzBack">← Back</button>' : '<span></span>') + (next ? '<button class="btn primary big wz-next" id="wzNext" ' + (dis ? 'disabled' : '') + '>' + nextLabel + '</button>' : '') + '</div>';

/* ---------- 0. product type ---------- */
function step0() {
  const img = id => A.R.PRODUCTS.find(p => p.id === id)?.image || '';
  return '<h2 class="wz-h">What are we making?</h2><div class="wz-cats">' +
    [['insole', 'Insoles', 'Custom 3D-printed insoles for shoes', 'fullcontact'], ['sandal', 'Sandals & flip-flops', 'Custom footbed sandals, slides, flip-flops, clogs', 'flipflop']].map(([k, n, d, pid]) => '<button class="wz-cat ' + (W.cat === k ? 'on' : '') + '" data-cat="' + k + '"><img src="' + esc(img(pid)) + '" alt=""><b>' + n + '</b><small>' + d + '</small></button>').join('') + '</div>';
}
function bind0() { $$('[data-cat]').forEach(b => b.onclick = () => { if (W.cat !== b.dataset.cat) { W.cat = b.dataset.cat; W.res = {}; W.sandal = {}; } setDefaultProduct(true); go(2); }); }
function setDefaultProduct(force) { const s = A.state; if (force || !s.product || catOfP(s.product) !== W.cat) { const p = A.R.PRODUCTS.find(x => x.id === DEFAULT_P[W.cat || 'insole']) || A.R.PRODUCTS.find(x => catOfP(x) === W.cat); s.product = p; s.color = p.colors?.[0]; s.strapColor = p.strapColors?.[0] || null; s.design = null; } }
/* ---------- 1. customer ---------- */
function step1() {
  const all = A.crmAll(), q = W.q.trim().toLowerCase();
  const list = (q ? all.filter(c => (c.name || '').toLowerCase().includes(q) || (c.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '§')) : all.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))).slice(0, 8);
  return '<h2 class="wz-h">Who is the customer?</h2>' +
    (W.newMode ? '<div class="card wz-card"><label class="field">Name<input id="wzName" class="wz-in" placeholder="Full name" autocomplete="off"></label><label class="field">Mobile (optional)<input id="wzPhone" class="wz-in" inputmode="tel" placeholder="09xx xxx xxxx"></label></div>' + bottom(true, true, 'Next →') +
      '<button class="btn ghost wz-link" id="wzOld">Find an existing customer instead</button>'
    : '<button class="btn ghost wz-link" id="wzType">← ' + (W.cat === 'sandal' ? 'Sandals & flip-flops' : 'Insoles') + ' · change</button><button class="btn primary big wz-wide" id="wzNew">＋ New customer</button><input id="wzQ" class="wz-in wz-search" placeholder="🔍 Search name or mobile" value="' + esc(W.q) + '">' +
      '<button class="wz-row wz-ben" id="wzBen"><b>👤 Benjamin</b><small>EZSTEP scan ready · tap to continue</small><span>›</span></button>' +
      '<div class="wz-list">' + (list.length ? list.map(c => '<button class="wz-row" data-cid="' + esc(c.id) + '"><b>' + esc(c.name || 'No name') + '</b><small>' + esc(c.phone || '') + (Object.keys(c.feet || {}).length ? ' · scan saved' : '') + (c.orders?.length ? ' · ' + c.orders.length + ' order' + (c.orders.length > 1 ? 's' : '') : '') + '</small><span>›</span></button>').join('') : '<p class="muted">No customers found.</p>') + '</div>');
}
function freshState() { const s = A.state; s.rx = null; s.edit = null; s.feet = {}; s.uploaded = {}; s.qa = {}; s.staffAdds = new Set(); s.staffRemoves = new Set(); s.archOverride = {}; s.fitOver = {}; s.customerId = null; W.res = {}; W.sug = {}; }
/* v15.6: Benjamin's EZSTEP scans ship with the site (assets/scans), so a phone needs no file upload */
const BEN_FILES = { R: 'assets/scans/benjamin-right.stl', L: 'assets/scans/benjamin-left.stl' };
const isBen = n => /benj|binyamin|בנימין/i.test(String(n || ''));
async function loadBenjaminScans() {
  A.toast("Loading Benjamin's scan…");
  for (const [sd, url] of Object.entries(BEN_FILES)) {
    const res = await fetch(url, { cache: 'no-cache' }); if (!res.ok) throw new Error('scan file not available (' + res.status + ')');
    const buf = await res.arrayBuffer(); const name = 'Benjamin-' + (sd === 'R' ? 'right' : 'left') + '.stl';
    const r = await A.ingestScan(new File([buf], name)); window.__fixiFit.applyAligned(r.res, name, r.raw);
  }
  A.recompute(); W.res = {}; W.sug = {};
}
function bind1() {
  $('#wzBack') && ($('#wzBack').onclick = () => go(1)); $('#wzType') && ($('#wzType').onclick = () => go(1));
  if (W.newMode) {
    $('#wzName').focus(); $('#wzOld').onclick = () => { W.newMode = false; render(); };
    $('#wzNext').onclick = () => { const n = $('#wzName').value.trim(); if (!n) { A.toast('Type the customer name'); $('#wzName').focus(); return; }
      freshState(); W.cust = { name: n, phone: $('#wzPhone').value.trim(), isNew: true }; intakeFromCustomer(null); W.showName = false; go(3); };
    return;
  }
  $('#wzNew').onclick = () => { W.newMode = true; render(); };
  $('#wzBen') && ($('#wzBen').onclick = async () => {
    const c = A.crmAll().find(x => isBen(x.name)); freshState();
    if (c) { A.loadCustomer(c); A.state.rx = null; A.state.edit = null; W.cust = { id: c.id, name: c.name, phone: c.phone }; intakeFromCustomer(c); } else { W.cust = { name: 'Benjamin', phone: '', isNew: true }; intakeFromCustomer(null); }
    W.showName = false; setDefaultProduct(true); A.state.feet = {}; A.state.uploaded = {};
    go(3); try { await loadBenjaminScans(); } catch (e) { A.toast("Could not load Benjamin's scan: " + e.message, 5000); }
    render(); });
  const q = $('#wzQ'); q.oninput = () => { W.q = q.value; const pos = q.selectionStart; render(); const q2 = $('#wzQ'); q2.focus(); q2.setSelectionRange(pos, pos); };
  $$('[data-cid]').forEach(b => b.onclick = () => { const c = A.crmAll().find(x => x.id === b.dataset.cid); if (!c) return; freshState(); A.loadCustomer(c); A.state.rx = null; A.state.edit = null; setDefaultProduct(true); W.cust = { id: c.id, name: c.name, phone: c.phone }; intakeFromCustomer(c); go(3); });
}

/* ---------- 2. scan ---------- */
function footLine(sd) { const f = A.state.feet[sd]; if (!f) return '<div class="wz-foot miss"><b>' + sideName(sd) + ' foot</b><span>No scan yet</span></div>';
  const arch = { flat: 'Flat arch', low: 'Low arch', normal: 'Normal arch', high: 'High arch' }[f.archType] || '';
  return '<div class="wz-foot ok"><b>✓ ' + sideName(sd) + ' foot</b><span>' + (f.length ? (f.length / 10).toFixed(1) + ' cm' : '') + (arch ? ' · ' + arch : '') + (['sample', 'demo'].includes(f.source) ? ' · demo' : '') + '</span>' + (isAdvanced() && f.archHeightMm != null ? '<small>arch ' + f.archHeightMm + ' mm · ' + esc(f.align?.sideMethod || '') + '</small>' : '') + '</div>'; }
function step2() {
  const have = SIDES.filter(s => A.state.feet[s]);
  return '<h2 class="wz-h">Add the foot scan</h2><p class="wz-sub">' + esc(W.cust?.name || '') + (W.cust?.isNew ? ' · new customer' : '') + '</p>' +
    '<div class="wz-feet">' + SIDES.map(footLine).join('') + '</div>' +
    (W.cat !== 'sandal' ? intakeHtml() : '') +
    '<label class="btn primary big wz-wide wz-file">⬆ Upload scan files<input type="file" id="wzFile" accept=".stl,.obj,.ply,.zip,model/stl,*/*" multiple hidden></label>' +
    '<p class="wz-hint">Choose the left and right files together (STL / OBJ / PLY / ZIP). The app finds which foot is which.</p>' +
    '<button class="btn ghost big wz-wide" id="wzBenScan">🦶 ' + (SIDES.some(s => A.state.feet[s]) ? 'Use saved scan: ' : 'Load ') + 'Benjamin (EZSTEP left + right)</button>' +
    '<button class="btn ghost big wz-wide" id="wzPhoto">📷 Take photos with this phone</button>' +
    bottom(true, true, 'Next →', !have.length);
}
function bind2() {
  bindIntake();
  $('#wzBack').onclick = () => go(2);
  $('#wzBenScan').onclick = async () => { try { A.state.feet = {}; A.state.uploaded = {}; await loadBenjaminScans(); if (!W.cust) W.cust = { name: 'Benjamin', phone: '', isNew: true }; A.toast(`✓ Benjamin's scan loaded (left + right)`); } catch (e) { A.toast(`Could not load Benjamin's scan: ` + e.message, 5000); } render(); };
  $('#wzPhoto').onclick = () => { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=capture]')?.click(), 50); };
  $('#wzFile').onchange = async e => { const files = [...(e.target.files || [])]; if (!files.length) return;
    for (const f of files) { try { const r = await A.ingestScan(f); const side = window.__fixiFit.applyAligned(r.res, r.name || f.name, r.raw); A.toast('✓ ' + sideName(side) + ' foot loaded'); } catch (er) { console.warn(er); A.toast('Could not read ' + f.name + ': ' + er.message, 4500); } }
    A.recompute(); W.res = {}; W.sug = {}; render(); };
  $('#wzNext').onclick = () => go(4);
}

/* ---------- 3. check (auto-Rx + contact) ---------- */
function ensureProductDefault() { W.cat ||= 'insole'; setDefaultProduct(false); }
function analyse() {
  ensureProductDefault(); const s = A.state, sides = SIDES.filter(x => s.feet[x]);
  s.rx = null; s.edit = null; A.recompute();
  const rx = {}; for (const sd of sides) { const fit = A.fittingFor(sd); if (!fit) continue; const other = sides.find(x => x !== sd);
    const sg = suggestRx(fit, { soleOnly: !!s.feet[sd]?.align?.soleOnly, archH: A.footModel(sd)?.archH, otherArchH: other ? A.footModel(other)?.archH : null, conditions: [...(s.conditions || [])] });
    W.sug[sd] = { ...sg, at: new Date().toISOString() }; rx[sd] = sg.rx; }
  s.rx = rx; A.recompute();
  for (const sd of sides) { try { const md = A.footModel(sd), fv = A.fitFor(sd); if (!md || !fv) continue; W.res[sd] = contactCheck(md, fv.geo, { params: fv.spec.params, rx: rx[sd], scanMethod: rx[sd]?.scanMethod || 'unknown', soft: true }); } catch (e) { console.warn('contact', e); } }
}
/* v16.0 Fit & Validate studio – main screen: 3D fit view, gap legend, cross-section, fit match, recommendations, one big button */
const pct1 = v => (v == null ? '–' : (+v).toFixed(1).replace(/\.0$/, '') + '%');
function studioOrder() { return { id: 'WIZARD', wf: { intake: { ...intake() }, category: W.cat || 'insole', rx: A.state.rx || W.sug, rxAuto: true, sandal: W.sandal, label: { showName: !!W.showName, name: W.cust?.name } } }; }
const studioCust = () => ({ id: W.cust?.id || null, name: W.cust?.name || null });
function matchHtml(sd) {
  const f = W.fit[sd], m = f?.m;
  if (!m) return '<div class="fs-match-in"><div class="fs-gauge"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" class="g-bg"/></svg><div class="fs-gv"><b>…</b><small>Fit match</small></div></div><div class="fs-rows"><p class="muted">' + (f && !f.m ? 'Preview only – no fit numbers yet.' : 'Measuring the fit…') + '</p></div></div>';
  const v = verdictOf(m.fitMatch), C = 2 * Math.PI * 52;
  const row = (t, val, ok, hint) => '<div class="fs-row"><span>' + t + (hint ? '<small>' + hint + '</small>' : '') + '</span><b data-count="' + val + '" data-suffix="%">' + pct1(val) + '</b><i class="' + (ok ? 'ok' : 'warn') + '">' + (ok ? '✓' : '!') + '</i></div>';
  return '<div class="fs-match-in"><div class="fs-gauge fs-' + v.cls + '"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" class="g-bg"/><circle cx="60" cy="60" r="52" class="g-fg" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - m.fitMatch / 100)).toFixed(1) + '" style="--c:' + C.toFixed(1) + '"/></svg><div class="fs-gv"><b data-count="' + m.fitMatch + '" data-suffix="%">' + pct1(m.fitMatch) + '</b><small>Fit match</small></div></div>' +
    '<div class="fs-rows"><p class="fs-verdict fs-' + v.cls + '">' + (v.cls === 'good' ? '✓ ' : '⚠ ') + v.text + '</p>' + (f.kind === 'app' ? '<p class="fs-prev">Preview – the print engine is offline</p>' : '') +
    row('Perfect contact', m.contact, m.contact >= 70, 'within 0.5 mm') + row('Support coverage', m.support, m.support >= 85, 'heel, arch, ball') + row('Needs a check', m.bands[3], m.bands[3] <= 10, 'over 1.5 mm') + '</div></div>';
}
function recsHtml(sd) { const m = W.fit[sd]?.m; if (!m) return '<p class="muted">Recommendations appear when the fit is measured.</p>';
  return m.recs.map(r => '<div class="fs-rec ' + (r.ok ? 'ok' : 'warn') + '"><i>' + (r.ok ? '✓' : '!') + '</i><span><b>' + esc(r.k) + '</b>' + esc(r.t) + '</span></div>').join(''); }
function sidePill(sd) { const m = W.fit[sd]?.m; return '<button class="fs-side" data-f3s="' + sd + '"><b>' + sideName(sd) + ' foot</b><small>' + (m ? pct1(m.fitMatch) + ' fit' : '…') + '</small></button>'; }
function step3() {
  const s = A.state, sides = SIDES.filter(x => s.feet[x]);
  if (!Object.keys(W.res).length) analyse();
  ensureProductDefault();
  const it = intake(), sd = curSide(), adv = W.tab === 'adv';
  return '<div class="fs ' + (adv ? 'fs-advmode' : '') + '" id="wzF3d">' +
    '<div class="fs-head"><div><h2 class="wz-h">' + (adv ? 'Optimize' : 'Fit &amp; Validate') + '</h2><p class="wz-sub">' + esc(W.cust?.name || '') + ' · ' + esc(shoeName(it.shoe_type)) + ' · ' + esc(supportLabel(levelNow())) + ' support</p></div>' +
    '<div class="fs-tabs"><button class="' + (adv ? '' : 'on') + '" data-tab="fit">3D fit view</button><button class="' + (adv ? 'on' : '') + '" data-tab="adv">Advanced</button></div></div>' +
    (sides.length > 1 ? '<div class="fs-sides">' + sides.map(sidePill).join('') + '</div>' : '') +
    '<div class="fs-grid"><div class="fs-hero glow"><span class="fs-srcchip" data-src>Loading…</span>' + viewerHtml() + '</div>' +
    '<div class="fs-col">' + (adv ? advHtml() :
      '<div class="glow fs-card fs-match" id="fsMatch">' + matchHtml(sd) + '</div>' +
      '<div class="glow fs-card fs-legend"><h4>Gap / contact map <small>(mm)</small></h4><div class="f3d-legend" data-legend data-keep="1">' + legendHtml() + '</div></div>' +
      '<div class="glow fs-card fs-sec"><h4>Cross section <b data-sec-mm>–</b></h4><canvas data-sec-canvas width="560" height="170"></canvas><input type="range" min="2" max="98" value="52" data-section aria-label="Section position"><div class="fs-secax"><span>Heel</span><span>Arch</span><span>Ball</span><span>Toes</span></div></div>') +
    '</div></div>' +
    (adv ? '' : '<div class="glow fs-card fs-recs"><h4>Smart recommendations</h4><div class="fs-reclist" id="fsRecs">' + recsHtml(sd) + '</div></div>') +
    '<div class="fs-cta"><button class="btn ghost big" id="wzBack">←</button><button class="btn primary big fs-go" id="wzNext">Finalize &amp; Export STL <span>→</span></button></div>' +
    '<button class="btn ghost wz-link" id="wzSenior">Not sure? Save for senior check</button></div>';
}
const curSide = () => { const sides = SIDES.filter(x => A.state.feet[x]); return W.side && sides.includes(W.side) ? W.side : sides[0]; };
const shoeName = t => (SHOE_TYPES.find(x => x[0] === t) || SHOE_TYPES[1])[1];
function countUp(root) {
  root.querySelectorAll('[data-count]').forEach(el => { const to = +el.dataset.count, suf = el.dataset.suffix || ''; if (!isFinite(to)) return;
    if (reducedMotion()) { el.textContent = pct1(to); return; } const t0 = performance.now(), d = 1100;
    const tick = t => { const k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 3); el.textContent = (to * e).toFixed(1).replace(/\.0$/, '') + suf; if (k < 1) requestAnimationFrame(tick); else el.textContent = pct1(to); }; requestAnimationFrame(tick); });
}
function refreshFit(sd, animate) {
  if (sd !== curSide()) { $$('.fs-side').forEach(b => { if (b.dataset.f3s === sd) b.querySelector('small').textContent = W.fit[sd]?.m ? pct1(W.fit[sd].m.fitMatch) + ' fit' : '…'; }); return; }
  const mc = $('#fsMatch'); if (mc) { mc.innerHTML = matchHtml(sd); if (animate) { mc.classList.remove('fs-pop'); void mc.offsetWidth; mc.classList.add('fs-pop'); countUp(mc); } }
  const rc = $('#fsRecs'); if (rc) rc.innerHTML = recsHtml(sd);
  $$('.fs-side').forEach(b => { const m = W.fit[b.dataset.f3s]?.m; b.querySelector('small').textContent = m ? pct1(m.fitMatch) + ' fit' : '…'; });
  $$('.st-pill.busy').forEach(p => { p.classList.remove('busy'); p.classList.add('ok'); p.querySelector('span').textContent = '✓'; });
  if (W.tab === 'adv') fillAdv();
}
function bind3() {
  const host = $('#wzF3d');
  mountFit3D(host, { A, sides: SIDES, side: curSide(), contact: W.res, onSide: sd => { W.side = sd; refreshFit(sd, false); },
    onEngine: (sd, r) => { const m = engineMeta(r); if (m) W.engineMeta[sd] = m; },
    onFit: (sd, d) => { const first = !W.fit[sd]?.m || W.fit[sd]?.shown !== true; W.fit[sd] = { ...d, shown: true }; refreshFit(sd, first);
      // measure the other foot in the background so its button shows its fit % too
      for (const o of SIDES.filter(x => x !== sd && A.state.feet[x] && !W.fit[x]?.m)) fitSummary(A, o, studioCust(), studioOrder()).then(f => { if (f?.m && !W.fit[o]?.m) { W.fit[o] = { m: f.m, grid: f.grid, kind: f.kind }; const m = f.src?.res ? engineMeta(f.src.res) : null; if (m) W.engineMeta[o] = m; if (W.step === 4) refreshFit(o, false); } }).catch(() => {}); },
    customer: studioCust(), order: studioOrder() });
  W.side = curSide(); setExplode(W.tab === 'adv' && W.advSec === 'layers' && !!W.explode);
  if (W.fit[W.side]?.m) countUp($('#fsMatch') || host);
  $$('[data-tab]').forEach(b => b.onclick = () => { if (W.tab === b.dataset.tab) return; W.tab = b.dataset.tab; render(); });
  if (W.tab === 'adv') bindAdv();
  $('#wzBack').onclick = () => { W.tab = 'fit'; go(3); };
  $('#wzNext').onclick = () => go(5);
  $('#wzSenior').onclick = () => create(false);
}
/* ---------- Advanced (Optimize) tab: everything that is not needed for the simple yes/no ---------- */
const ADV = [['map', 'Contact map'], ['layers', 'Exploded view'], ['support', 'Support analysis'], ['adjust', 'Adjust & optimize'], ['compare', 'Comparison'], ['report', 'Report']];
function advHtml() {
  return '<div class="glow fs-card fs-adv"><div class="fs-advnav">' + ADV.map(([k, t]) => '<button class="' + (W.advSec === k ? 'on' : '') + '" data-adv="' + k + '">' + t + '</button>').join('') + '</div><div id="fsAdvBody">' + advBody() + '</div></div>';
}
function bandCanvas(sd) { return '<div class="fs-sole"><canvas id="fsSole' + sd + '" width="130" height="300"></canvas><b>' + sideName(sd) + '</b><small>' + (W.fit[sd]?.m ? pct1(W.fit[sd].m.fitMatch) + ' fit' : 'measuring…') + '</small></div>'; }
function advBody() {
  const sides = SIDES.filter(x => A.state.feet[x]), sd = curSide(), m = W.fit[sd]?.m;
  switch (W.advSec) {
    case 'map': return '<h4>Plantar contact map (real gap, both feet)</h4><div class="fs-soles">' + sides.map(bandCanvas).join('') + '</div><div class="f3d-legend">' + legendHtml() + '</div>';
    case 'layers': return '<h4>Exploded view</h4><p class="muted">Lifts the foot scan off the insole in the 3D view so you can see each layer: foot scan, contact layer (gap colours) and the custom insole.</p><label class="switch fs-switch"><input type="checkbox" data-explode> Explode layers</label><div class="f3d-tools f3d-views"><span>View:</span><div class="seg small">' + [['iso', '3D'], ['side', 'Side'], ['front', 'Front'], ['top', 'Top']].map(([k, t]) => '<button class="seg-btn" data-f3v="' + k + '">' + t + '</button>').join('') + '</div></div>';
    case 'support': return '<h4>Support analysis · ' + sideName(sd) + ' foot</h4>' + (m ? '<table class="fs-tab"><tr><th>Area</th><th>Average gap</th><th>Touching</th><th>Needs a check</th></tr>' + m.callouts.map(c => '<tr><td>' + esc(c.name) + '</td><td class="b' + c.band + '">' + c.mm.toFixed(1) + ' mm</td><td><span class="fs-bar"><i style="width:' + c.okPct + '%"></i></span>' + c.okPct + '%</td><td>' + c.redPct + '%</td></tr>').join('') + '</table><p class="muted small">Planned support (engine): ' + pct1(m.planned) + ' of the sole · firm spots beyond plan: ' + pct1(m.pressing) + '</p>' : '<p class="muted">Measuring…</p>');
    case 'adjust': return '<h4>Adjust &amp; optimize</h4><p class="muted small">Change only if needed – the insole is rebuilt by the engine and the fit is measured again.</p><div class="wz-staff fs-staff">' + staffHtml() + '</div>';
    case 'compare': return '<h4>Right vs left</h4><table class="fs-tab"><tr><th></th>' + sides.map(x => '<th>' + sideName(x) + '</th>').join('') + '</tr>' +
      [['Fit match', x => pct1(W.fit[x]?.m?.fitMatch)], ['Perfect contact', x => pct1(W.fit[x]?.m?.contact)], ['Support coverage', x => pct1(W.fit[x]?.m?.support)], ['Needs a check', x => pct1(W.fit[x]?.m?.bands?.[3])], ...ZONES.map(([k, n]) => [n + ' gap', x => { const c = W.fit[x]?.m?.callouts.find(y => y.key === k); return c ? c.mm.toFixed(1) + ' mm' : '–'; }]), ['Heel cup', x => W.engineMeta[x]?.heel_cup_depth_mm != null ? (+W.engineMeta[x].heel_cup_depth_mm).toFixed(1) + ' mm' : '–']]
        .map(([t, f]) => '<tr><td>' + t + '</td>' + sides.map(x => '<td>' + f(x) + '</td>').join('') + '</tr>').join('') + '</table>';
    case 'report': { const em = W.engineMeta[sd] || {}, r = W.res[sd]; const rs = em.recommended_size;
      return '<h4>Report · ' + sideName(sd) + ' foot</h4><table class="fs-tab">' + [['Data source', sourceLabel(W.fit[sd]?.kind || 'app')], ['Shoe type', em.shoe_type || intake().shoe_type], ['Support level', em.support_level || levelNow()], ['Heel cup used', em.heel_cup_depth_mm != null ? (+em.heel_cup_depth_mm).toFixed(1) + ' mm' : '–'], ['Recommended size', rs ? 'EU ' + rs.eu + ' · US M ' + rs.us_men + ' · US W ' + rs.us_women + ' · UK ' + rs.uk : '–'], ['Print', em.print ? [em.print.infill_pct != null ? 'infill ' + em.print.infill_pct + '%' : '', em.print.walls != null ? em.print.walls + ' walls' : '', em.print.pattern || ''].filter(Boolean).join(' · ') : '–'], ['In-app preview check', r ? Math.round(r.score) + '% (estimate before the engine)' : '–']].map(([k, v]) => '<tr><td>' + k + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>' +
        '<p class="muted small">Prescription: ' + rxSummary(A.state.rx?.[sd] || {}).map(x => esc(x[0]) + ' ' + esc(x[1])).join(' · ') + '</p><p class="muted small">Pressure and load simulation are not shown: the engine does not measure pressure.</p>'; }
  }
  return '';
}
function drawSole(cv, grid) {
  const x = cv.getContext('2d'), w = cv.width, h = cv.height; x.clearRect(0, 0, w, h); if (!grid) return;
  const cw = w / grid.nx, ch = h / grid.nz;
  for (let j = 0; j < grid.nz; j++) for (let i = 0; i < grid.nx; i++) { const c = grid.codes[j * grid.nx + i]; if (c === '.') continue; x.fillStyle = BANDS[+c].color; x.globalAlpha = 0.92; x.fillRect(i * cw, h - (j + 1) * ch, cw + 0.6, ch + 0.6); }
  x.globalAlpha = 1;
}
async function fillAdv() {
  const body = $('#fsAdvBody'); if (!body) return;
  if (W.advSec === 'map') for (const sd of SIDES.filter(x => A.state.feet[x])) { const cv = $('#fsSole' + sd); if (cv && W.fit[sd]?.grid) drawSole(cv, W.fit[sd].grid); }
}
function bindAdv() {
  $$('[data-adv]').forEach(b => b.onclick = () => { W.advSec = b.dataset.adv; $$('[data-adv]').forEach(x => x.classList.toggle('on', x === b)); $('#fsAdvBody').innerHTML = advBody(); bindAdvBody(); });
  bindAdvBody();
  // both feet for the map / comparison (cached engine results; the gap runs in a worker)
  for (const sd of SIDES.filter(x => A.state.feet[x])) if (!W.fit[sd]?.m) fitSummary(A, sd, studioCust(), studioOrder()).then(d => { if (d) { W.fit[sd] = { m: d.m, grid: d.grid, kind: d.kind, shown: W.fit[sd]?.shown }; const m = d.src?.res ? engineMeta(d.src.res) : null; if (m) W.engineMeta[sd] = m; if (W.step === 4 && W.tab === 'adv') { $('#fsAdvBody') && ($('#fsAdvBody').innerHTML = advBody()); bindAdvBody(); } } }).catch(e => console.warn(e));
}
function bindAdvBody() {
  if (W.advSec === 'layers') { const ex = $('#fsAdvBody [data-explode]'); ex.checked = !!W.explode; ex.onchange = () => { W.explode = ex.checked; setExplode(ex.checked); }; $$('#fsAdvBody [data-f3v]').forEach(b => b.onclick = () => setView(b.dataset.f3v)); }
  if (W.advSec === 'adjust') { bindIntake(); $$('[data-staff]').forEach(sl => sl.onchange = () => { W.fit = {}; render(); }); const sp = $('#wzSupp'); if (sp) sp.onchange = () => { intake().support_level = sp.value || null; W.engineMeta = {}; W.fit = {}; render(); }; const rs = $('#wzStaffReset'); if (rs) rs.onclick = () => { intake().staff = {}; intake().support_level = null; W.engineMeta = {}; W.fit = {}; render(); }; }
  fillAdv();
}
function sandalDefaults() { const s = A.state, p = s.product, Lmax = Math.max(0, ...SIDES.map(x => s.feet[x]?.length || 0));
  let eu = ''; try { eu = String(A.sizeFromLength(Lmax).eu); } catch {}
  W.sandal = { size: eu, soleColor: s.color || p.colors?.[0], strapColor: p.strapColors ? (s.strapColor || p.strapColors[0]) : null, soleThickness: 'standard', textPlace: 'footbed', ...W.sandal }; }
function sandalOptions() {
  sandalDefaults(); const p = A.state.product, S = W.sandal, sw = (k, list) => '<div class="wz-sw">' + list.map(c => '<button class="wz-swb ' + (S[k] === c ? 'on' : '') + '" data-so="' + k + '|' + c + '" style="background:' + c + '" aria-label="' + c + '"></button>').join('') + '</div>';
  const chips = (k, list) => '<div class="wz-chips">' + list.map(([v, n]) => '<button class="wz-chip ' + (S[k] === v ? 'on' : '') + '" data-so="' + k + '|' + v + '">' + n + '</button>').join('') + '</div>';
  return '<div class="wz-sandal"><label class="field">Size (EU)<select id="wzSize" class="wz-in">' + Array.from({ length: 15 }, (_, i) => String(34 + i)).map(v => '<option ' + (S.size === v ? 'selected' : '') + '>' + v + '</option>').join('') + '</select></label>' +
    '<div><b>Sole colour</b>' + sw('soleColor', p.colors || []) + '</div>' + (p.strapColors ? '<div><b>Strap colour</b>' + sw('strapColor', p.strapColors) + '</div>' : '') +
    '<div><b>Sole thickness</b>' + chips('soleThickness', [['slim', 'Slim'], ['standard', 'Standard'], ['thick', 'Thick']]) + '</div>' +
    '<div><b>Name / logo on</b>' + chips('textPlace', [['footbed', 'Footbed'], ['side', 'Side']]) + '<small class="wz-note">Note: the print engine still puts the text under the sole for now.</small></div></div>';
}
function priceAndSku() { const s = A.state, p = s.product; let total = null; try { total = A.priceLines(A.currentSpec()).reduce((a, l) => a + (+l[1] || 0), 0); } catch {}
  const size = W.cat === 'sandal' ? (W.sandal.size || '') : (() => { try { return String(A.sizeFromLength(Math.max(...SIDES.map(x => s.feet[x]?.length || 0))).eu); } catch { return ''; } })();
  const sku = ['FX', W.cat === 'sandal' ? 'SAN' : 'INS', p.id.toUpperCase().replace(/[^A-Z0-9]/g, ''), size ? 'EU' + size : null, W.cat === 'sandal' ? String(W.sandal.soleColor || '').replace('#', '').slice(0, 6).toUpperCase() : null, W.cat === 'sandal' && W.sandal.soleThickness && W.sandal.soleThickness !== 'standard' ? W.sandal.soleThickness.toUpperCase() : null].filter(Boolean).join('-');
  return { total, sku, size }; }
/* ---------- 4. approve & print ---------- */
function step4() {
  const s = A.state, sides = SIDES.filter(x => s.feet[x]), fits = sides.map(sd => W.fit[sd]?.m?.fitMatch).filter(v => v != null);
  const worstFit = fits.length ? Math.min(...fits) : null, v = worstFit != null ? verdictOf(worstFit) : plainVerdict(Math.min(...sides.map(sd => W.res[sd]?.score ?? 100)));
  const prods = A.R.PRODUCTS.filter(p => catOfP(p) === W.cat).slice(0, 6), name = cleanName(W.cust?.name);
  return '<h2 class="wz-h">Export STL</h2><p class="wz-sub">Check the summary, then send it to the printer.</p>' +
    '<div class="card wz-card wz-sum glow"><div><small>Customer</small><b>' + esc(W.cust?.name) + '</b></div><div><small>Product</small><b>' + esc(s.product?.name) + '</b></div><div><small>Type</small><b>' + (W.cat === 'sandal' ? 'Sandals & flip-flops' : 'Insoles') + '</b></div><div><small>Feet</small><b>' + sides.map(sideName).join(' + ') + '</b></div>' + (() => { const q = priceAndSku(); return '<div><small>Price</small><b>' + (q.total != null ? '₱' + q.total.toLocaleString('en-PH') : '–') + '</b></div><div><small>SKU</small><b class="wz-sku">' + esc(q.sku) + '</b></div>'; })() + (W.cat === 'sandal' ? '<div><small>Size · thickness</small><b>EU ' + esc(W.sandal.size) + ' · ' + esc(W.sandal.soleThickness) + '</b></div>' : '') +
    '<div><small>Fit</small><b class="wz-' + v.cls + '-t">' + v.text + (worstFit != null ? ' · ' + sides.map(sd => sd + ' ' + pct1(W.fit[sd]?.m?.fitMatch)).join(' / ') : '') + '</b></div><div><small>' + (W.cat === 'sandal' ? 'Text on ' + (W.sandal.textPlace === 'side' ? 'side' : 'footbed') : 'Text under heel') + '</small><b>FIXIFOOT' + (W.showName ? ' · ' + esc(name) : '') + ' · L/R · order no.</b></div></div>' +
    '<div class="card wz-card glow"><b>Product</b><div class="wz-chips">' + prods.map(p => '<button class="wz-chip ' + (s.product?.id === p.id ? 'on' : '') + '" data-pid="' + p.id + '">' + esc(p.name.replace(/^Fixifoot /, '')) + '</button>').join('') + '</div>' +
      (W.cat === 'sandal' ? sandalOptions() : '') +
      '<div class="wz-text"><label class="switch"><input type="checkbox" id="wzNameOn" ' + (W.showName ? 'checked' : '') + '> Add name under the heel: <b>' + esc(name || '–') + '</b></label></div></div>' +
    (v.cls === 'bad' ? '<p class="wz-warn wz-bad">⚠ The fit needs a check. Look at the scan first, or save it for a senior check.</p>' : '') +
    '<div class="fs-cta"><button class="btn ghost big" id="wzBack">←</button><button class="btn primary big fs-go" id="wzNext">✓ Approve &amp; send to print</button></div><button class="btn ghost wz-link" id="wzSenior">Save for senior check instead</button>';
}
function bind4() {
  $('#wzBack').onclick = () => go(4); $('#wzNext').onclick = () => create(true); $('#wzSenior').onclick = () => create(false);
  $$('[data-pid]').forEach(b => b.onclick = () => { const p = A.R.PRODUCTS.find(x => x.id === b.dataset.pid); A.state.product = p; A.state.color = p.colors?.[0]; A.state.design = null; W.res = {}; W.fit = {}; analyse(); render(); });
  $('#wzNameOn').onchange = e => { W.showName = e.target.checked; render(); };
  $$('[data-so]').forEach(b => b.onclick = () => { const [k, v] = b.dataset.so.split('|'); W.sandal[k] = v; if (k === 'soleColor') A.state.color = v; if (k === 'strapColor') A.state.strapColor = v; render(); });
  $('#wzSize') && ($('#wzSize').onchange = e => { W.sandal.size = e.target.value; });
}

async function create(approve) {
  if (W.busy) return; W.busy = true;
  // v15.9: engine metadata for BOTH feet, even if staff opened only one side's 3D view (uses the cached engine result or fetches it)
  if (W.cat !== 'sandal') { try {
    const sides0 = SIDES.filter(x => A.state.feet[x]), cust0 = { id: W.cust?.id || null, name: W.cust?.name || null };
    const ord0 = { id: 'WIZARD', wf: { intake: { ...intake() }, category: W.cat || 'insole', rx: A.state.rx || W.sug, rxAuto: true, sandal: W.sandal, label: { showName: !!W.showName, name: W.cust?.name } } };
    const got = await Promise.race([Promise.all(sides0.map(sd => engineFor(A, sd, cust0, ord0, {}).catch(() => null))), new Promise(res => setTimeout(() => res(null), 95000))]);
    if (got) got.forEach((src, i) => { const m = src?.res ? engineMeta(src.res) : null; if (m) W.engineMeta[sides0[i]] = m; });
    // v16.0: real gap fit for both feet (cached engine result + worker), saved on the order for the PDF
    if (got) { const fs = await Promise.all(sides0.map(sd => W.fit[sd]?.m ? Promise.resolve(W.fit[sd]) : fitSummary(A, sd, cust0, ord0).catch(() => null))); fs.forEach((d, i) => { if (d?.m) W.fit[sides0[i]] = { m: d.m, grid: d.grid, kind: d.kind, shown: W.fit[sides0[i]]?.shown }; }); }
  } catch (e) { console.warn('engine meta both sides', e); } }
  try {
    const s = A.state, sides = SIDES.filter(x => s.feet[x]); ensureProductDefault();
    if (W.cust?.isNew) { A.saveCurrentCustomer(W.cust.name, W.cust.phone || '', ''); W.cust.id = s.customerId; W.cust.isNew = false; }
    else if (W.cust?.id) s.customerId = W.cust.id;
    const at = new Date().toISOString(), by = A.staffName?.() || 'Staff';
    const contact = Object.fromEntries(sides.filter(sd => W.res[sd]).map(sd => [sd, { score: W.res[sd].score, verdict: W.res[sd].verdict, plain: plainWarnings(W.res[sd]).map(x => x.text), at }]));
    if (W.cat === 'sandal') sandalDefaults(); const ps = priceAndSku();
    s.wfExtra = { intake: { ...intake(), staff: { ...(intake().staff || {}) } }, engineMeta: { ...W.engineMeta }, via: 'wizard', category: W.cat || 'insole', sku: ps.sku, price: ps.total, ...(W.cat === 'sandal' ? { sandal: { ...W.sandal } } : {}), rxSuggested: W.sug, rxSavedAt: at, rxBy: by, label: { showName: !!W.showName, name: cleanName(W.cust?.name), place: W.cat === 'sandal' ? (W.sandal.textPlace || 'footbed') : 'underside-heel' }, contact, ...fitForOrder(at), ...(approve ? { validation: { status: 'approved', at, by, notes: 'Approved in the simple flow (auto prescription)' } } : {}) };
    const id = A.newOrderId(), stls = sides.map(sd => A.buildStl(sd, id));
    A.recordOrder(id, 'staff', null, stls);
    // v15.8: keep the intake on the customer too (settings.intake; additive)
    try { const list = A.crmAll(), cc = list.find(x => x.id === s.customerId); if (cc) { const it = intake(); cc.settings = { ...(cc.settings || {}), intake: { shoe_type: it.shoe_type, weight_kg: it.weight_kg ?? null, shoe_size: it.shoe_size ?? null, size_system: it.shoe_size ? (it.size_system || 'eu') : null, at: at } }; A.crmSave(list); if (A.cloudOn?.() && cc.cloud !== false) A.cloudJob?.('intake', () => A.saveCustomerCloud(cc)) ; } } catch (e) { console.warn('intake save', e); }
    const f = P.find(s.customerId, id);
    if (f?.o) P.moveStage(f.c, f.o, approve ? 'manufacture' : 'validation', approve ? 'approved in simple flow' : 'sent for senior check');
    W.done = { id, approve, stls: stls.map(x => x.name) }; W.stls = stls; render(); window.scrollTo(0, 0);
  } catch (e) { console.warn(e); A.toast('Could not create the order: ' + e.message, 5000); }
  finally { W.busy = false; }
}
function fitForOrder(at) {
  const ks = SIDES.filter(sd => W.fit[sd]?.m); if (!ks.length) return {};
  return { fit: Object.fromEntries(ks.map(sd => { const m = W.fit[sd].m; return [sd, { fitMatch: m.fitMatch, contact: m.contact, support: m.support, bands: m.bands, planned: m.planned, pressing: m.pressing, zones: m.callouts.map(c => ({ key: c.key, name: c.name, mm: c.mm, okPct: c.okPct, redPct: c.redPct })), recs: m.recs, source: W.fit[sd].kind, at, method: 'foot-to-insole distance (engine aligned pair) minus top cover; bands 0.5/1.0/1.5 mm' }]; })),
    fitMap: Object.fromEntries(ks.filter(sd => W.fit[sd].grid).map(sd => [sd, W.fit[sd].grid])) };
}
function doneHtml() {
  const d = W.done;
  return '<div class="wz-done"><div class="wz-big">' + (d.approve ? '🖨' : '🩺') + '</div><h2>' + (d.approve ? 'Sent to print!' : 'Saved for senior check') + '</h2><p class="wz-sub">Order <b>' + esc(d.id) + '</b> · ' + esc(W.cust?.name) + '</p>' +
    '<p class="wz-status">Status: <b>' + (d.approve ? 'Manufacture' : 'Validation') + '</b></p>' +
    '<button class="btn primary big wz-wide" id="wzAgain">＋ Next customer</button><button class="btn ghost big wz-wide" id="wzFiles">⬇ Print files (' + d.stls.length + ')</button><button class="btn ghost big wz-wide" id="wzOrders">📋 Go to orders</button></div>';
}
function bindDone() {
  $('#wzAgain').onclick = () => { reset(); freshState(); render(); };
  $('#wzFiles').onclick = () => (W.stls || []).forEach((s, i) => setTimeout(() => A.download(s.name, s.data, 'model/stl'), i * 400));
  $('#wzOrders').onclick = () => { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=board]')?.click(), 50); };
}
