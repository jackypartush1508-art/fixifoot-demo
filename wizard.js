import { currentDisplayFit, gapText, fitVerdict, currentEngineFit } from './engine-fit.js';
import { fitMinimum } from './production-gate.js';
// Fixifoot v15.2 – simple 4-step staff wizard (default staff screen): Customer → Scan → Check → Print.
// Smart defaults: auto-prescription from the scan, FIXIFOOT logo + L/R + order no. on the underside, plain-language checks.
// Everything else (full Rx form, edits, sections, numbers) lives behind the Advanced switch and in Orders → Validation.
import { contactCheck, drawContactMap, plainVerdict, plainWarnings } from './contact.js';
import { suggestRx, rxSummary } from './rx.js';
import { cleanName, SHOE_TYPES, SUPPORT_LEVELS, supportFromWeight, supportLabel, STAFF_PARAMS, clampStaff, engineMeta, SIZE_SYSTEMS, openEngineKeyModal, onEngineKeySaved } from './engine.js';
import { snapExploded, drawSection, mountFit3D, engineFor, viewerHtml, clearFit3DCache, engineFailures, legendHtml, fitSummary, sourceLabel, reducedMotion, setExplode, setView, setLayer, layersOf, isExploded, setSkeleton, isSkeletonOn } from './fit3d.js'; // v19 dark x-ray fit studio
import { BANDS, verdictOf, ZONES, loadSim } from './gapfit.js';
import { openReport, refreshReport } from './report.js'; // v16.0 customer fit report (screen + Save as PDF)

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let A = null, P = null; // app internals, production module
const W = { step: 1, cat: null, q: '', newMode: false, cust: null, res: {}, sug: {}, showName: false, done: null, busy: false, sandal: {}, intake: null, engineMeta: {}, fit: {}, tab: 'fit', advSec: 'map' };
export const isAdvanced = () => localStorage.getItem('fxAdvanced') === '1';
export function setAdvanced(on) { localStorage.setItem('fxAdvanced', on ? '1' : '0'); document.body.classList.toggle('fx-adv', !!on); }
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const showSides = arr => SHOW.filter(x => arr.includes(x)); // v17.1 display order: Left on the left, Right on the right
const SIDES = ['R', 'L'], SHOW = ['L', 'R'], sideName = s => (s === 'L' ? 'Left' : 'Right');
const STEPS = [['Type', ''], ['Customer', ''], ['Scan', ''], ['Check', '✔'], ['Print', '']];
const catOfP = p => (p && p.kind !== 'insole' ? 'sandal' : 'insole'), DEFAULT_P = { insole: 'everyday', sandal: 'flipflop_scan' };

