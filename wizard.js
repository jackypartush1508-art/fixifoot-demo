// Fixifoot v15.2 – simple 4-step staff wizard (default staff screen): Customer → Scan → Check → Print.
// Smart defaults: auto-prescription from the scan, FIXIFOOT logo + L/R + order no. on the underside, plain-language checks.
// Everything else (full Rx form, edits, sections, numbers) lives behind the Advanced switch and in Orders → Validation.
import { contactCheck, drawContactMap, plainVerdict, plainWarnings } from './contact.js';
import { suggestRx, rxSummary } from './rx.js';
import { cleanName, SHOE_TYPES, SUPPORT_LEVELS, supportFromWeight, supportLabel, STAFF_PARAMS, clampStaff, engineMeta, SIZE_SYSTEMS } from './engine.js';
import { panelHtml, mountFit3D, engineFor } from './fit3d.js'; // v15.7 3D fit view

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let A = null, P = null; // app internals, production module
const W = { step: 1, cat: null, q: '', newMode: false, cust: null, res: {}, sug: {}, showName: false, done: null, busy: false, sandal: {}, intake: null, engineMeta: {} };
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
export function reset() { Object.assign(W, { step: 1, cat: null, q: '', newMode: false, cust: null, res: {}, sug: {}, showName: false, done: null, sandal: {}, intake: null, engineMeta: {} }); }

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
    '<div class="adv-only wz-advbox wz-staff"><b>Advanced: support & build</b>' +
    '<label class="field">Support level<select id="wzSupp" class="wz-in"><option value="">Auto from weight</option>' + SUPPORT_LEVELS.map(([k, t]) => '<option value="' + k + '" ' + (it.support_level === k ? 'selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
    STAFF_PARAMS.map(([k, t, lo, hi, st, u]) => { const v = it.staff?.[k]; return '<div class="wz-slider"><div class="row-between"><span>' + t + '</span><b id="wzSv_' + k + '">' + (v == null ? 'Auto' : v + ' ' + u) + '</b></div><input type="range" data-staff="' + k + '" min="' + lo + '" max="' + hi + '" step="' + st + '" value="' + (v == null ? (lo + hi) / 2 : v) + '"><small class="muted">' + lo + ' to ' + hi + ' ' + u + (v == null ? ' · auto' : ' · set by staff') + '</small></div>'; }).join('') +
    '<button class="btn ghost" id="wzStaffReset">↺ Reset to auto</button></div></div>';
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
function bindNav() {
  $$('[data-wn]').forEach(b => b.onclick = () => { const k = b.dataset.wn;
    if (k === 'orders') { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=board]')?.click(), 50); }
    else if (k === 'crm') A.show('s-crm');
    else if (k === 'more') { A.sheet('<h3>More</h3><div class="wz-more">' + [['printers', '🖨 Printers'], ['reports', '📊 Dashboard'], ['capture', '📷 Phone photo scan'], ['integrations', '🔌 POS / inventory']].map(([t, n]) => '<button class="btn ghost big" data-mt="' + t + '">' + n + '</button>').join('') + '<button class="btn ghost big" data-mt="staff">🛠 Full staff dashboard</button></div>');
      $$('[data-mt]').forEach(x => x.onclick = () => { $('#sheet').classList.add('hidden'); if (x.dataset.mt === 'staff') return A.show('s-staff'); A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=' + x.dataset.mt + ']')?.click(), 50); }); }
  });
  $('#wzAdv').onchange = e => { setAdvanced(e.target.checked); render(); };
}
function head() { return '<div class="wz-steps">' + STEPS.map(([n, i], k) => '<div class="wz-st ' + (k + 1 === W.step ? 'on' : k + 1 < W.step ? 'ok' : '') + '"><span>' + (k + 1 < W.step ? '✓' : k + 1) + '</span><b>' + n + '</b></div>').join('<i></i>') + '</div>'; }
function render() {
  const root = $('#wizRoot'); if (!root) return;
  const body = W.done ? doneHtml() : [null, step0, step1, step2, step3, step4][W.step]();
  root.innerHTML = nav() + (W.done ? '' : head()) + '<div class="wz-body">' + body + '</div>';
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
function step3() {
  const s = A.state, sides = SIDES.filter(x => s.feet[x]);
  if (!Object.keys(W.res).length) analyse();
  ensureProductDefault(); const prods = A.R.PRODUCTS.filter(p => catOfP(p) === W.cat).slice(0, 6);
  const name = cleanName(W.cust?.name);
  return '<h2 class="wz-h">Check the fit</h2><p class="wz-sub">Prescription filled in from the scan – just check the result.</p>' +
    '<div class="wz-res">' + sides.map(sd => { const r = W.res[sd]; if (!r) return '<div class="card wz-fcard"><b>' + sideName(sd) + '</b><p class="muted">No fit check for this product.</p></div>';
      const v = plainVerdict(r.score), w = plainWarnings(r);
      return '<div class="card wz-fcard"><div class="wz-fhead"><b>' + sideName(sd) + ' foot</b></div><div class="wz-score wz-' + v.cls + '"><span>' + Math.round(r.score) + '%</span><small>contact</small></div><div class="wz-verdict wz-' + v.cls + '">' + v.text + '</div>' +
        (w.length ? w.map(x => '<p class="wz-warn wz-' + x.level + '">⚠ ' + esc(x.text) + '</p>').join('') : '<p class="wz-okline">✓ Heel and arch touching</p>') +
        '<canvas class="wz-map" id="wzMap' + sd + '" width="150" height="270"></canvas>' +
        '<div class="adv-only wz-advbox"><small>' + rxSummary(s.rx?.[sd] || {}).map(x => esc(x[0]) + ': ' + esc(x[1])).join('<br>') + '<br>Heel ' + r.regions.heel.contact + '% · arch ' + r.regions.arch.contact + '% · ball ' + r.regions.met.contact + '% within 1 mm</small></div></div>'; }).join('') + '</div>' +
    '<div id="wzF3dHost"></div>' +
    '<div class="card wz-card"><b>Product</b><div class="wz-chips">' + prods.map(p => '<button class="wz-chip ' + (s.product?.id === p.id ? 'on' : '') + '" data-pid="' + p.id + '">' + esc(p.name.replace(/^Fixifoot /, '')) + '</button>').join('') + '</div>' +
      (W.cat === 'sandal' ? sandalOptions() : '') +
      '<div class="wz-text"><div>🔤 ' + (W.cat === 'sandal' ? 'Printed on the ' + (W.sandal.textPlace === 'side' ? 'side of the sole' : 'footbed (heel)') : 'Printed under the heel') + ': <b>FIXIFOOT</b> · L/R · order no.</div><label class="switch"><input type="checkbox" id="wzNameOn" ' + (W.showName ? 'checked' : '') + '> Add name: <b>' + esc(name || '–') + '</b></label></div></div>' +
    '<p class="adv-only wz-hint">Need changes? Approve opens the order in Orders → Validation with the full prescription, edits and cross-sections (Advanced). Or use “Save for senior check”.</p>' +
    bottom(true, true, 'Looks good →') + '<button class="btn ghost wz-link" id="wzSenior">Not sure? Save for senior check</button>';
}
function bind3() {
  const f3 = $('#wzF3dHost'); if (f3) { f3.innerHTML = panelHtml(SIDES.filter(x => A.state.feet[x]), 'wzF3d'); mountFit3D($('#wzF3d'), { A, sides: SIDES, contact: W.res, onEngine: (sd, r) => { const m = engineMeta(r); if (m) W.engineMeta[sd] = m; }, customer: { id: W.cust?.id || null, name: W.cust?.name || null }, order: { id: 'WIZARD', wf: { intake: { ...intake() }, category: W.cat || 'insole', rx: A.state.rx || W.sug, rxAuto: true, sandal: W.sandal, label: { showName: !!W.showName, name: W.cust?.name } } } }); }
  for (const sd of SIDES) { const cv = $('#wzMap' + sd); if (cv && W.res[sd]) try { drawContactMap(cv, W.res[sd]); } catch (e) { console.warn(e); } }
  $$('[data-pid]').forEach(b => b.onclick = () => { const p = A.R.PRODUCTS.find(x => x.id === b.dataset.pid); A.state.product = p; A.state.color = p.colors?.[0]; A.state.design = null; W.res = {}; render(); });
  $('#wzNameOn').onchange = e => { W.showName = e.target.checked; };
  $$('[data-so]').forEach(b => b.onclick = () => { const [k, v] = b.dataset.so.split('|'); W.sandal[k] = v; if (k === 'soleColor') A.state.color = v; if (k === 'strapColor') A.state.strapColor = v; render(); });
  $('#wzSize') && ($('#wzSize').onchange = e => { W.sandal.size = e.target.value; });
  $('#wzBack').onclick = () => go(3);
  $('#wzNext').onclick = () => go(5);
  $('#wzSenior').onclick = () => create(false);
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
  const s = A.state, sides = SIDES.filter(x => s.feet[x]), worst = Math.min(...sides.map(sd => W.res[sd]?.score ?? 100)), v = plainVerdict(worst);
  return '<h2 class="wz-h">Approve and print</h2>' +
    '<div class="card wz-card wz-sum"><div><small>Customer</small><b>' + esc(W.cust?.name) + '</b></div><div><small>Product</small><b>' + esc(s.product?.name) + '</b></div><div><small>Type</small><b>' + (W.cat === 'sandal' ? 'Sandals & flip-flops' : 'Insoles') + '</b></div><div><small>Feet</small><b>' + sides.map(sideName).join(' + ') + '</b></div>' + (() => { const q = priceAndSku(); return '<div><small>Price</small><b>' + (q.total != null ? '₱' + q.total.toLocaleString('en-PH') : '–') + '</b></div><div><small>SKU</small><b class="wz-sku">' + esc(q.sku) + '</b></div>'; })() + (W.cat === 'sandal' ? '<div><small>Size · thickness</small><b>EU ' + esc(W.sandal.size) + ' · ' + esc(W.sandal.soleThickness) + '</b></div>' : '') + '<div><small>Fit</small><b class="wz-' + v.cls + '-t">' + v.text + '</b></div><div><small>' + (W.cat === 'sandal' ? 'Text on ' + (W.sandal.textPlace === 'side' ? 'side' : 'footbed') : 'Text under heel') + '</small><b>FIXIFOOT' + (W.showName ? ' · ' + esc(cleanName(W.cust?.name)) : '') + ' · L/R · order no.</b></div></div>' +
    (v.cls === 'bad' ? '<p class="wz-warn wz-bad">⚠ Poor fit. Check the scan first, or save it for a senior check.</p>' : '') +
    bottom(true, true, '✓ Approve & send to print') + '<button class="btn ghost wz-link" id="wzSenior">Save for senior check instead</button>';
}
function bind4() { $('#wzBack').onclick = () => go(4); $('#wzNext').onclick = () => create(true); $('#wzSenior').onclick = () => create(false); }

async function create(approve) {
  if (W.busy) return; W.busy = true;
  // v15.9: engine metadata for BOTH feet, even if staff opened only one side's 3D view (uses the cached engine result or fetches it)
  if (W.cat !== 'sandal') { try {
    const sides0 = SIDES.filter(x => A.state.feet[x]), cust0 = { id: W.cust?.id || null, name: W.cust?.name || null };
    const ord0 = { id: 'WIZARD', wf: { intake: { ...intake() }, category: W.cat || 'insole', rx: A.state.rx || W.sug, rxAuto: true, sandal: W.sandal, label: { showName: !!W.showName, name: W.cust?.name } } };
    const got = await Promise.race([Promise.all(sides0.map(sd => engineFor(A, sd, cust0, ord0, {}).catch(() => null))), new Promise(res => setTimeout(() => res(null), 95000))]);
    if (got) got.forEach((src, i) => { const m = src?.res ? engineMeta(src.res) : null; if (m) W.engineMeta[sides0[i]] = m; });
  } catch (e) { console.warn('engine meta both sides', e); } }
  try {
    const s = A.state, sides = SIDES.filter(x => s.feet[x]); ensureProductDefault();
    if (W.cust?.isNew) { A.saveCurrentCustomer(W.cust.name, W.cust.phone || '', ''); W.cust.id = s.customerId; W.cust.isNew = false; }
    else if (W.cust?.id) s.customerId = W.cust.id;
    const at = new Date().toISOString(), by = A.staffName?.() || 'Staff';
    const contact = Object.fromEntries(sides.filter(sd => W.res[sd]).map(sd => [sd, { score: W.res[sd].score, verdict: W.res[sd].verdict, plain: plainWarnings(W.res[sd]).map(x => x.text), at }]));
    if (W.cat === 'sandal') sandalDefaults(); const ps = priceAndSku();
    s.wfExtra = { intake: { ...intake(), staff: { ...(intake().staff || {}) } }, engineMeta: { ...W.engineMeta }, via: 'wizard', category: W.cat || 'insole', sku: ps.sku, price: ps.total, ...(W.cat === 'sandal' ? { sandal: { ...W.sandal } } : {}), rxSuggested: W.sug, rxSavedAt: at, rxBy: by, label: { showName: !!W.showName, name: cleanName(W.cust?.name), place: W.cat === 'sandal' ? (W.sandal.textPlace || 'footbed') : 'underside-heel' }, contact, ...(approve ? { validation: { status: 'approved', at, by, notes: 'Approved in the simple flow (auto prescription)' } } : {}) };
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