export function initWizard(app, prod) {
  A = app; P = prod; setAdvanced(isAdvanced());
  window.FixiWizard = { enter, reset, state: W,
    fitRequest: () => ({ customer: studioCust(), order: studioOrder() }),
    syncFitGate,
    saveSenior: () => create(false),
    rescanFit: sides => {
      for (const sd of sides) {
        delete A.state.feet[sd];
        for (const o of [A.state.uploaded, A.state.rawScans]) if (o) delete o[sd];
        delete W.fit[sd]; delete W.res[sd]; delete W.sug[sd];
      }
      clearFit3DCache();
      A.state.pendingRescan = [];
      window.__fixiV21Analysis = null; window.__fixiV21Print = null;
      window.__fixiV21Seq = (window.__fixiV21Seq || 0) + 1;
      A.recompute(); go(3);
    }
  };
}
export function reset() { Object.assign(W, { recheck: null, step: 1, cat: null, q: '', newMode: false, cust: null, res: {}, sug: {}, showName: false, done: null, sandal: {}, intake: null, engineMeta: {}, fit: {}, tab: 'fit', advSec: 'map' }); }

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
// v16.0 intake (ref4, in English): Name · Weight (kg) · Shoe type · Size → Continue
function intakeForm() {
  const it = intake(), sand = W.cat === 'sandal';
  return '<div class="wz-intake-wrap"><div class="wz-intake-hero"><i class="wz-grid-floor" aria-hidden="true"></i><img src="assets/decor/hero-iso.png" alt=""></div><div class="card wz-card wz-intake-c" data-ff-form><h3 class="wz-ih">Customer details</h3><p class="wz-isub">Enter the details to start a precise 3D fit</p>' +
    '<label class="field">Name<input id="wzName" class="wz-in" placeholder="Full name" autocomplete="off" maxlength="60" value="' + esc(W.draftName || '') + '"></label>' +
    '<label class="field">Weight (kg)<input id="wzWeight" class="wz-in" type="number" inputmode="decimal" min="10" max="250" step="0.5" placeholder="e.g. 70" value="' + (it.weight_kg ?? '') + '"></label>' +
    (sand ? '' : '<div class="field"><span>Shoe type</span><div class="wz-shoes wz-shoes4 chips">' + SHOE_TYPES.map(([k, t]) => '<button class="wz-shoe ' + (it.shoe_type === k ? 'on' : '') + '" data-shoe="' + k + '"><b>' + t + '</b></button>').join('') + '</div></div>') +
    '<div class="wz-size"><label class="field">Size<input id="wzShoeSize" class="wz-in" type="number" inputmode="decimal" min="1" max="60" step="0.5" placeholder="e.g. 41" value="' + (it.shoe_size ?? '') + '"></label><label class="field">System<select id="wzSizeSys" class="wz-in">' + SIZE_SYSTEMS.map(([k, t]) => '<option value="' + k + '" ' + ((it.size_system || 'eu') === k ? 'selected' : '') + '>' + t + '</option>').join('') + '</select></label></div>' +
    '<div class="wz-bottom wz-intake-go bottom-actions"><button class="btn ghost" id="wzBackI">← Back</button><button class="btn primary big wz-next" id="wzNext">Continue ›</button></div></div></div>';
}
function staffHtml() {
  const it = intake();
  return '<label class="field">Support level<select id="wzSupp" class="wz-in"><option value="">Auto from weight</option>' + SUPPORT_LEVELS.map(([k, t]) => '<option value="' + k + '" ' + (it.support_level === k ? 'selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
    STAFF_PARAMS.map(([k, t, lo, hi, st, u]) => { const v = it.staff?.[k]; return '<div class="wz-slider"><div class="row-between"><span>' + t + '</span><b id="wzSv_' + k + '">' + (v == null ? 'Auto' : v + ' ' + u) + '</b></div><input type="range" data-staff="' + k + '" min="' + lo + '" max="' + hi + '" step="' + st + '" value="' + (v == null ? (lo + hi) / 2 : v) + '"><small class="muted">' + lo + ' to ' + hi + ' ' + u + (v == null ? ' · auto' : ' · set by staff') + '</small></div>'; }).join('') +
    '<button class="btn ghost" id="wzStaffReset">↺ Reset to auto</button>';
}

// v17.0 M6: range checks for weight and shoe size before leaving Customer details / the scan step
const SIZE_BOUNDS = { eu: [15, 54, 'EU'], us_men: [1, 20, 'US men'], us_women: [1, 22, 'US women'], uk: [1, 19, 'UK'], mondo: [150, 340, 'Mondopoint'], mondopoint: [150, 340, 'Mondopoint'] };
function setFieldErr(inp, msg) {
  const lab = inp.closest('label') || inp.parentElement; let e = lab.querySelector('.wz-ferr');
  if (!msg) { e?.remove(); inp.removeAttribute('aria-invalid'); inp.classList.remove('wz-bad'); return; }
  if (!e) { e = document.createElement('span'); e.className = 'wz-ferr'; e.setAttribute('role', 'alert'); lab.appendChild(e); }
  e.textContent = msg; inp.setAttribute('aria-invalid', 'true'); inp.classList.add('wz-bad');
}
function validateIntakeRanges() {
  let bad = null;
  const w = $('#wzWeight');
  if (w) { const raw = w.value.trim(); let msg = '';
    if (raw !== '' || w.validity?.badInput) { const v = +raw;
      if (w.validity?.badInput || !isFinite(v)) msg = 'Enter the weight in kg, for example 70.';
      else if (v <= 0) msg = 'Weight must be more than 0 kg.';
      else if (v < 10) msg = 'Weight looks too low. Enter 10 to 250 kg.';
      else if (v > 250) msg = 'Weight looks too high. Enter 10 to 250 kg.'; }
    setFieldErr(w, msg); if (msg && !bad) bad = w; }
  const s = $('#wzShoeSize');
  if (s) { const raw = s.value.trim(); let msg = '';
    const sys = $('#wzSizeSys')?.value || intake().size_system || 'eu'; const [lo, hi, nm] = SIZE_BOUNDS[sys] || SIZE_BOUNDS.eu;
    if (raw !== '' || s.validity?.badInput) { const v = +raw;
      if (s.validity?.badInput || !isFinite(v)) msg = 'Enter the shoe size as a number, for example 41.';
      else if (v <= 0) msg = 'Shoe size must be more than 0.';
      else if (v < lo || v > hi) msg = nm + ' shoe size must be between ' + lo + ' and ' + hi + '.'; }
    setFieldErr(s, msg); if (msg && !bad) bad = s; }
  if (bad) { bad.focus(); return false; }
  return true;
}
function bindIntake() {
  $$('[data-shoe]').forEach(b => b.onclick = () => { intake().shoe_type = b.dataset.shoe; W.engineMeta = {}; render(); });
  const w = $('#wzWeight'); if (w) w.oninput = () => { setFieldErr(w, ''); const v = w.value.trim(); intake().weight_kg = v === '' ? null : Math.max(0, +v) || null; const lvl = levelNow(), el = $('#wzLevel'); if (el) { el.textContent = supportLabel(lvl); el.className = 'lvl-' + lvl; const sm = el.nextElementSibling; if (sm && sm.tagName === 'SMALL' && !intake().support_level) sm.textContent = intake().weight_kg ? '(from weight)' : '(no weight yet)'; } W.engineMeta = {}; };
  const ss = $('#wzShoeSize'); if (ss) ss.oninput = () => { setFieldErr(ss, ''); const v = ss.value.trim(); intake().shoe_size = v === '' ? null : (+v > 0 ? +v : null); W.engineMeta = {}; };
  const sy = $('#wzSizeSys'); if (sy) sy.onchange = () => { intake().size_system = sy.value || 'eu'; W.engineMeta = {}; };
  const sp = $('#wzSupp'); if (sp) sp.onchange = () => { intake().support_level = sp.value || null; W.engineMeta = {}; render(); };
  $$('[data-staff]').forEach(sl => sl.oninput = () => { const k = sl.dataset.staff; intake().staff = { ...(intake().staff || {}), [k]: clampStaff(k, sl.value) }; const b = $('#wzSv_' + k); if (b) b.textContent = intake().staff[k] + ' mm'; W.engineMeta = {}; });
  $$('[data-staff]').forEach(sl => sl.onchange = () => render());
  $('#wzStaffReset') && ($('#wzStaffReset').onclick = () => { intake().staff = {}; intake().support_level = null; W.engineMeta = {}; render(); });
}

export function enter() { if (W.done) reset(); render(); }

function nav() {
  return '<div class="wz-nav"><button class="wz-tab on" data-wn="wiz">+ New fitting</button><button class="wz-tab" data-wn="orders">Orders</button><button class="wz-tab" data-wn="crm">Customers</button><button class="wz-tab" data-wn="more">⋯ More</button>' +
    '<label class="wz-adv"><input type="checkbox" id="wzAdv" ' + (isAdvanced() ? 'checked' : '') + '> Advanced</label></div>';
}
function moreSheet() {
  A.sheet('<h3>Menu</h3><div class="wz-more">' + [['wiz', '+ New fitting'], ['board', 'Orders'], ['crm', 'Customers'], ['adv', (isAdvanced() ? '☑' : '☐') + ' Advanced details']].map(([t, n]) => '<button class="btn ghost big" data-mn="' + t + '">' + n + '</button>').join('') + [['printers', 'Printers'], ['reports', 'Dashboard'], ['capture', 'Phone photo scan'], ['integrations', 'POS / inventory']].map(([t, n]) => '<button class="btn ghost big" data-mt="' + t + '">' + n + '</button>').join('') + '<button class="btn ghost big" data-mt="engkey">🔑 Engine API Key</button>' + '<button class="btn ghost big" data-mt="cust">Customer view</button><button class="btn ghost big" data-mt="staff">Full staff dashboard</button></div>');
  $$('[data-mn]').forEach(x => x.onclick = () => { $('#sheet').classList.add('hidden'); const t = x.dataset.mn; if (t === 'wiz') { reset(); freshState(); render(); } else if (t === 'board') { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=board]')?.click(), 50); } else if (t === 'crm') A.show('s-crm'); else if (t === 'adv') { setAdvanced(!isAdvanced()); render(); } });
  $$('[data-mt]').forEach(x => x.onclick = () => { $('#sheet').classList.add('hidden'); if (x.dataset.mt === 'engkey') return openEngineKeyModal(); if (x.dataset.mt === 'cust') return $('#mbCust')?.click(); if (x.dataset.mt === 'staff') return A.show('s-staff'); A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=' + x.dataset.mt + ']')?.click(), 50); });
}
function bindNav() {
  $$('[data-wn]').forEach(b => b.onclick = () => { const k = b.dataset.wn;
    if (k === 'orders') { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=board]')?.click(), 50); }
    else if (k === 'crm') A.show('s-crm');
    else if (k === 'more') moreSheet();
  });
  $('#wzAdv').onchange = e => { setAdvanced(e.target.checked); render(); };
  $('#wzGear') && ($('#wzGear').onclick = moreSheet);
  { const br = $('.st-brand'); let n = 0, t = 0; if (br) br.onclick = () => { if (A.state.staff) return; const now = Date.now(); n = now - t < 900 ? n + 1 : 1; t = now; if (n >= 3) { n = 0; A.askPin?.(); } }; } // hidden staff step-in for the customer view: triple-tap the brand
  $$('[data-pill]').forEach(b => b.onclick = () => { const k = +b.dataset.pill, have = SIDES.some(x => A.state.feet[x]);
    if (k === 0) go(W.step <= 3 ? W.step : 3); else if (!have) A.toast('Add the foot scan first'); else if (k === 1 || k === 2 || k === 4) go(4); else if (k === 3) { if (W.step === 4) panelSheet('adjust'); else { W.openAdjust = true; go(4); } } else if (k === 5) go(5); });
}
/* v19 studio top bar: 6-step clinical stepper (1 Scan · 2 Align · 3 Analyze · 4 Adjust · 5 Validate · 6 Export STL) */
const PILLS = ['Scan', 'Align', 'Analyze', 'Adjust', 'Validate', 'Export STL'];
function pillNow() { return W.step <= 3 ? 0 : W.step === 4 ? 2 : 5; }
function head() {
  const act = W.done ? 6 : pillNow(), sub = ['Customer details', '3D Scan', 'Fit Analysis', 'Insole Production'], subAt = W.step <= 2 ? 0 : 1;
  const pills = PILLS.map((n, k) => { const done = k < act, on = k === act, busy = k === 2 && W.step === 4 && !Object.keys(W.fit).length;
    return '<button class="st-pill ' + (on ? 'on' : done ? 'ok' : '') + (busy ? ' busy' : '') + '" data-pill="' + k + '"><span>' + (done ? '✓' : k + 1) + '</span><b>' + n + '</b></button>'; }).join('<i class="st-link"></i>');
  const nm = W.cust?.name || '', id = W.cust?.id ? String(W.cust.id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() : '';
  return '<div class="st-top topbar"><div class="st-brand"><b>FIXIFOOT</b><small>SMART FIT 3D VIEWER</small></div>' + (W.step <= 3 && !W.done ? '<div class="st-sub scan-steps">' + sub.map((n, k) => '<span class="' + (k === subAt ? 'on' : k < subAt ? 'ok' : '') + '"><em>' + (k < subAt ? '✓' : k + 1) + '</em>' + n + '</span>').join('<i>›</i>') + '</div>' : '<div class="st-steps scan-steps">' + pills + '</div>') +
    '<div class="st-patient" data-ff-customer>' + (nm ? '<span class="st-av crm-av">' + esc(nm.trim()[0] || '?').toUpperCase() + '</span><div class="crm-main"><small>Patient</small><b data-ff-name>' + esc(nm) + '</b>' + (id ? '<small>ID: ' + esc(id) + '</small>' : '') + '</div>' : '<div class="crm-main"><small>Patient</small><b data-ff-name>Not chosen</b></div>') + '<button class="st-gear" id="wzGear" aria-label="Settings">⚙</button></div></div>' +
    '';
}
function render() {
  const root = $('#wizRoot'); if (!root) return;
  const body = W.done ? doneHtml() : [null, step0, step1, step2, step3, step4][W.step]();
  document.body.classList.toggle('fx-dash', W.step === 4 && !W.done);
  document.body.classList.toggle('fx-export', W.step === 5 && !W.done);
  $('#s-wiz')?.classList.toggle('theme-xray-dark', (W.step === 4 || W.step === 5) && !W.done);
  document.body.classList.toggle('fx-intake', W.step === 2 && !!W.newMode && !W.done);
  // v17.0 Astra: screen hook for fixifoot-polish.css (only intake + 3D fit studio)
  { const inWiz = !!$('#s-wiz')?.classList.contains('active'); const v = !inWiz || W.done ? '' : W.step === 4 ? 'fit' : (W.step === 2 && !!W.newMode && /wz-intake-c/.test(body)) ? 'intake' : ''; if (v) document.body.dataset.ffView = v; else delete document.body.dataset.ffView; }
  const key = W.done ? 'done' : String(W.step), anim = key !== W._lastKey && !reducedMotion(); W._lastKey = key;
  root.innerHTML = head() + nav() + '<div class="wz-body ' + (anim ? 'wz-anim' : '') + ' wz-s' + W.step + '">' + body + '</div>';
  bindNav(); (W.done ? bindDone : [null, bind0, bind1, bind2, bind3, bind4][W.step])();
}
const go = n => { W.step = n; render(); window.scrollTo(0, 0); };
const bottom = (back, next, nextLabel, dis) => '<div class="wz-bottom">' + (back ? '<button class="btn ghost big" id="wzBack">← Back</button>' : '<span></span>') + (next ? '<button class="btn primary big wz-next" id="wzNext" ' + (dis ? 'disabled' : '') + '>' + nextLabel + '</button>' : '') + '</div>';

/* ---------- 0. product type ---------- */
function step0() {
  const img = id => A.R.PRODUCTS.find(p => p.id === id)?.image || '';
  return '<h2 class="wz-h">What are we making?</h2><div class="wz-cats">' +
    [['insole', 'Insoles', 'Custom 3D-printed insoles for shoes', 'everyday']] /* v19.15: insoles only (Everyday / Sport / Work) until 95%+ insole stability; sandals hidden */.map(([k, n, d, pid]) => '<button class="wz-cat ' + (W.cat === k ? 'on' : '') + '" data-cat="' + k + '"><img src="' + esc(img(pid)) + '" alt=""><b>' + n + '</b><small>' + d + '</small></button>').join('') + '</div>';
}
function bind0() { $$('[data-cat]').forEach(b => b.onclick = () => { if (W.cat !== b.dataset.cat) { W.cat = b.dataset.cat; W.res = {}; W.sandal = {}; } setDefaultProduct(true); go(2); }); }
function setDefaultProduct(force) { const s = A.state; if (force || !s.product || catOfP(s.product) !== W.cat) { const p = A.R.PRODUCTS.find(x => x.id === DEFAULT_P[W.cat || 'insole']) || A.R.PRODUCTS.find(x => catOfP(x) === W.cat); s.product = p; s.color = p.colors?.[0]; s.strapColor = p.strapColors?.[0] || null; s.design = null; } }
/* ---------- 1. customer ---------- */
function step1() {
  const all = A.crmAll(), q = W.q.trim().toLowerCase();
  const list = (q ? all.filter(c => (c.name || '').toLowerCase().includes(q) || (c.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '§')) : all.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))).slice(0, 8);
  return (W.newMode ? '' : '<h2 class="wz-h">Who is the customer?</h2>') +
    (W.newMode ? intakeForm() +
      '<button class="btn ghost wz-link" id="wzOld">Find an existing customer instead</button>'
    : '<button class="btn ghost wz-link" id="wzType">← ' + (W.cat === 'sandal' ? 'Sandals & flip-flops' : 'Insoles') + ' · change</button><button class="btn primary big wz-wide" id="wzNew">＋ New customer</button><input id="wzQ" class="wz-in wz-search" placeholder="Search name or mobile" value="' + esc(W.q) + '">' +
      '<button class="wz-row wz-ben" id="wzBen"><b>Benjamin</b><small>EZSTEP scan ready · tap to continue</small><span>›</span></button>' +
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
    bindIntake(); $('#wzBackI') && ($('#wzBackI').onclick = () => { W.newMode = false; render(); }); const nm = $('#wzName'); nm.oninput = () => W.draftName = nm.value; if (!W.draftName) nm.focus(); $('#wzOld').onclick = () => { W.newMode = false; render(); };
    $('#wzNext').onclick = () => { const n = $('#wzName').value.trim(); if (!n) { A.toast('Type the customer name'); $('#wzName').focus(); return; }
      if (!validateIntakeRanges()) return; // v17.0 M6
      const keep = { ...intake() }; freshState(); W.cust = { name: n, phone: '', isNew: true }; W.intake = keep; W.draftName = W.draftPhone = ''; W.showName = false; go(3); };
    return;
  }
  $('#wzNew').onclick = () => { W.newMode = true; W.intake = null; W.draftName = W.draftPhone = ''; render(); };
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
    '<div class="wz-feet">' + SHOW.map(footLine).join('') + '</div>' +
    (W.cat !== 'sandal' ? intakeHtml() : '') +
    '<label class="btn primary big wz-wide wz-file">⬆ Upload scan files<input type="file" id="wzFile" accept=".stl,.obj,.ply,.zip,model/stl,*/*" multiple hidden></label>' +
    '<p class="wz-hint">Choose the left and right files together (STL / OBJ / PLY / ZIP). The app finds which foot is which.</p>' +
    '<button class="btn ghost big wz-wide" id="wzBenScan">' + (SIDES.some(s => A.state.feet[s]) ? 'Use saved scan: ' : 'Load ') + 'Benjamin (EZSTEP left + right)</button>' +
    '<button class="btn ghost big wz-wide" id="wzPhoto">Take photos with this phone</button>' +
    bottom(true, true, 'Next →', !have.length);
}
function bind2() {
  bindIntake();
  $('#wzBack').onclick = () => go(2);
  $('#wzBenScan').onclick = async () => { try { A.state.feet = {}; A.state.uploaded = {}; await loadBenjaminScans(); if (!W.cust) W.cust = { name: 'Benjamin', phone: '', isNew: true }; A.toast(`✓ Benjamin's scan loaded (left + right)`); } catch (e) { A.toast(`Could not load Benjamin's scan: ` + e.message, 5000); } render(); };
  $('#wzPhoto').onclick = () => { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=capture]')?.click(), 50); };
  $('#wzFile').onchange = async e => { const files = [...(e.target.files || [])]; if (!files.length) return;
    for (const f of files) { try { const r = await A.ingestScan(f); const side = window.__fixiFit.applyAligned(r.res, r.name || f.name, r.raw); A.toast('✓ ' + sideName(side) + ' foot loaded'); } catch (er) { console.warn(er); A.toast("We couldn't read this 3D scan file. Please check that it's a valid STL file and try again.", 5000); } } /* v17.0 L3 */
    A.recompute(); W.res = {}; W.sug = {}; render(); };
  $('#wzNext').onclick = () => { if (!validateIntakeRanges()) return; go(4); }; // v17.0 M6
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
/* v16.0 Fit & Validate studio – full AI Orthotic Design Studio dashboard (mockup layout). Every number is computed from the scan,
   the engine's aligned foot/insole STL pair, classes_b64 and weight_kg. Pressure/load panels are labelled "Simulated". */
const pct1 = v => (v == null || !isFinite(v) ? '–' : (+v).toFixed(1).replace(/\.0$/, '') + '%');
function studioOrder() { return { id: 'WIZARD', wf: { intake: { ...intake() }, category: W.cat || 'insole', rx: A.state.rx || W.sug, rxAuto: true, sandal: W.sandal, label: { showName: !!W.showName, name: W.cust?.name } } }; }
const studioCust = () => ({ id: W.cust?.id || null, name: W.cust?.name || null });
const curSide = () => { const sides = SHOW.filter(x => A.state.feet[x]); return W.side && sides.includes(W.side) ? W.side : sides[0]; };
const shoeName = t => (SHOE_TYPES.find(x => x[0] === t) || SHOE_TYPES[1])[1];
const weightKg = () => { const v = +intake().weight_kg; return v > 0 ? v : null; };
const simOf = sd => { const f = W.fit[sd]; if (!f?.grid || !weightKg()) return null; const k = sd + '|' + weightKg(); if (f._simK !== k) { f._sim = loadSim(f.grid, weightKg()); f._simK = k; } return f._sim; };
const NAV = [['3d', '3D Fit View', '◈'], ['map', 'Contact Map', '◐'], ['section', 'Cross Section', '⊟'], ['support', 'Support Analysis', '⇡'], ['relief', 'Clinical Relief', '✦'], ['pressure', 'Load Simulation', '◉'], ['adjust', 'Adjust & Refine', '⚙'], ['compare', 'Compare', '⇄'], ['report', 'Report', '▤']];
const NAV_TARGET = { '3d': 'dHero', map: 'dPlantar', section: 'dSec', support: 'dSupport', relief: 'dRelief', pressure: 'dPress' };
function card(id, title, body, extra = '') { return '<div class="glow fs-card dc" id="' + id + '" data-ff-card' + extra + '><h4>' + title + '</h4><div class="dc-body">' + body + '</div></div>'; }
function engRaw(sd, r) { (W.engRaw ||= {})[sd] = { pct: typeof r?.contact?.percent === 'number' ? r.contact.percent : null, meas: r?.measurements || null }; }
const engPct = sd => (sd && W.engRaw?.[sd]?.pct != null ? Math.round(W.engRaw[sd].pct * 10) / 10 : null);
const RELIEF_OPTS = [
  { key: 'metPad', title: 'Metatarsal Dome', copy: 'A soft dome behind the ball of the foot spreads pressure.' },
  { key: 'heelSpur', title: 'Heel Spur Offload', copy: 'A cushioned pocket under the heel takes pressure off the sore spot.' },
  { key: 'woundOffload', title: 'Wound / Diabetic Offloading', copy: 'Soft pockets reduce pressure on sensitive areas. A clinician should check this pair.' },
];
function getRelief() {
  const it = intake();
  if (!it.relief) it.relief = { ...(A.state.design?.relief || A.state.relief || {}) };
  return it.relief;
}
// v19.1: Fixifoot Kids – Metatarsal Dome hard-locked OFF (0 Met Pad)
function kidsMetLocked() { const p = A.state.design ? (A.R.PRODUCTS.find(x => x.id === A.state.design.productId) || A.state.product) : A.state.product; return p?.id === 'kids' || !!p?.model?.noMetDome; }
function enforceKidsMetLock() {
  if (!kidsMetLocked()) return;
  const rel = getRelief();
  if (rel.metPad) rel.metPad = false;
  if (A.state.relief && A.state.relief.metPad) A.state.relief.metPad = false;
  if (A.state.design?.relief && A.state.design.relief.metPad) A.state.design.relief.metPad = false;
}
function reliefHtml() {
  enforceKidsMetLock();
  const rel = getRelief(), kidsLock = kidsMetLocked();
  return '<div class="xr-relief-grid">' + RELIEF_OPTS.map(o => {
    const locked = kidsLock && o.key === 'metPad';
    const val = locked ? false : (rel[o.key] || false), on = !!val, lv = typeof val === 'string' ? val : 'med';
    return '<div class="xr-rel-item ' + (on ? 'on' : '') + (locked ? ' locked' : '') + '" data-rel-card="' + o.key + '">' +
      '<button type="button" class="xr-rel-head" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" data-rel-toggle="' + o.key + '"' + (locked ? ' disabled aria-disabled="true"' : '') + '>' +
        '<div><b>' + o.title + '</b><small>' + (locked ? 'Not used for Kids – the Grow model keeps a smooth forefoot.' : o.copy) + '</small></div>' +
        '<span class="xr-rel-pill">' + (locked ? 'Locked off for Kids' : on ? 'On' : 'Off') + '</span>' +
      '</button>' +
      '<div class="xr-rel-levels" ' + (on ? '' : 'hidden') + '>' +
        [['low', 'Low'], ['med', 'Medium'], ['high', 'High']].map(([k, lbl]) =>
          '<button type="button" class="xr-rel-lvl ' + (lv === k ? 'on' : '') + '" data-rel-lvl="' + o.key + ':' + k + '">' + lbl + '</button>'
        ).join('') +
      '</div></div>';
  }).join('') + '</div><p class="xr-rel-note">Comfort product – not a medical diagnosis. <span id="dReliefStatus"></span></p>';
}
function mobileQuickHtml() {
  return '<div class="xr-quick" aria-label="3D viewer quick controls">' +
    '<button type="button" data-f3act="spin"><i>⟳</i><span>360°</span></button>' +
    '<button type="button" data-f3act="explode" class="' + (isExploded() ? 'on' : '') + '" aria-pressed="' + (isExploded() ? 'true' : 'false') + '"><i>⇕</i><span>Layers</span></button>' +
    '<button type="button" data-f3act="skeleton" class="' + (isSkeletonOn() ? 'on' : '') + '" aria-pressed="' + (isSkeletonOn() ? 'true' : 'false') + '"><i>🦴</i><span>Skeleton</span></button>' +
    '<label class="xr-q-op"><span>Opacity <b data-opv>66%</b></span><input type="range" min="0" max="100" step="5" data-opacity value="66"></label>' +
  '</div>';
}

function step3() {
  const s = A.state, sides = SIDES.filter(x => s.feet[x]);
  if (!Object.keys(W.res).length) analyse();
  ensureProductDefault();
  const it = intake(), kg = weightKg();
  return '<div class="fx-engerr" id="fxEngErr" role="alert" aria-live="assertive" hidden></div><div class="dash" id="wzF3d">' +
    '<nav class="dn glow seg" data-ff-tools>' + NAV.map(([k, t, i], n) => '<button class="seg-btn ' + (n === 0 ? 'on' : '') + '" data-nav="' + k + '"><i>' + i + '</i><span>' + t + '</span></button>').join('') + '<div class="dn-foot"><small>' + esc(W.cust?.name || '') + '</small><small>' + esc(shoeName(it.shoe_type)) + ' · ' + esc(supportLabel(levelNow())) + '</small>' + (kg ? '<small>' + kg + ' kg</small>' : '') + '</div></nav>' +
    '<section class="glow fs-hero dh" id="dHero" data-ff-card><div class="dh-top" data-ff-badges><h4>3D Fit View</h4>' + (sides.length > 1 ? '<div class="fs-sides">' + showSides(sides).map(sd => '<button class="fs-side" data-f3s="' + sd + '"><b>' + sideName(sd) + '</b><small data-sidefit="' + sd + '">…</small></button>').join('') + '</div>' : '') + '<span class="fs-srcchip" data-src>Loading…</span></div>' + viewerHtml().replace(/<\/div>$/, '<div class="dh-badge" id="dhBadge" hidden></div></div>') + '<div id="fitZoneList" class="fit-zone-list" aria-label="Fit by zone"></div>' + mobileQuickHtml() + '<div class="dh-mob"><button class="btn ghost big" data-auto>✦ Auto-optimize</button><button class="btn primary big" data-export>⇩ Export STL</button></div></section>' +
    '<aside class="dr">' +
      '<div class="glow fs-card fs-match" id="fsMatch">' + matchHtml(curSide()) + '</div>' +
      card('dLegend', 'Gap / Contact Map <small>(mm)</small>', '<div class="f3d-legend" data-legend data-keep="1">' + legendHtml() + '</div>') +
      card('dPlantar', 'Plantar Contact Map', '<div class="d-soles">' + showSides(sides).map(sd => '<figure><canvas data-plantar="' + sd + '" width="260" height="600"></canvas><figcaption>' + (sd === 'L' ? 'Left' : 'Right') + '</figcaption></figure>').join('') + '<div class="d-scale"><span>Contact</span><i class="d-grad gap"></i><span>Gap</span></div></div>') +
      card('dPress', 'Pressure Distribution <small>' + (kg ? 'Simulated · ' + kg + ' kg' : 'Simulated') + '</small>', '<div id="dPressBody"></div>') +
    '</aside>' +
    '<div class="db">' +
      card('dLayers', 'Exploded View', layersHtml()) +
      card('dSec', 'Cross Section <small>Dynamic</small>', '<div class="d-secmm"><b data-sec-mm>–</b><small>average gap here</small></div><canvas data-sec-canvas width="560" height="170"></canvas><div class="d-secrow"><span>Section</span><input type="range" min="2" max="98" value="52" data-section aria-label="Section position"><b id="dSecPct">52%</b></div><div class="d-carousel" id="dCarousel"><button class="d-car-btn" data-car="-1" aria-label="Previous section">‹</button><div class="d-car-mid"><canvas id="dCarCv" width="560" height="220"></canvas><div class="d-car-mm"><b id="dCarName">Arch</b><span id="dCarMm">–</span></div><div class="d-car-dots" id="dCarDots"></div></div><button class="d-car-btn" data-car="1" aria-label="Next section">›</button></div>') +
      card('dSurf', 'Contact Surface <small>3D</small>', '<div id="dSurfBody"></div>') +
      card('dSupport', 'Support Analysis', '<div id="dSupportBody"></div>') +
      card('dLoad', 'Load Simulation <small>Simulated</small>', '<div id="dLoadBody"></div>') +
      '<div class="glow fs-card xr-relief-card" id="dRelief"><h4>Clinical Relief &amp; Offloading <small>Optional comfort mods</small></h4><div id="dReliefBody">' + reliefHtml() + '</div></div>' +
    '</div>' +
    '<footer class="glow df"><div class="df-recs"><h4>Smart Recommendations</h4><div class="fs-reclist" id="fsRecs">' + recsHtml(curSide()) + '</div></div>' +
      '<div id="wzFitLock" class="wz-fit-lock"></div><div class="df-cta"><button class="btn ghost big" id="wzBack" aria-label="Back">←</button><button class="btn ghost big df-rep" data-report>▤ Customer fit report</button><button class="btn primary big fs-go" id="wzNext">Finalize &amp; Export STL <span>→</span></button><p id="wzFitCaption" class="wz-fit-caption" hidden></p><button class="btn ghost wz-link" id="wzSenior">Save for senior check</button></div></footer>' +
  '</div>';
}
function reportCtx() {
  const id = W.cust?.id ? String(W.cust.id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() : '';
  return { side: curSide, sides: () => SIDES.filter(x => A.state.feet[x]), fit: sd => displayWizardFit(sd), sim: simOf, recs: recsList, meta: sd => W.engineMeta[sd], eng: sd => W.engRaw?.[sd] || null, cust: () => ({ name: W.cust?.name, idShort: id }),
    drawPlantar: (cv, sd) => drawGrid(cv, W.fit[sd]?.grid, W.fit[sd]?.grid ? plantarCol(W.fit[sd].grid) : () => null),
    showSide: sd => $('[data-f3s="' + sd + '"]')?.click(), ready: sd => W.side === sd && !!W.fit[sd]?.shown };
}
function layersHtml() {
  const L = layersOf(), row = (k, t, c) => '<label class="d-layer"><input type="checkbox" data-layer="' + k + '" ' + (L[k] ? 'checked' : '') + '><i style="background:' + c + '"></i>' + t + '</label>';
  return '<div class="d-expimg" id="dExpImg"><span class="muted small">Loading…</span></div><div class="d-layers"><small>Layers</small>' + row('foot', 'Foot Scan', '#5fd0ff') + row('contact', 'Contact Layer', '#1fe08f') + row('insole', 'Custom Insole', '#2a2f38') + '<button class="btn ghost d-explode" data-explode-btn>' + (isExploded() ? 'Collapse layers' : 'Explode layers') + '</button></div>';
}
const sd0 = f => f?._displaySide || (f && Object.keys(W.fit).find(k => W.fit[k] === f)) || curSide();
const CALL_ORDER = [['heel','Heel'],['medArch','Medial Arch'],['latArch','Lateral Arch'],['met','Metatarsal'],['toes','Toes']];
function zonesHaveEngine() { return SIDES.some(x=>Object.prototype.hasOwnProperty.call(currentEngineFit(x)||{},'fit_zones')); }
function displayWizardFit(sd) { const f=W.fit[sd]; const m=currentDisplayFit(sd,f?.m); return f ? {...f,m,_displaySide:sd} : m ? {m,kind:'engine',_displaySide:sd,engineOnly:true} : f; }
function matchHtml(sd) {
  const f = displayWizardFit(sd), m = f?.m;
  if (f?.engineOnly) return '<h4>Fit Match</h4><div class="fs-big"><b>' + pct1(m?.fitMatch) + '</b></div><p class="muted">Measuring the 3D fit…</p>';
  if (!m) return '<h4>Fit Match</h4><div class="fs-match-in"><div class="fs-gauge"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" class="g-bg"/></svg><div class="fs-gv"><b>…</b><small>Fit match</small></div></div><div class="fs-rows"><p class="muted">Measuring the fit…</p></div></div>';
  const v = fitVerdict(m,verdictOf), C = 2 * Math.PI * 52, sim = simOf(sd);
  const row = (t, val, ok, hint) => '<div class="fs-row"><span>' + t + (hint ? '<small>' + hint + '</small>' : '') + '</span><b data-count="' + (val ?? '') + '" data-suffix="%">' + pct1(val) + '</b><i class="' + (val == null ? 'na' : ok ? 'ok' : 'warn') + '">' + (val == null ? '–' : ok ? '✓' : '!') + '</i></div>';
  return '<h4>Fit Match <span class="fs-big fs-' + v.cls + '"><b data-count="' + m.fitMatch + '" data-suffix="%">' + pct1(m.fitMatch) + '</b> ' + (v.cls === 'good' ? '✓' : '!') + '</span></h4>' + (f.kind === 'app' ? '<p class="fs-prev">Preview – the print engine is offline</p>' : '') +
    '<div class="fs-match-in"><div class="fs-gauge fs-' + v.cls + '"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" class="g-bg"/><circle cx="60" cy="60" r="52" class="g-fg" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - m.fitMatch / 100)).toFixed(1) + '" style="--c:' + C.toFixed(1) + '"/></svg><div class="fs-gv"><b>' + pct1(m.fitMatch) + '</b><small>' + esc(v.text) + '</small></div></div>' +
    (m.gapAvg != null ? '<div class="fs-gstat"><span><small>Avg gap</small><b>' + m.gapAvg.toFixed(1) + ' mm</b></span><span><small>Max gap</small><b>' + m.gapMax.toFixed(1) + ' mm</b></span><span><small>Intersection</small><b>' + m.intersectCm2.toFixed(1) + ' cm²</b></span></div>' : '') +
    '<div class="fs-rows">' + row('Total Contact Area', engPct(sd0(f)) ?? m.contact, (engPct(sd0(f)) ?? m.contact) >= 70, engPct(sd0(f)) != null ? 'engine contact' : 'touching within 0.5 mm') + row('Support Coverage', m.support, m.support >= 85, 'heel to forefoot') + row('Pressure Balance', sim ? sim.balance : null, sim && sim.balance >= 80, sim ? 'simulated, ' + sim.weightKg + ' kg' : 'add weight to simulate') + row('Shape Fit', Math.round((100 - m.bands[3]) * 10) / 10, m.bands[3] <= 10, 'no area over 1.5 mm') + '</div></div>';
}
function recsList(sd) {
  const m = displayWizardFit(sd)?.m; if (!m) return null; const sim = simOf(sd), r = m.recs, get = k => r.find(x => x.k === k);
  const out = [get('Fit'), get('Arch Support') || { ok: true, k: 'Arch Support', t: 'Correct' }];
  out.push(sim ? (sim.balance >= 80 ? { ok: true, k: 'Pressure', t: 'Balanced (simulated)' } : { ok: false, k: 'Pressure', t: 'Uneven – check the fit' }) : { ok: null, k: 'Pressure', t: 'Add weight to simulate' });
  const extra = r.filter(x => !x.ok && !['Fit', 'Arch Support'].includes(x.k)); out.push(...extra);
  const need = out.some(x => x.ok === false); out.push({ ok: !need, k: 'Adjustments', t: need ? 'Suggested – see above' : 'Not Required' });
  return out;
}
function recsHtml(sd) { const L = recsList(sd); if (!L) return '<p class="muted">Recommendations appear when the fit is measured.</p>';
  return L.map(r => '<div class="fs-rec ' + (r.ok ? 'ok' : r.ok === null ? 'na' : 'warn') + '"><i>' + (r.ok ? '✓' : r.ok === null ? '–' : '!') + '</i><span><b>' + esc(r.k) + '</b>' + esc(r.t) + '</span></div>').join(''); }
function countUp(root) {
  root.querySelectorAll('[data-count]').forEach(el => { const to = parseFloat(el.dataset.count), suf = el.dataset.suffix || ''; if (!isFinite(to)) return;
    if (reducedMotion()) { el.textContent = suf === '%' ? pct1(to) : Math.round(to).toLocaleString('en-PH') + suf; return; } const t0 = performance.now(), d = 1100, dec = suf === '%';
    const tick = t => { const k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 3), v = to * e; el.textContent = dec ? v.toFixed(1).replace(/\.0$/, '') + suf : Math.round(v).toLocaleString('en-PH') + suf; if (k < 1) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
}
// colour maps
const lerpC = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const ramp = (stops, t) => { t = Math.max(0, Math.min(1, t)); for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { const [t0, c0] = stops[i - 1], [t1, c1] = stops[i]; return lerpC(c0, c1, (t - t0) / (t1 - t0 || 1)); } return stops[stops.length - 1][1]; };
const HEAT = [[0, [45, 72, 140]], [0.3, [58, 140, 190]], [0.55, [72, 178, 130]], [0.78, [218, 186, 84]], [1, [208, 88, 98]]];
function drawGrid(cv, grid, valOf) {
  const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 3);
  const cssW = cv.clientWidth || 120, cssH = cv.clientHeight || 276;
  const targetW = Math.max(260, Math.round(cssW * dpr)), targetH = Math.max(600, Math.round(cssH * dpr));
  if (cv.width !== targetW || cv.height !== targetH) { cv.width = targetW; cv.height = targetH; }
  const x = cv.getContext('2d'), w = cv.width, h = cv.height; x.clearRect(0, 0, w, h); if (!grid) return;
  const off = document.createElement('canvas'); off.width = grid.nx; off.height = grid.nz;
  const oxCtx = off.getContext('2d'), img = oxCtx.createImageData(grid.nx, grid.nz), d = img.data;
  for (let j = 0; j < grid.nz; j++) for (let i = 0; i < grid.nx; i++) {
    const k = j * grid.nx + i, c = valOf(k); if (!c) continue;
    const p = ((grid.nz - 1 - j) * grid.nx + i) * 4;
    d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255;
  }
  oxCtx.putImageData(img, 0, 0);
  const pad = Math.round(w * 0.04);
  const s = Math.min((w - pad * 2) / grid.nx, (h - pad * 2) / grid.nz);
  const ox = (w - grid.nx * s) / 2, oy = (h - grid.nz * s) / 2;
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(off, ox, oy, grid.nx * s, grid.nz * s);
}
const hexRgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function plantarCol(grid) { return k => { const c = grid.codes[k]; return c === '.' ? null : hexRgb(BANDS[+c].color); }; }
// v16.1 phone cross-section carousel (ref2): heel · arch · midfoot · forefoot · toes, each with its average gap in mm
function carouselHtml(sd) {
  const S = W.fit[sd]?.sections; if (!S?.length) return false;
  W.car = Math.min(S.length - 1, W.car ?? 1); const c = S[W.car];
  const cv = $('#dCarCv'); if (cv) drawSection(cv, c.sec);
  const nm = $('#dCarName'); if (nm) nm.textContent = c.name + ' · ' + Math.round(c.f * 100) + '%';
  const mm = $('#dCarMm'); if (mm) { mm.textContent = c.sec.mm == null ? '–' : c.sec.mm.toFixed(1) + ' mm'; mm.className = 'b' + c.sec.band; }
  const dt = $('#dCarDots'); if (dt) dt.innerHTML = S.map((s, i) => '<button class="' + (i === W.car ? 'on' : '') + '" data-cardot="' + i + '" aria-label="' + s.name + '"><i></i><small>' + s.name + '</small><em>' + (s.sec.mm == null ? '–' : s.sec.mm.toFixed(1)) + '</em></button>').join('');
  $$('[data-cardot]').forEach(b => b.onclick = () => { W.car = +b.dataset.cardot; carouselHtml(sd); });
  return true;
}
// v16.1 ref3: 3D surface deviation ±1.5 mm – the real signed foot-to-insole gap per sole cell on a diverging scale
function drawDeviation(cv, grid) {
  const x = cv.getContext('2d'); x.clearRect(0, 0, cv.width, cv.height); if (!grid) return;
  const s = Math.min(cv.width / grid.nx, cv.height / grid.nz), ox = (cv.width - grid.nx * s) / 2, oy = (cv.height - grid.nz * s) / 2;
  for (let j = 0; j < grid.nz; j++) for (let i = 0; i < grid.nx; i++) { const k = j * grid.nx + i, c = grid.codes[k]; if (c === '.') continue; const g = grid.gaps[k];
    x.fillStyle = g == null ? '#7d8794' : devColor(g); x.fillRect(ox + i * s, oy + (grid.nz - 1 - j) * s, s + 0.5, s + 0.5); }
}
const DEV_STOPS = [[-1.5, [79, 130, 196]], [-0.5, [120, 176, 214]], [0, [120, 196, 160]], [0.5, [222, 196, 110]], [1.5, [204, 96, 104]]];
function devColor(g) { const v = Math.max(-1.5, Math.min(1.5, g)); let a = DEV_STOPS[0], b = DEV_STOPS[DEV_STOPS.length - 1]; for (let i = 0; i < DEV_STOPS.length - 1; i++) if (v >= DEV_STOPS[i][0] && v <= DEV_STOPS[i + 1][0]) { a = DEV_STOPS[i]; b = DEV_STOPS[i + 1]; break; } const t = b[0] === a[0] ? 0 : (v - a[0]) / (b[0] - a[0]); return 'rgb(' + a[1].map((c, i) => Math.round(c + (b[1][i] - c) * t)).join(',') + ')'; }
window.addEventListener('fixi-analysis', () => {
  if (!A || W.done || W.step !== 4) return;
  try { fillDash(false); refreshReport(); } catch (e) { console.warn('fit display',e); }
});
function fillDash(animate) {
  const sd = curSide(), m = displayWizardFit(sd)?.m, sides = SIDES.filter(x => A.state.feet[x]), kg = weightKg();
  const mc = $('#fsMatch'); if (mc) { mc.innerHTML = matchHtml(sd); if (animate && m) { mc.classList.remove('fs-pop'); void mc.offsetWidth; mc.classList.add('fs-pop'); countUp(mc); } }
  const rc = $('#fsRecs'); if (rc) rc.innerHTML = recsHtml(sd);
  for (const x of sides) { const el = $('[data-sidefit="' + x + '"]'); if (el) el.textContent = displayWizardFit(x)?.m ? pct1(displayWizardFit(x).m.fitMatch) + ' fit' : '…'; }
  for (const x of sides) { const cv = $('[data-plantar="' + x + '"]'); if (cv) drawGrid(cv, W.fit[x]?.grid, W.fit[x]?.grid ? plantarCol(W.fit[x].grid) : () => null); }
  // pressure distribution (simulated) – both feet, shared kPa scale
  const pb = $('#dPressBody'); if (pb) {
    if (!kg) pb.innerHTML = '<p class="muted small">Enter the customer’s weight on the Scan step to simulate the load.</p><button class="btn ghost" id="dAddKg">Add weight</button>';
    else { const sims = showSides(sides).map(x => [x, simOf(x)]), peak = Math.max(100, ...sims.map(([, s]) => s?.peak || 0)), top = Math.ceil(peak / 50) * 50;
      pb.innerHTML = '<div class="d-soles">' + sims.map(([x, s]) => '<figure><canvas data-press="' + x + '" width="260" height="600"></canvas><figcaption>' + (x === 'L' ? 'Left' : 'Right') + (s ? '<small>peak ' + s.peak + ' kPa</small>' : '<small>…</small>') + '</figcaption></figure>').join('') + '<div class="d-scale v"><span>' + top + '</span><i class="d-grad heat"></i><span>0 kPa</span></div></div><p class="d-note">Simulated from ' + kg + ' kg standing and the measured contact – not a pressure measurement.</p>';
      for (const [x, s] of sims) { const cv = pb.querySelector('[data-press="' + x + '"]'); if (cv && s) drawGrid(cv, W.fit[x].grid, k => isFinite(s.kpa[k]) && s.kpa[k] > 0 ? ramp(HEAT, s.kpa[k] / top) : (isFinite(s.kpa[k]) ? [30, 50, 90] : null)); } }
    const ak = $('#dAddKg'); if (ak) ak.onclick = () => go(3);
  }
  // contact surface
  const sb = $('#dSurfBody'); if (sb) sb.innerHTML = m ? '<div class="d-surf2"><div><canvas id="dSurfCv" width="200" height="110"></canvas></div><div class="d-dev"><canvas id="dDevCv" width="80" height="170"></canvas><div class="d-devscale"><span>+1.5</span><i></i><span>0</span><i></i><span>−1.5</span></div></div></div><p class="d-note d-devcap">Surface deviation ±1.5 mm</p>' + '<canvas id="dSurfCv" width="200" height="110"></canvas><div class="d-kv"><span>Contact points</span><b data-count="' + m.touchPts + '">' + m.touchPts.toLocaleString('en-PH') + '</b></div><div class="d-kv"><span>Coverage</span><b data-count="' + m.contact + '" data-suffix="%">' + pct1(m.contact) + '</b></div><div class="d-kv"><span>Contact area</span><b>' + m.contactCm2 + ' cm²</b></div>' : '<p class="muted">Measuring…</p>';
  const scv = $('#dSurfCv'); if (scv && W.fit[sd]?.grid) { const g = W.fit[sd].grid, x = scv.getContext('2d'); x.clearRect(0, 0, scv.width, scv.height); const s = Math.min(scv.width / g.nz, scv.height / g.nx), ox = (scv.width - g.nz * s) / 2, oy = (scv.height - g.nx * s) / 2;
    for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) { const c = g.codes[j * g.nx + i]; if (c === '.') continue; x.fillStyle = c === '0' ? '#1fe08f' : 'rgba(95,208,255,.25)'; x.beginPath(); x.arc(ox + j * s + s / 2, oy + i * s + s / 2, c === '0' ? s * 0.32 : s * 0.18, 0, 7); x.fill(); } }
  const dcv = $('#dDevCv'); if (dcv) drawDeviation(dcv, W.fit[sd]?.grid);
  // support analysis – heel, arch, midfoot, forefoot, toes
  const sp = $('#dSupportBody'); if (sp) sp.innerHTML = m ? '<div class="xr-reg-list">' + m.zones.map(z => '<div class="xr-reg-row"><span>' + esc(z.name) + '</span><div class="xr-reg-track"><div class="xr-reg-fill" style="width:' + (z.okPct == null ? 0 : Math.max(4, Math.min(100, z.okPct))) + '%"></div></div>' + (z.okPct == null ? '<b>—</b>' : '<b data-count="' + z.okPct + '" data-suffix="%">' + z.okPct + '%</b>') + '</div>').join('') + '</div><p class="d-note">Real per-region contact within 1.0 mm (average gap: ' + (m.engineZones ? m.callouts : m.zones).map(z => z.name + ' ' + gapText(z.mm)).join(' · ') + ').</p>' : '<p class="muted">Measuring…</p>';
  // load simulation – selected foot
  const lb = $('#dLoadBody'), sim = simOf(sd); if (lb) lb.innerHTML = !kg ? '<p class="muted small">Add the customer’s weight to simulate.</p>' : !sim ? '<p class="muted">Measuring…</p>' :
    '<div class="d-load"><canvas id="dLoadCv" width="90" height="200"></canvas><div><div class="d-kv"><span>Heel</span><b>' + sim.heelPct + '%</b></div><div class="d-kv"><span>Forefoot</span><b>' + sim.forePct + '%</b></div><div class="d-kv"><span>Average</span><b>' + sim.mean + ' kPa</b></div><div class="d-kv"><span>Peak</span><b>' + sim.peak + ' kPa</b></div></div></div><div class="d-scale"><span>Low</span><i class="d-grad heat"></i><span>High stress</span></div><p class="d-note">Simulated · ' + sideName(sd) + ' foot · ' + kg + ' kg</p>';
  const lcv = $('#dLoadCv'); if (lcv && sim) { const mx = Math.max(1, sim.peak); drawGrid(lcv, W.fit[sd].grid, k => isFinite(sim.kpa[k]) && sim.kpa[k] > 0 ? ramp(HEAT, sim.kpa[k] / mx) : (isFinite(sim.kpa[k]) ? [30, 50, 90] : null)); }
  fillZoneList(sd);
  const bd = $('#dhBadge'); if (bd) {
    bd.hidden=false;
    const e=currentEngineFit(sd),value=m?.fitMatch;
    const threshold=typeof e?.fit_threshold_pct==='number'&&Number.isFinite(e.fit_threshold_pct)?Math.max(fitMinimum(),e.fit_threshold_pct):fitMinimum();
    const available=typeof value==='number'&&Number.isFinite(value);
    const low=!available||value<threshold||e?.fit_ok===false;
    bd.className='dh-badge '+(low?'fit-low':'fit-good');
    bd.innerHTML='<span><small>Overall fit</small><b>'+(available?pct1(value):'—')+'</b></span>';
  }
  carouselHtml(sd);
  const ex = $('#dExpImg'); if (ex && m && W.fit[sd]?.shown) scheduleExplodedThumb(sd); // v16.4: offscreen exploded snapshot deferred until after the fit screen is painted
  if (animate) for (const id of ['#dSurfBody', '#dSupportBody']) { const el = $(id); if (el) countUp(el); }
  phoneFit(false);
}
// v16.3 phone fit page (ref2): viewer on top, a compact key summary, every other panel as a collapsed accordion. Phone only (<=600 px).
const PHONE_Q = '(max-width: 600px)';
let PHONE_OPEN = new Set();
function keySumHtml() {
  const sd = curSide(), m = W.fit[sd]?.m, em = W.engineMeta[sd] || {}, rs = em.recommended_size;
  const contact = engPct(sd) ?? (m ? m.contact : null);
  const lvl = em.support_level || levelNow();
  const cell = (t, v, sub) => '<div class="d-ks"><small>' + t + '</small><b>' + v + '</b>' + (sub ? '<em>' + sub + '</em>' : '') + '</div>';
  return cell('Contact area', pct1(contact), engPct(sd) != null ? 'engine' : '') + cell('Support level', lvl ? esc(supportLabel(lvl)) : '\u2013', '') +
    cell('Recommended size', rs && rs.eu != null ? 'EU ' + esc(rs.eu) : '\u2013', rs && rs.uk != null ? 'UK ' + esc(rs.uk) : '');
}
function fillZoneList(sd) {
  const hero=$('#dHero');if(!hero)return;
  hero.classList.toggle('fit-compact',!!A.state.staff);
  const m=displayWizardFit(sd)?.m;
  const zones=m?.engineZones?m.callouts:(m?.callouts?.length?m.callouts:m?.zones)||[];
  if(W.selectedZoneSide!==sd){W.selectedZone=null;W.selectedZoneSide=sd;}
  const list=$('#fitZoneList');
  if(list){
    const html=CALL_ORDER.map(([key,name])=>{
      const z=zones.find(x=>x.key===key);
      const value=gapText(z?.mm);
      const selected=W.selectedZone===key;
      return '<button type="button" class="fit-zone-row'+(selected?' selected':'')+'" data-fit-zone="'+key+'" aria-pressed="'+selected+'"><span>'+name+'</span><b>'+esc(value)+'</b></button>';
    }).join('');
    if(list._html!==html){
      const focused=list.contains(document.activeElement)?document.activeElement.dataset.fitZone:null;
      list.innerHTML=html;list._html=html;
      if(focused)list.querySelector('[data-fit-zone="'+focused+'"]')?.focus({preventScroll:true});
      list.querySelectorAll('[data-fit-zone]').forEach(b=>b.onclick=()=>{
        const zone=displayWizardFit(curSide())?.m;
        const zs=zone?.engineZones?zone.callouts:(zone?.callouts?.length?zone.callouts:zone?.zones)||[];
        const z=zs.find(x=>x.key===b.dataset.fitZone);
        W.selectedZone=z&&typeof z.mm==='number'&&Number.isFinite(z.mm)?b.dataset.fitZone:null;
        W.selectedZoneSide=curSide();
        fillZoneList(curSide());
      });
    }
  }
}
function phoneFit(reset) {
  const host = $('#wzF3d'); if (!host) return;
  if (reset) PHONE_OPEN = new Set();
  let sum = $('#dKeySum');
  if (!sum) { sum = document.createElement('div'); sum.id = 'dKeySum'; sum.className = 'glow d-keysum'; host.querySelector('#dHero')?.after(sum); }
  const kh = keySumHtml(); if (sum.innerHTML !== kh) sum.innerHTML = kh;
  const panels = [['#fsMatch', 'Fit Match'], ['#dPlantar', 'Plantar Contact Map'], ['#dPress', 'Pressure Distribution'], ['#dLegend', 'Gap / Contact Map'],
    ['#dLayers', 'Exploded View'], ['#dSec', 'Cross Section'], ['#dSurf', 'Contact Surface'], ['#dSupport', 'Support Analysis'], ['#dLoad', 'Load Simulation'], ['#dRelief', 'Clinical Relief'], ['.df-recs', 'Smart Recommendations']];
  for (const [sel, name] of panels) {
    const el = host.querySelector(sel); if (!el) continue;
    el.classList.add('d-acc'); el.dataset.accKey = sel;
    let btn = el.querySelector(':scope > .d-accbtn');
    if (!btn) {
      btn = document.createElement('button'); btn.type = 'button'; btn.className = 'd-accbtn';
      const h = el.querySelector(':scope > h4');
      btn.innerHTML = '<span>' + (h ? h.innerHTML : name) + '</span><i aria-hidden="true"></i>';
      el.prepend(btn);
      btn.onclick = () => { const open = !el.classList.contains('open'); el.classList.toggle('open', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); if (open) PHONE_OPEN.add(sel); else PHONE_OPEN.delete(sel); if (open && matchMedia(PHONE_Q).matches) setTimeout(() => { fillDash(false); }, 380); };
    } else if (sel === '#fsMatch') { const h = el.querySelector(':scope > h4'); if (h) btn.querySelector('span').innerHTML = h.innerHTML; }
    const open = PHONE_OPEN.has(sel); el.classList.toggle('open', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    let body = el.querySelector(':scope > .d-accbody');
    if (!body) { body = document.createElement('div'); body.className = 'd-accbody'; const inn = document.createElement('div'); inn.className = 'd-accin'; body.appendChild(inn); el.appendChild(body); }
    const inn = body.firstElementChild;
    for (const c of [...el.children]) if (c !== btn && c !== body) inn.appendChild(c);
  }
  if (!host._phResize) { host._phResize = true; matchMedia(PHONE_Q).addEventListener?.('change', () => { if ($('#wzF3d')) fillDash(false); }); }
}

function refreshFit(sd, animate) { fillDash(animate && sd === curSide()); $$('.st-pill.busy').forEach(p => { p.classList.remove('busy'); p.classList.add('ok'); p.querySelector('span').textContent = '✓'; }); }
// v17.0: the engine now runs both feet in parallel (thread pool) and compact=1 cuts the payload ~83%, so the other foot is
// requested together with the displayed foot (both finish in ~15-17 s).
// v16.4: render the exploded-view thumbnail when the browser is idle, after the main 3D fit is on screen (restored in v17.0: dropped by accident in 96eeba5, which caused "scheduleExplodedThumb is not defined")
let expThumbPending = false;
function scheduleExplodedThumb(sd) {
  if (expThumbPending) return; expThumbPending = true;
  const run = () => { expThumbPending = false; const ex = $('#dExpImg'); if (!ex || !ex.isConnected || sd !== curSide() || !W.fit[sd]?.m) return;
    try { const u = snapExploded(); if (u) ex.innerHTML = '<img alt="Exploded view: foot scan, contact layer, custom insole" src="' + u + '"><span class="xl l1">Foot Scan</span><span class="xl l2">Contact Layer</span><span class="xl l3">Custom Insole</span>'; } catch (e) { console.warn(e); } };
  const later = () => (typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: 1200 }) : setTimeout(run, 60));
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(later, 0)));
}
function prefetchOthers(sd) {
  for (const o of SIDES.filter(x => x !== sd && A.state.feet[x] && !W.fit[x]?.m)) { const fitKey=A.fitGateKey(o); fitSummary(A, o, studioCust(), studioOrder()).then(f => {
    A.recordDisplayedFit(o,fitKey,f?.m ? {m:f.m} : null,f?.kind); if (f?.m && !W.fit[o]?.m) { W.fit[o] = { m: f.m, grid: f.grid, kind: f.kind, sections: f.sections }; const m = f.src?.res ? engineMeta(f.src.res) : null; if (m) W.engineMeta[o] = m; if (W.step === 4) fillDash(false); refreshReport(); } }).catch(() => {}); }
}

// v17.0 H1: clear engine error banner (Retry + Set API Key on 401). The in-app preview stays labelled as a preview and the official PDF is blocked.
function engineErrText(f) {
  const st = f.status;
  if (st === 401 || st === 403) return ['Engine access denied', 'The print engine did not accept this device\'s API key' + (st === 401 ? ' (no key or a wrong key)' : '') + '. Set the Engine API Key, then press Retry.'];
  if (st === 422 || st === 400) return ['The engine could not process this scan', 'The print engine rejected the request' + (f.detail ? ': ' + esc(String(f.detail).slice(0, 140)) : '') + '. Check the scan, then press Retry.'];
  if (st >= 500) return ['The print engine had a problem', 'The print engine returned an error (HTTP ' + st + '). Please press Retry in a moment.'];
  if (f.timeout) return ['The print engine took too long', 'The print engine did not answer in time. Check the connection and press Retry.'];
  return ['Cannot reach the print engine', 'The connection to the print engine failed. Check the internet connection and press Retry.'];
}
function renderEngineBanner() {
  const el = $('#fxEngErr'); if (!el) return;
  const fails = engineFailures(), sides = SIDES.filter(x => fails[x] && A.state.feet[x]);
  if (!sides.length || W.step !== 4) { el.hidden = true; el.innerHTML = ''; return; }
  const f = fails[sides[0]], [title, msg] = engineErrText(f), auth = sides.some(x => fails[x].status === 401 || fails[x].status === 403);
  const which = sides.length > 1 ? 'both feet' : (sides[0] === 'R' ? 'the right foot' : 'the left foot');
  el.hidden = false; el.dataset.status = String(f.status ?? 0);
  el.innerHTML = '<span class="fx-engerr-ic" aria-hidden="true">!</span><div class="fx-engerr-tx"><b>' + title + '</b><span>' + msg + ' Showing a <b>Preview</b> for ' + which + ' – preview only, not an engine result and not for production, so the official PDF is turned off.</span></div>' +
    '<div class="fx-engerr-btns"><button type="button" class="btn primary" data-eng-retry>↻ Retry</button>' + (auth || !A.state.staff ? '' : '') + (auth ? '<button type="button" class="btn ghost" data-eng-key>🔑 Set API Key</button>' : '') + '</div>';
  el.querySelector('[data-eng-retry]').onclick = () => retryEngine();
  const kb = el.querySelector('[data-eng-key]'); if (kb) kb.onclick = () => openEngineKeyModal();
}
let retrying = false;
async function retryEngine() {
  if (retrying) return; retrying = true;
  const btn = $('#fxEngErr [data-eng-retry]'); if (btn) { btn.disabled = true; btn.textContent = 'Retrying…'; }
  try { clearFit3DCache(); for (const sd of SIDES) { if (W.fit[sd]?.kind === 'app') delete W.fit[sd]; } W.engRaw = {}; render(); }
  finally { retrying = false; }
}
window.addEventListener('fx-engine-state', () => { renderEngineBanner(); refreshReport(); });
// v17.0 H1: after a key is saved, always ask the engine again while the fit is a preview (the key hook clears the failure list first, so don't rely on it)
window.addEventListener('fx-engine-retry', () => { if (Object.keys(engineFailures()).length || SIDES.some(sd => W.fit[sd]?.kind === 'app')) retryEngine(); });
onEngineKeySaved(() => { clearFit3DCache(); });
function finalizeFit() {
  A.ensureFitGate();
  const f=A.currentFitGate();
  if (!f.ok) { syncFitGate(); A.toast(f.reason,4500); return; }
  go(5);
}
function syncFitGate() {
  if (W.done || W.step !== 4) return;
  const f=A.currentFitGate();
  for (const b of $$('#s-wiz #wzNext, #s-wiz [data-export]')) {
    b.disabled=!f.ok;
    b.setAttribute('aria-disabled',String(!f.ok));
    b.classList.toggle('v21-locked',!f.ok);
  }
  if($('#s-wiz #dHero')){
    const b=$('#s-wiz #wzNext');
    if(b){
      const html=f.ok?'Finalize &amp; Export STL <span>→</span>':'<svg class="wz-lock-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg><span>Finalize &amp; Export STL</span>';
      if(b.innerHTML!==html)b.innerHTML=html;
    }
    const cap=$('#wzFitCaption');
    if(cap){cap.hidden=f.ok;cap.textContent='Fit must reach '+fitMinimum()+'% to continue';}
    const senior=$('#s-wiz #wzSenior');if(senior){senior.disabled=false;senior.setAttribute('aria-disabled','false');}
  }
  const box=$('#wzFitLock');
  if (box) {
    const p=window.__fixiV21Print;
    const rescan=f.failures.filter(x=>x.side).map(x=>x.side).join(',');
    const html=f.ok ? '' : '<div class="v21-engine-banner v21-fit-lock" role="status"><b>' + esc(f.reason) + '</b>' +
      (f.pending || (p && p.pending) ? '' : '<div class="v21-rescan-acts">' + (rescan ? '<button type="button" class="btn primary" data-fit-rescan="' + rescan + '">Rescan</button>' : '') +
      (f.failures.some(x=>x.retry) ? '<button type="button" class="btn ghost" data-fit-retry>Try again</button>' : '') +
      '<button type="button" class="btn ghost" data-fit-senior>Save for senior check</button></div>') + '</div>';
    if (box._html!==html) { box.innerHTML=html; box._html=html; }
  }
}
function beginWizardPrintCheck() {
  setTimeout(() => {
    if (!W.done && (W.step === 4 || W.step === 5)) {
      A.startProductionCheck(false);
      A.updateWizardPrintCheck();
    }
  },0);
}
function bind3() {
  beginWizardPrintCheck();
  syncFitGate();
  const host = $('#wzF3d');
  prefetchOthers(curSide()); // v16.1: fetch the other foot in parallel so both sets of numbers arrive together
  mountFit3D(host, { A, sides: SIDES, side: curSide(), contact: W.res, onSide: sd => { W.side = sd; fillDash(true); },
    onEngine: (sd, r) => { const m = engineMeta(r); if (m) W.engineMeta[sd] = m; engRaw(sd, r); },
    onExplode: on => { const b = $('[data-explode-btn]'); if (b) b.textContent = on ? 'Collapse layers' : 'Explode layers'; },
    onFit: (sd, d) => { const first = W.fit[sd]?.shown !== true; W.fit[sd] = { ...W.fit[sd], ...d, shown: true }; refreshFit(sd, first); prefetchOthers(sd); },
    customer: studioCust(), order: studioOrder(), gateFit: true });
  W.side = curSide(); phoneFit(true); fillDash(true); renderEngineBanner();
  $$('[data-car]').forEach(b => b.onclick = () => { const n = W.fit[curSide()]?.sections?.length || 5; W.car = ((W.car ?? 1) + +b.dataset.car + n) % n; carouselHtml(curSide()); });
  const sl = $('[data-section]'); if (sl) sl.addEventListener('input', () => { $('#dSecPct').textContent = sl.value + '%'; });
  $$('[data-layer]').forEach(c => c.onchange = () => { setLayer(c.dataset.layer, c.checked); $$('[data-layer="' + c.dataset.layer + '"]').forEach(x => { if (x !== c) x.checked = c.checked; }); });
  function bindRelief() {
    const applyRel = () => {
      const rel = getRelief();
      A.state.relief = { ...rel };
      if (A.state.design) A.state.design.relief = { ...rel };
      const st = $('#dReliefStatus'); if (st) st.textContent = 'Updating fit…';
      A.recompute(); clearFit3DCache(); W.fit = {};
      mountFit3D($('#wzF3d'), { A, sides: SIDES, side: curSide(), contact: W.res, onSide: sd => { W.side = sd; fillDash(true); },
        onEngine: (sd, r) => { const m = engineMeta(r); if (m) W.engineMeta[sd] = m; engRaw(sd, r); },
        onExplode: on => { const b = $('[data-explode-btn]'); if (b) b.textContent = on ? 'Collapse layers' : 'Explode layers'; },
        onFit: (sd, d) => { W.fit[sd] = { ...W.fit[sd], ...d, shown: true }; refreshFit(sd, false); const st2 = $('#dReliefStatus'); if (st2) st2.textContent = ''; },
        customer: studioCust(), order: studioOrder(), gateFit: true });
    };
    const body = $('#dReliefBody'); if (!body) return;
    body.querySelectorAll('[data-rel-toggle]').forEach(btn => btn.onclick = () => {
      const k = btn.dataset.relToggle, rel = getRelief();
      if (k === 'metPad' && kidsMetLocked()) { enforceKidsMetLock(); body.innerHTML = reliefHtml(); bindRelief(); return; }
      rel[k] = rel[k] ? false : 'med';
      body.innerHTML = reliefHtml(); bindRelief(); applyRel();
    });
    body.querySelectorAll('[data-rel-lvl]').forEach(btn => btn.onclick = () => {
      const [k, lv] = btn.dataset.relLvl.split(':'), rel = getRelief();
      if (k === 'metPad' && kidsMetLocked()) return;
      rel[k] = lv;
      body.innerHTML = reliefHtml(); bindRelief(); applyRel();
    });
  }
  bindRelief();
  const eb = $('[data-explode-btn]'); if (eb) eb.onclick = () => { setExplode(!isExploded()); eb.textContent = isExploded() ? 'Collapse layers' : 'Explode layers'; };
  $$('[data-nav]').forEach(b => b.onclick = () => { const k = b.dataset.nav; $$('[data-nav]').forEach(x => x.classList.toggle('on', x === b));
    closeStudioSheet(); // v17.0 H6: any tab/step change closes an open Comparison / Adjust sheet
    if (NAV_TARGET[k]) { const t = $('#' + NAV_TARGET[k]); t?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' }); t?.classList.remove('d-flash'); void t?.offsetWidth; t?.classList.add('d-flash'); }
    else if (k === 'report') openReport(reportCtx()); else panelSheet(k); });
  $$('[data-auto]').forEach(b => b.onclick = () => { intake().staff = {}; intake().support_level = null; W.engineMeta = {}; W.fit = {}; A.toast('Auto-optimize ✓ – back to the automatic design'); render(); });
  $$('[data-export]').forEach(b => b.onclick = () => finalizeFit());
  $$('[data-report]').forEach(b => b.onclick = () => openReport(reportCtx()));
  $('#wzBack').onclick = () => go(3);
  $('#wzNext').onclick = () => finalizeFit();
  $('#wzSenior').onclick = () => create(false);
  if (W.openAdjust) { W.openAdjust = false; panelSheet('adjust'); }
}
// Adjust & Optimize, Comparison, Report open in a sheet over the studio
// v17.0 H6: studio sheets (Comparison / Adjust & Optimize) close when navigating to another tab, step or screen
function studioSheet(kind) { const sh = $('#sheet'); if (sh) { sh.dataset.studio = kind; if (kind === 'compare' || kind === 'adjust') sh.dataset.ffPanel = kind === 'compare' ? 'comparison' : 'adjust'; else delete sh.dataset.ffPanel; } }
function closeStudioSheet() { const sh = $('#sheet'); if (sh?.dataset.studio) { sh.classList.add('hidden'); delete sh.dataset.studio; delete sh.dataset.ffPanel; } }
document.addEventListener('click', e => { const t = e.target.closest?.('[data-wn],[data-mn],[data-mt],[data-pill],[data-f3s],[data-export],[data-report],#wzBack,#wzNext,#wzGear,#sheetClose'); if (t) closeStudioSheet(); }, true);
const _wizRootObs = new MutationObserver(() => { if (!$('#wzF3d')) closeStudioSheet(); });
queueMicrotask(() => { const r = $('#wizRoot'); if (r) _wizRootObs.observe(r, { childList: true }); });
// v17.0 Astra: drop the Comparison / Adjust panel hook whenever the sheet is closed or reused by another sheet
(() => { const sh = $('#sheet'); if (!sh) return; new MutationObserver(() => { if (sh.dataset.ffPanel && (sh.classList.contains('hidden') || !sh.dataset.studio)) delete sh.dataset.ffPanel; }).observe(sh, { attributes: true, attributeFilter: ['class'] }); const sb = $('#sheetBody'); if (sb) new MutationObserver(() => { const k = sh.dataset.studio; if (sh.dataset.ffPanel && k !== 'compare' && k !== 'adjust') delete sh.dataset.ffPanel; }).observe(sb, { childList: true }); })();
function panelSheet(k) {
  const sides = SIDES.filter(x => A.state.feet[x]), sd = curSide();
  if (k === 'adjust') {
    studioSheet('adjust'); A.sheet('<div class="fx-sheet"><h3>Adjust &amp; Optimize</h3><p class="muted small">Change only if needed. The engine rebuilds the insole and the fit is measured again.</p><div class="wz-staff fs-staff">' + staffHtml() + '</div><button class="btn primary big" id="dApply">Apply &amp; re-check</button></div>');
    bindIntake(); $$('[data-staff]').forEach(sl => sl.onchange = null); const sp = $('#wzSupp'); if (sp) sp.onchange = () => { intake().support_level = sp.value || null; };
    const rs = $('#wzStaffReset'); if (rs) rs.onclick = () => { intake().staff = {}; intake().support_level = null; panelSheet('adjust'); };
    $('#dApply').onclick = () => { closeStudioSheet(); $('#sheet').classList.add('hidden'); W.engineMeta = {}; W.fit = {}; render(); };
    return;
  }
  if (k === 'compare') {
    const rows = [['Fit match', x => pct1(displayWizardFit(x)?.m?.fitMatch)], ['Total contact area', x => pct1(W.fit[x]?.m?.contact)], ['Support coverage', x => pct1(W.fit[x]?.m?.support)], ['Needs a check', x => pct1(W.fit[x]?.m?.bands?.[3])], ...(zonesHaveEngine() ? CALL_ORDER : ZONES).map(([z, n]) => [n + ' gap', x => { const c = displayWizardFit(x)?.m?.zones.find(y => y.key === z); return c ? gapText(c.mm) : '—'; }]), ['Peak load (simulated)', x => { const s = simOf(x); return s ? s.peak + ' kPa' : '–'; }], ['Heel cup', x => W.engineMeta[x]?.heel_cup_depth_mm != null ? (+W.engineMeta[x].heel_cup_depth_mm).toFixed(1) + ' mm' : '–']];
    studioSheet('compare'); A.sheet('<div class="fx-sheet"><h3>Comparison · left vs right</h3><table class="fs-tab"><tr><th></th>' + showSides(sides).map(x => '<th>' + sideName(x) + '</th>').join('') + '</tr>' + rows.map(([t, f]) => '<tr><td>' + t + '</td>' + showSides(sides).map(x => '<td>' + f(x) + '</td>').join('') + '</tr>').join('') + '</table></div>');
    return;
  }
  if (k === 'report') { const em = W.engineMeta[sd] || {}, r = W.res[sd], rs = em.recommended_size;
    studioSheet('report'); A.sheet('<div class="fx-sheet"><h3>Report · ' + sideName(sd) + ' foot</h3><table class="fs-tab">' + [['Data source', sourceLabel(W.fit[sd]?.kind || 'app')], ['Shoe type', em.shoe_type || intake().shoe_type], ['Support level', em.support_level || levelNow()], ['Weight', weightKg() ? weightKg() + ' kg' : '–'], ['Heel cup used', em.heel_cup_depth_mm != null ? (+em.heel_cup_depth_mm).toFixed(1) + ' mm' : '–'], ['Recommended size', rs ? 'EU ' + rs.eu + ' · US M ' + rs.us_men + ' · US W ' + rs.us_women + ' · UK ' + rs.uk : '–'], ['Print', em.print ? [em.print.infill_pct != null ? 'infill ' + em.print.infill_pct + '%' : '', em.print.walls != null ? em.print.walls + ' walls' : '', em.print.pattern || ''].filter(Boolean).join(' · ') : '–'], ['In-app preview check', r ? Math.round(r.score) + '% (estimate before the engine)' : '–']].map(([a, b]) => '<tr><td>' + a + '</td><td>' + esc(b) + '</td></tr>').join('') + '</table>' +
      '<p class="muted small">Prescription: ' + rxSummary(A.state.rx?.[sd] || {}).map(x => esc(x[0]) + ' ' + esc(x[1])).join(' · ') + '</p><p class="muted small">The full customer PDF is made from the order (Orders → order → Report).</p></div>'); }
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
  const size = W.cat === 'sandal' ? (W.sandal.size || A.wizardSkuSize()) : A.wizardSkuSize();
  const sku = ['FX', W.cat === 'sandal' ? 'SAN' : 'INS', p.id.toUpperCase().replace(/[^A-Z0-9]/g, ''), size ? 'EU' + size : null, W.cat === 'sandal' ? String(W.sandal.soleColor || '').replace('#', '').slice(0, 6).toUpperCase() : null, W.cat === 'sandal' && W.sandal.soleThickness && W.sandal.soleThickness !== 'standard' ? W.sandal.soleThickness.toUpperCase() : null].filter(Boolean).join('-');
  return { total, sku, size }; }
/* ---------- 4. approve & print ---------- */
function step4() {
  const s = A.state, sides = SIDES.filter(x => s.feet[x]), fits = sides.map(sd => displayWizardFit(sd)?.m?.fitMatch).filter(v => v != null);
  const worstFit = fits.length ? Math.min(...fits) : null, v = worstFit != null ? verdictOf(worstFit) : plainVerdict(Math.min(...sides.map(sd => W.res[sd]?.score ?? 100)));
  const prods = A.R.PRODUCTS.filter(p => catOfP(p) === W.cat && A.R.CATALOG.includes(p.id)), name = cleanName(W.cust?.name);
  return '<h2 class="wz-h">Export STL</h2><p class="wz-sub">Check the summary, then send it to the printer.</p>' +
    '<div class="card wz-card wz-sum glow"><div><small>Customer</small><b>' + esc(W.cust?.name) + '</b></div><div><small>Product</small><b>' + esc(s.product?.name) + '</b></div><div><small>Type</small><b>' + (W.cat === 'sandal' ? 'Sandals & flip-flops' : 'Insoles') + '</b></div><div><small>Feet</small><b>' + showSides(sides).map(sideName).join(' + ') + '</b></div>' + (() => { const q = priceAndSku(); return '<div><small>Price</small><b>' + (q.total != null ? '₱' + q.total.toLocaleString('en-PH') : '–') + '</b></div><div><small>SKU</small><b class="wz-sku">' + esc(q.sku) + '</b></div>'; })() + (W.cat === 'sandal' ? '<div><small>Size · thickness</small><b>EU ' + esc(W.sandal.size) + ' · ' + esc(W.sandal.soleThickness) + '</b></div>' : '') +
    '<div><small>Fit</small><b class="wz-' + v.cls + '-t">' + v.text + (worstFit != null ? ' · ' + showSides(sides).map(sd => sd + ' ' + pct1(displayWizardFit(sd)?.m?.fitMatch)).join(' / ') : '') + '</b></div><div><small>' + (W.cat === 'sandal' ? 'Text on ' + (W.sandal.textPlace === 'side' ? 'side' : 'footbed') : 'Text under heel') + '</small><b>FIXIFOOT' + (W.showName ? ' · ' + esc(name) : '') + ' · L/R · order no.</b></div></div>' +
    '<div class="card wz-card glow"><b>Product</b><div class="wz-chips">' + prods.map(p => '<button class="wz-chip ' + (s.product?.id === p.id ? 'on' : '') + '" data-pid="' + p.id + '">' + esc(p.name.replace(/^Fixifoot /, '')) + '</button>').join('') + '</div>' +
      (W.cat === 'sandal' ? sandalOptions() : '') +
      '<div class="wz-text"><label class="switch"><input type="checkbox" id="wzNameOn" ' + (W.showName ? 'checked' : '') + '> Add name under the heel: <b>' + esc(name || '–') + '</b></label></div></div>' +
    (v.cls === 'bad' ? '<p class="wz-warn wz-bad">⚠ The fit needs a check. Look at the scan first, or save it for a senior check.</p>' : '') +
    '<div class="card wz-card glow" id="wzPrintCheck"></div>' +
    '<div class="fs-cta"><button class="btn ghost big" id="wzBack">←</button><button class="btn primary big fs-go" id="wzNext" disabled aria-disabled="true">' + (W.recheck ? 'Save print check to ' + esc(W.recheck.oid) : '✓ Approve &amp; send to print') + '</button></div>' + (W.recheck ? '' : '<button class="btn ghost wz-link" id="wzSenior">Save for senior check instead</button>');
}
export function startRecheck(c,o) {
  reset();
  W.cat = A.state.product && A.state.product.kind !== 'insole' ? 'sandal' : 'insole';
  W.cust = { id:c.id, name:c.name, phone:c.phone || '' };
  W.recheck = { cid:c.id, oid:o.id };
  const w=o.wf || {};
  W.intake={ shoe_type:'casual', weight_kg:null, support_level:null, staff:{}, ...(w.intake || {}) };
  const savedJob=Object.values(o.engineJob?.jobs || {}).find(j=>j?.shoe != null);
  if (w.intake?.shoe_size == null && savedJob) { W.intake.shoe_size=savedJob.shoe; W.intake.size_system='eu'; }
  W.sug=w.rxSuggested || {};
  const sides=o.sides?.length ? o.sides : ['L','R'];
  const ready=sides.every(s=>A.state.feet?.[s]?.source==='file' && A.state.rawScans?.[s]?.geo);
  W.step=ready ? 5 : 3;
  if (!ready) { A.state.feet={}; A.state.uploaded={}; }
  A.state.pendingRescan=[];
  render();
}
function bind4() {
  $('#wzBack').onclick = () => go(4); $('#wzNext').onclick = () => create(true);
  if ($('#wzSenior')) $('#wzSenior').onclick = () => create(false);
  beginWizardPrintCheck();
  A.updateWizardPrintCheck();
  $$('[data-pid]').forEach(b => b.onclick = () => { const p = A.R.PRODUCTS.find(x => x.id === b.dataset.pid); A.state.product = p; A.state.color = p.colors?.[0]; A.state.design = null; W.res = {}; W.fit = {}; analyse(); render(); });
  $('#wzNameOn').onchange = e => { W.showName = e.target.checked; render(); };
  $$('[data-so]').forEach(b => b.onclick = () => { const [k, v] = b.dataset.so.split('|'); W.sandal[k] = v; if (k === 'soleColor') A.state.color = v; if (k === 'strapColor') A.state.strapColor = v; render(); });
  $('#wzSize') && ($('#wzSize').onchange = e => { W.sandal.size = e.target.value; });
}

async function create(approve) {
  if (W.busy) return;
  const initial = approve ? A.currentProductionCheck() : null;
  if (approve && !initial.ok) {
    A.updateWizardPrintCheck();
    A.toast(initial.reason || 'Printing is locked until the engine print check passes.',4500);
    return;
  }
  if (W.recheck) {
    if (approve && A.attachCurrentCheck(W.recheck.cid,W.recheck.oid)) {
      const oid=W.recheck.oid; W.recheck=null;
      reset(); freshState(); A.state.wfExtra=null;
      A.show('s-prod');
      A.toast('Print check saved to order ' + oid + '.');
    }
    return;
  }
  W.busy = true;
  // v15.9: engine metadata for BOTH feet, even if staff opened only one side's 3D view (uses the cached engine result or fetches it)
  if (W.cat !== 'sandal') { try {
    const sides0 = SIDES.filter(x => A.state.feet[x]), cust0 = { id: W.cust?.id || null, name: W.cust?.name || null };
    const ord0 = { id: 'WIZARD', wf: { intake: { ...intake() }, category: W.cat || 'insole', rx: A.state.rx || W.sug, rxAuto: true, sandal: W.sandal, label: { showName: !!W.showName, name: W.cust?.name } } };
    const got = await Promise.race([Promise.all(sides0.map(sd => engineFor(A, sd, cust0, ord0, {}).catch(() => null))), new Promise(res => setTimeout(() => res(null), 95000))]);
    if (got) got.forEach((src, i) => { const m = src?.res ? engineMeta(src.res) : null; if (m) W.engineMeta[sides0[i]] = m; if (src?.res) engRaw(sides0[i], src.res); });
    // v16.0: real gap fit for both feet (cached engine result + worker), saved on the order for the PDF
    if (got) { const fs = await Promise.all(sides0.map(sd => W.fit[sd]?.m ? Promise.resolve(W.fit[sd]) : fitSummary(A, sd, cust0, ord0).catch(() => null))); fs.forEach((d, i) => { if (d?.m) W.fit[sides0[i]] = { m: d.m, grid: d.grid, kind: d.kind, shown: W.fit[sides0[i]]?.shown }; }); }
  } catch (e) { console.warn('engine meta both sides', e); } }
  try {
    const s = A.state, sides = SIDES.filter(x => s.feet[x]); ensureProductDefault();
    if (approve) {
      const current=A.currentProductionCheck();
      if (!current.ok || JSON.stringify(current.jobs)!==JSON.stringify(initial.jobs)) {
        A.updateWizardPrintCheck();
        throw new Error(current.reason || 'The print check changed. Check the order again before sending to print.');
      }
    }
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
    if (f?.o) {
      const moved=P.moveStage(f.c, f.o, approve ? 'manufacture' : 'validation', approve ? 'approved in simple flow' : 'sent for senior check');
      if (moved?.blocked) { W.done={id,approve:false,stls:[]}; W.stls=stls; render(); return; }
    }
    W.done = { id, approve, stls: stls.map(x => x.name) }; W.stls = stls; render(); window.scrollTo(0, 0);
  } catch (e) { console.warn(e); A.toast('Could not create the order: ' + e.message, 5000); }
  finally { W.busy = false; }
}
function fitForOrder(at) {
  const ks = SIDES.filter(sd => displayWizardFit(sd)?.m); if (!ks.length) return {};
  return { fit: Object.fromEntries(ks.map(sd => { const m = displayWizardFit(sd).m; return [sd, { fitMatch: m.fitMatch, contact: m.contact, support: m.support, bands: m.bands, planned: m.planned, pressing: m.pressing, zones: m.zones.map(c => ({ key: c.key, name: c.name, mm: c.mm, okPct: c.okPct, redPct: c.redPct })), recs: m.recs, source: W.fit[sd]?.kind || (m.fitSource === 'engine' ? 'engine' : null), at, method: 'foot-to-insole distance (engine aligned pair) minus top cover; bands 0.5/1.0/1.5 mm' }]; })),
    fitMap: Object.fromEntries(ks.filter(sd => W.fit[sd]?.grid).map(sd => [sd, W.fit[sd].grid])) };
}
function doneHtml() {
  const d = W.done;
  return '<div class="wz-done"><div class="wz-big">' + (d.approve ? '' : '') + '</div><h2>' + (d.approve ? 'Sent to print!' : 'Saved for senior check') + '</h2><p class="wz-sub">Order <b>' + esc(d.id) + '</b> · ' + esc(W.cust?.name) + '</p>' +
    '<p class="wz-status">Status: <b>' + (d.approve ? 'Manufacture' : 'Validation') + '</b></p>' +
    '<button class="btn primary big wz-wide" id="wzAgain">＋ Next customer</button><button class="btn ghost big wz-wide" id="wzFiles">⬇ Print files (' + d.stls.length + ')</button><button class="btn ghost big wz-wide" id="wzOrders">Go to orders</button></div>';
}
function bindDone() {
  $('#wzAgain').onclick = async () => { reset(); freshState(); try { await window.__fixiClearSession?.(); } catch (e) {} render(); }; // v21: next customer clears the saved session
  $('#wzFiles').onclick = () => { if (!W.done?.approve) { A.toast('These files are waiting for a senior check.',4000); return; } (W.stls || []).forEach((s, i) => setTimeout(() => A.download(s.name, s.data, 'model/stl'), i * 400)); };
  $('#wzOrders').onclick = () => { A.show('s-prod'); setTimeout(() => $('#pdTabs [data-t=board]')?.click(), 50); };
}
