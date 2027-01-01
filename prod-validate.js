import { orderEngineBlock } from './production-gate.js';
// Fixifoot v15 – prescription form, 3D validation with the total-contact check, customer PDF report
import * as THREE from 'three';
import { contactCheck, colorFootMesh, plantarSheet, drawContactMap, drawSection, sectionDefs, registerImported, placeImported, plainVerdict, plainWarnings, SCAN_METHODS, SOFT_TISSUE_DEFAULT, CONTACT_COLORS, CLASS_LABEL, scanMethodFactor } from './contact.js';
import { emptyRx, normRx, suggestRx, diffRx, rxSummary, DENSITY, WIDTHS, PADS, BUILTIN_TEMPLATES } from './rx.js';
import { insertOrderCloud } from './cloud.js';
import { labelOf, labelPlan, drawLabelPreview, label3D, cleanName, LABEL_RULES, buildEngineRequest, callEngine, checkEngineResult, decodeInsole, engineSummary, engineUrl, setEngineUrl, engineMeta, engineMetaRows, engineDistances, engineFootGeometry } from './engine.js';
import { panelHtml, mountFit3D } from './fit3d.js'; // v15.7 3D fit view (v16.0 studio look)
import { BANDS } from './gapfit.js';
import { $, $$, esc, dTime, dShort, wfOf, saveWf, moveStage, find, stores, who, loadOrderSession, render, stageName, branchName, FixiHooks, catOf } from './production.js';

const sideName = s => (s === 'L' ? 'Left' : 'Right');
const wide = on => { const el = $('#sheetBody')?.parentElement; el && el.classList.toggle('pd-wide', !!on); };
const hideSheet = () => { $('#sheet').classList.add('hidden'); wide(false); };

/* =============== 2 + 10. structured prescription form with templates and the auto-suggestion =============== */
export function openRxForm(ctx, c, o, done) {
  const A = ctx.A, w = wfOf(o), sides = (o.sides && o.sides.length ? o.sides : Object.keys(c.feet || {})).filter(s => s === 'L' || s === 'R');
  if (!sides.length) sides.push('R');
  const rx = {}; for (const s of sides) rx[s] = normRx(w.rx?.[s]);
  const sug = JSON.parse(JSON.stringify(w.rxSuggested || {}));
  const lbl = labelOf(o); // 13: per-order insole text options
  let side = sides[0];
  const cat = catOf(o), tpls = () => [...BUILTIN_TEMPLATES, ...stores.templates.cached()].filter(t => (t.category || t.rx?.category || 'insole') === cat);
  const num = (id, label, val, step = .5, unit = 'mm') => '<label class="field">' + label + '<span class="pd-unit"><input type="number" inputmode="decimal" step="' + step + '" id="' + id + '" value="' + (val ?? '') + '"><i>' + unit + '</i></span></label>';
  const sel = (id, label, val, opts) => '<label class="field">' + label + '<select id="' + id + '">' + opts.map(([k, n]) => '<option value="' + k + '" ' + (String(val ?? '') === String(k) ? 'selected' : '') + '>' + n + '</option>').join('') + '</select></label>';
  const chk = (id, label, val) => '<label class="pd-chk"><input type="checkbox" id="' + id + '" ' + (val ? 'checked' : '') + '> ' + label + '</label>';
  const draw = () => {
    const r = rx[side], m = r.mods, s = sug[side];
    const why = k => s?.why?.[k] ? '<small class="pd-why">💡 ' + esc(s.why[k]) + '</small>' : '';
    A.sheet('<div class="row-between"><h3 style="margin:0">✎ Prescription · ' + esc(c.name) + ' · ' + esc(o.id) + '</h3></div>' +
      '<div class="seg small" id="rxSide">' + sides.map(sd => '<button class="seg-btn ' + (sd === side ? 'active' : '') + '" data-s="' + sd + '">' + sideName(sd) + ' foot</button>').join('') + '</div>' +
      '<div class="pd-rxtop"><label class="field">Template<select id="rxTpl"><option value="">Apply a template…</option>' + tpls().map(t => '<option value="' + esc(t.id) + '">' + esc(t.name) + (t.builtin ? '' : ' (saved)') + '</option>').join('') + '</select></label>' +
      '<button class="btn ghost small-btn" id="rxSuggest">🤖 Suggest from scan</button>' + (sides.length > 1 ? '<button class="btn ghost small-btn" id="rxCopy">⇄ Copy to ' + sideName(side === 'L' ? 'R' : 'L').toLowerCase() + ' foot</button>' : '') + '<button class="btn ghost small-btn" id="rxSaveTpl">☆ Save as template</button></div>' +
      (s ? '<div class="pd-sugbox">🤖 <b>Draft from the scan</b> (' + esc(s.measured?.archType || '') + ' arch' + (s.measured?.archHeightIndex != null ? ', AHI ' + s.measured.archHeightIndex + '%' : '') + (s.measured?.rearfootDeg != null ? ', rearfoot ' + s.measured.rearfootDeg + '°' : '') + (s.measured?.approx ? ', APPROX – no 3D scan' : '') + '). Review every field; your final choice is logged next to the suggestion.</div>' : '') +
      '<fieldset class="pd-fs"><legend>Scan & size</legend><div class="pd-g3">' + sel('rxScan', 'Scan method', r.scanMethod, [['', '–'], ...SCAN_METHODS.map(x => [x[0], x[1]])]) +
      sel('rxSys', 'Size system', r.shoe.system, [['EU', 'EU'], ['US-M', 'US men'], ['US-W', 'US women'], ['UK', 'UK']]) + '<label class="field">Shoe size<input id="rxSize" value="' + esc(r.shoe.size) + '"></label>' +
      sel('rxWidth', 'Width', r.shoe.width, [['', '–'], ...WIDTHS]) + num('rxLen', 'Length', r.shoe.lengthMm, 1) + '</div>' + why('scanMethod') + why('shoe') + '</fieldset>' +
      '<fieldset class="pd-fs"><legend>Shell</legend><div class="pd-g3">' + num('rxCup', 'Heel cup height', r.heelCupMm) + num('rxArch', 'Arch height (extra)', r.archHeightMm) + sel('rxDen', 'Arch density', r.archDensity, [['', '–'], ...DENSITY.map(d => [d[0], d[1] + ' (' + d[2] + ')'])]) + '</div>' + why('heelCupMm') + why('archHeightMm') + why('archDensity') + '</fieldset>' +
      '<fieldset class="pd-fs"><legend>Modifications</legend><div class="pd-g3">' + num('rxSkive', 'Heel skive (medial)', m.heelSkiveDeg, 1, '°') +
      sel('rxRwS', 'Rearfoot wedge', m.rearfootWedge.side, [['', '–'], ['none', 'None'], ['medial', 'Medial (varus)'], ['lateral', 'Lateral (valgus)']]) + '<label class="field">Rearfoot amount<span class="pd-unit"><input type="number" step=".5" id="rxRwV" value="' + (m.rearfootWedge.value || '') + '"><select id="rxRwU"><option value="deg" ' + (m.rearfootWedge.unit !== 'mm' ? 'selected' : '') + '>°</option><option value="mm" ' + (m.rearfootWedge.unit === 'mm' ? 'selected' : '') + '>mm</option></select></span></label>' +
      sel('rxFwS', 'Forefoot wedge', m.forefootWedge.side, [['', '–'], ['medial', 'Medial (varus)'], ['lateral', 'Lateral (valgus)']]) + '<label class="field">Forefoot amount<span class="pd-unit"><input type="number" step=".5" id="rxFwV" value="' + (m.forefootWedge.value || '') + '"><select id="rxFwU"><option value="deg" ' + (m.forefootWedge.unit !== 'mm' ? 'selected' : '') + '>°</option><option value="mm" ' + (m.forefootWedge.unit === 'mm' ? 'selected' : '') + '>mm</option></select></span></label>' +
      sel('rxMet', 'Met cut-out', m.metCutout, [['', 'None'], ['first', '1st met head'], ['all', 'Met heads 2–4']]) +
      sel('rxFlS', 'Flange', m.flange.side, [['', 'None'], ['medial', 'Medial'], ['lateral', 'Lateral'], ['both', 'Both']]) + num('rxFlMm', 'Flange height', m.flange.mm) + num('rxLift', 'Lift (heel)', m.liftMm) + num('rxGrow', 'Child growth room', m.childGrowthMm, 1) + '</div>' +
      '<div class="pd-chks">' + chk('rxFascia', 'Plantar fascia groove', m.fasciaGroove) + chk('rxNav', 'Navicular accommodation', m.navicularAccommodation) + '</div>' + why('rearfootWedge') + why('heelSkive') + why('metCutout') + why('lift') + why('child') + '</fieldset>' +
      '<fieldset class="pd-fs"><legend>Pads</legend><div class="pd-chks">' + PADS.map(([k, n]) => chk('rxPad_' + k, n, r.pads[k])).join('') + '</div>' + why('pads') + why('heel') + why('neuroma') + '</fieldset>' +
      '<fieldset class="pd-fs"><legend>Insole text (printed into the underside)</legend><p class="tiny muted">FIXIFOOT, the L/R marker and the order number are always debossed under the heel (' + LABEL_RULES.depthMm + ' mm deep, bold, auto-fitted – never on the foot side).</p>' +
        '<div class="pd-g3"><label class="switch"><input type="checkbox" id="rxLblOn" ' + (lbl.showName ? 'checked' : '') + '> Print the customer name</label><label class="field">Name to print<input id="rxLblName" maxlength="' + LABEL_RULES.maxNameChars + '" value="' + esc(lbl.name || c.name || '') + '"></label><div class="tiny muted" id="rxLblPrev"></div></div></fieldset>' +
      '<label class="field">Notes<textarea id="rxNotes" rows="3">' + esc(r.notes) + '</textarea></label>' +
      '<div class="pd-actions"><button class="btn primary big" id="rxSave">Save prescription</button>' + (wfOf(o).stage === 'order_form' ? '<button class="btn primary big" id="rxSaveGo">Save & send to validation ▶</button>' : '') + '</div>');
    wide(true);
    $$('#rxSide button').forEach(b => b.onclick = () => { read(); side = b.dataset.s; draw(); });
    $('#rxTpl').onchange = e => { const t = tpls().find(x => x.id === e.target.value); if (!t) return; read(); const keep = rx[side]; rx[side] = normRx({ ...JSON.parse(JSON.stringify(t.rx)), scanMethod: keep.scanMethod, shoe: keep.shoe }); A.toast('Template applied: ' + t.name); draw(); };
    $('#rxSuggest').onclick = () => { read(); try { suggest(); A.toast('Draft prescription filled from the scan – please review'); } catch (e) { A.toast('Could not analyse the scan: ' + e.message, 4000); } draw(); };
    $('#rxCopy') && ($('#rxCopy').onclick = () => { read(); const other = side === 'L' ? 'R' : 'L'; rx[other] = JSON.parse(JSON.stringify(rx[side])); A.toast('Copied to the ' + sideName(other).toLowerCase() + ' foot'); });
    $('#rxSaveTpl').onclick = async () => { read(); const name = prompt('Template name:', ''); if (!name) return; try { await stores.templates.upsert({ id: crypto.randomUUID(), name, rx: { ...rx[side], category: cat } }); A.toast('Template saved'); draw(); } catch (e) { A.toast('Could not save template: ' + e.message, 4000); } };
    const lp = () => { const n = cleanName($('#rxLblName')?.value); $('#rxLblPrev').textContent = 'Prints: FIXIFOOT' + ($('#rxLblOn')?.checked && n ? ' · ' + n : '') + ' · ' + sides.join('/') + ' ' + o.id; }; if ($('#rxLblOn')) { lp(); $('#rxLblOn').onchange = lp; $('#rxLblName').oninput = lp; }
    $('#rxSave').onclick = () => save(false); $('#rxSaveGo') && ($('#rxSaveGo').onclick = () => save(true));
  };
  const v = id => $(id)?.value ?? '', n = id => { const x = $(id)?.value; return x === '' || x == null ? null : +x; }, ch = id => !!$(id)?.checked;
  const read = () => { const r = rx[side];
    r.scanMethod = v('#rxScan'); r.shoe = { system: v('#rxSys'), size: v('#rxSize').trim(), width: v('#rxWidth'), lengthMm: n('#rxLen') };
    r.heelCupMm = n('#rxCup'); r.archHeightMm = n('#rxArch'); r.archDensity = v('#rxDen');
    r.mods = { heelSkiveDeg: n('#rxSkive') || 0, rearfootWedge: { side: v('#rxRwS'), value: n('#rxRwV') || 0, unit: v('#rxRwU') }, forefootWedge: { side: v('#rxFwS'), value: n('#rxFwV') || 0, unit: v('#rxFwU') }, metCutout: v('#rxMet'), fasciaGroove: ch('#rxFascia'), flange: { side: v('#rxFlS'), mm: n('#rxFlMm') || 0 }, liftMm: n('#rxLift') || 0, navicularAccommodation: ch('#rxNav'), childGrowthMm: n('#rxGrow') || 0 };
    r.pads = Object.fromEntries(PADS.map(([k]) => [k, ch('#rxPad_' + k)])); r.notes = v('#rxNotes');
    if ($('#rxLblOn')) { lbl.showName = ch('#rxLblOn'); lbl.name = cleanName(v('#rxLblName')); } };
  const suggest = () => {
    loadOrderSession(c, o); A.state.rx = null; A.recompute();
    for (const sd of sides) { const fit = A.fittingFor(sd); if (!fit) continue; const s = suggestRx(fit, { scanMethod: rx[sd].scanMethod, soleOnly: !!A.state.feet[sd]?.align?.soleOnly, archH: A.footModel(sd)?.archH, otherArchH: sides.length > 1 ? A.footModel(sd === 'L' ? 'R' : 'L')?.archH : null, conditions: [...A.state.conditions] }); sug[sd] = { ...s, at: new Date().toISOString() };
      rx[sd] = normRx({ ...s.rx, scanMethod: rx[sd].scanMethod || s.rx.scanMethod }); }
  };
  const save = go => {
    read();
    const patch = { label: { ...lbl }, rx: JSON.parse(JSON.stringify(rx)), rxSavedAt: new Date().toISOString(), rxBy: who() };
    if (Object.keys(sug).length) patch.rxSuggested = sug;
    if (!wfOf(o).clinician) patch.clinician = who();
    let r = saveWf(c, o, patch);
    // 10: log the clinician's final choice next to the suggestion (for tuning the rules)
    for (const sd of Object.keys(sug)) { const d = diffRx(sug[sd].rx, rx[sd]);
      stores.feedback.insert({ id: crypto.randomUUID(), order_no: o.id, customer_id: /^[0-9a-f-]{36}$/i.test(c.id) ? c.id : null, side: sd, suggested: sug[sd].rx, final: rx[sd], diff: d, measured: sug[sd].measured || null, clinician: who(), created_at: new Date().toISOString() }).catch(e => console.warn('rx feedback', e)); }
    if (go) r = moveStage(r.c, r.o, 'validation');
    hideSheet(); A.toast(go ? 'Prescription saved → Validation' : 'Prescription saved'); done?.();
  };
  draw();
}

/* =============== 3 + 4. 3D validation with the total-contact check =============== */
const V = { el: null, viewer: null, key: null, imported: {}, opts: {}, showInsole: true, res: null, showLabel: true, engine: {}, showEngine: true };
function viewerFor(ctx, host) {
  V.el ||= Object.assign(document.createElement('div'), { className: 'viewer pd-viewer', innerHTML: '<div class="viewer-hint">Foot coloured by distance to the insole · drag to rotate</div>' });
  host.appendChild(V.el); V.viewer ||= new ctx.A.Viewer(V.el, { free: true }); V.viewer.resize(); if (V.viewer.shadow) V.viewer.shadow.visible = false; return V.viewer;
}
export function computeContact(ctx, c, o, side, opts = {}) {
  const A = ctx.A, fv = A.fitFor(side); if (!fv) return null;
  const w = wfOf(o), rxs = w.rx?.[side] || null, spec = A.currentSpec(side);
  const geo = V.imported[o.id + side]?.geometry || fv.geo;
  const o2 = { rx: rxs, params: spec.params, scanMethod: opts.scanMethod ?? rxs?.scanMethod ?? 'unknown', soft: opts.soft ?? true, st: opts.st, includeToes: !!opts.includeToes };
  return { res: contactCheck(fv.md, geo, o2), fv, geo, spec };
}
export function renderValidate(body, ctx) {
  const A = ctx.A;
  if (!ctx.sel) {
    const rows = ctx.A.crmAll().flatMap(c => (c.orders || []).map(o => ({ c, o }))).filter(({ o }) => ['validation', 'order_form'].includes(wfOf(o).stage)).sort((a, b) => new Date(b.o.date) - new Date(a.o.date));
    body.innerHTML = '<div class="card"><h3>Validation queue</h3><p class="tiny muted">Pick an order to check the total contact and approve it before printing.</p>' + (rows.length ? '<div class="ord-rows">' + rows.map(({ c, o }) => '<div class="ord-row pd-pick" data-cid="' + esc(c.id) + '" data-oid="' + esc(o.id) + '"><div class="ord-main"><b>' + esc(c.name) + '</b> <small class="muted">' + esc(o.id) + '</small><br><small>' + esc(o.product) + ' · ' + stageName(wfOf(o).stage) + (wfOf(o).rx ? ' · prescription ✓' : ' · no prescription') + '</small></div><button class="btn primary">Open ▶</button></div>').join('') + '</div>' : '<p class="muted">No orders waiting.</p>') + '</div>';
    $$('.pd-pick').forEach(el => el.onclick = () => { ctx.sel = { cid: el.dataset.cid, oid: el.dataset.oid }; render(); });
    return;
  }
  const { c, o } = find(ctx.sel.cid, ctx.sel.oid); if (!o) { ctx.sel = null; return renderValidate(body, ctx); }
  const scrollY = window.scrollY; setTimeout(() => { if (V.keepScroll) window.scrollTo(0, scrollY); V.keepScroll = false; }, 0);
  const w = wfOf(o), sides = (o.sides?.length ? o.sides : Object.keys(c.feet || {})).filter(s => c.feet?.[s]);
  if (!sides.length) { body.innerHTML = '<div class="card"><b>' + esc(c.name) + ' has no saved scan.</b><p class="muted">Add a scan on the customer card first.</p><button class="btn ghost" id="vBack">← Queue</button></div>'; $('#vBack').onclick = () => { ctx.sel = null; render(); }; return; }
  const key = c.id + '|' + o.id + '|' + JSON.stringify(w.rx || null) + '|' + (c.updatedAt || '');
  if (V.key !== key) { loadOrderSession(c, o); V.key = key; V.side = sides.includes(V.side) ? V.side : sides[0]; }
  const side = V.side, rxs = w.rx?.[side];
  V.opts.scanMethod ??= rxs?.scanMethod || 'unknown';
  let out = null, err = null; try { out = computeContact(ctx, c, o, side, V.opts); } catch (e) { err = e; console.warn(e); }
  const q = ctx.queue, qi = q ? q.findIndex(x => x.cid === c.id && x.oid === o.id) : -1;
  body.innerHTML = '<div class="row-between pd-vhead"><div><b>' + esc(c.name) + '</b> · ' + esc(o.id) + ' · ' + esc(o.product) + ' <span class="tag">' + stageName(w.stage) + '</span>' + (w.validation?.status === 'approved' ? ' <span class="tag fit-pass">Approved</span>' : w.validation?.status === 'revision' ? ' <span class="tag fit-fail">Revision requested</span>' : '') + '</div><div>' + (q ? '<small class="muted">Queue ' + (qi + 1) + ' / ' + q.length + '</small> ' : '') + '<button class="btn ghost small-btn" id="vBack">← Queue</button></div></div>' +
    '<div class="seg small" id="vSide">' + sides.map(s => '<button class="seg-btn ' + (s === side ? 'active' : '') + '" data-s="' + s + '">' + sideName(s) + ' foot</button>').join('') + '</div>' +
    (!out ? '<div class="card"><b>Total-contact check not available</b><p class="muted">' + esc(err ? err.message : 'This product has no insole surface to compare (or the scan is missing).') + '</p></div>' :
    '<div id="vF3dHost"></div>' +
    '<div class="pd-vgrid"><div><div id="vHost"></div><div class="view-presets" id="vViews"><button data-view="bottom">Sole</button><button data-view="inside">Inside</button><button data-view="outside">Outside</button><button data-view="back">Back</button><button data-view="iso">3D</button></div>' +
      '<label class="switch"><input type="checkbox" id="vIns" ' + (V.showInsole ? 'checked' : '') + '> Show insole (translucent)</label>' +
      '<div class="gap-legend pd-legend">' + ['contact', 'gap', 'far', 'press', 'relief', 'intended'].map(k => '<span><i style="background:' + CONTACT_COLORS[k] + '"></i>' + CLASS_LABEL[k] + '</span>').join('') + '</div>' +
      '<div class="card adv-only"><h3>Cross-sections <small class="muted">foot line vs insole line</small></h3><div class="pd-secs">' + sectionDefs(out.res.md).map(s => '<div><canvas id="vSec_' + s.id + '" width="420" height="150"></canvas><small id="vSecT_' + s.id + '" class="muted"></small></div>').join('') + '</div></div></div>' +
      '<div><div class="card pd-score"><div class="pd-big pd-' + out.res.verdict.toLowerCase() + '">' + out.res.score + '<small>%</small></div><div><b>Total contact · ' + out.res.verdict + '</b><div class="pd-bar">' + ['contact', 'gap', 'far', 'press'].map(k => '<i style="width:' + out.res.breakdown[k] + '%;background:' + CONTACT_COLORS[k] + '" title="' + CLASS_LABEL[k] + ' ' + out.res.breakdown[k] + '%"></i>').join('') + '</div><small class="muted">' + out.res.scored + ' points scored (2 mm grid' + (out.res.opts.includeToes ? ', forefoot + toes included' : ', heel → met heads') + '). ' + (V.imported[o.id + side] ? '<b>Imported STL</b> · ' : '') + 'Placement: ' + out.res.placement.offsetMm + ' mm, tilt ' + out.res.placement.tiltX + '° / ' + out.res.placement.tiltZ + '°</small></div></div>' +
      '<div class="card pd-warns adv-hide"><p class="wz-verdict wz-' + plainVerdict(out.res.score).cls + '">' + plainVerdict(out.res.score).text + '</p>' + (plainWarnings(out.res).map(x => '<p class="wz-warn wz-' + x.level + '">⚠ ' + esc(x.text) + '</p>').join('') || '<p class="wz-okline">✓ Heel and arch touching</p>') + '</div>' +
      (out.res.warnings.length ? '<div class="card pd-warns adv-only">' + out.res.warnings.map(x => '<p class="pd-w pd-w-' + x.level + '">⚠ ' + esc(x.text) + '</p>').join('') + '</div>' : '<div class="card pd-warns adv-only"><p class="pd-w pd-w-ok">✓ Heel and arch are in contact.</p></div>') +
      '<div class="adv-only">' + editCard(ctx, c, o, side, out) + '</div>' + labelCard(ctx, c, o, side, out) + '<div class="adv-only">' + engineCard(ctx, c, o, side, out) + '</div>' +
      '<div class="card adv-only"><table class="params pd-regions"><tr><td><b>Region</b></td><td><b>Contact · gap · >3 · press</b></td></tr>' + Object.values(out.res.regions).filter(r => r.cells).map(r => '<tr><td>' + r.name + (r.info && !out.res.opts.includeToes ? ' <small class="muted">(info, not in the score)</small>' : '') + '</td><td>' + r.contact + '% · ' + r.gap + '% · ' + r.far + '% · ' + r.press + '%<br><small class="muted">mean ' + r.meanGap + ' mm</small></td></tr>').join('') + '</table>' +
        (out.res.reliefs.length ? '<p class="tiny muted">Excluded (intentional reliefs): ' + out.res.reliefs.map(esc).join(', ') + '</p>' : '') + (out.res.intended.length ? '<p class="tiny muted">Intended pressure allowed under: ' + out.res.intended.map(esc).join(', ') + '</p>' : '') + '</div>' +
      '<div class="card adv-only"><h3>Soft-tissue correction</h3><label class="field">Scan method<select id="vScan">' + SCAN_METHODS.map(m => '<option value="' + m[0] + '" ' + (V.opts.scanMethod === m[0] ? 'selected' : '') + '>' + m[1] + '</option>').join('') + '</select></label>' +
        '<label class="switch"><input type="checkbox" id="vSoft" ' + (V.opts.soft !== false ? 'checked' : '') + '> Simulate weight-bearing (factor ' + (V.opts.soft === false ? 0 : scanMethodFactor(V.opts.scanMethod)) + ')</label>' +
        '<div class="pd-g4">' + [['heel', 'Heel pad'], ['met', 'Met pad'], ['lateral', 'Lateral'], ['archDrop', 'Arch drop']].map(([k, n]) => '<label class="field">' + n + '<span class="pd-unit"><input type="number" step=".5" data-st="' + k + '" value="' + ((V.opts.st || SOFT_TISSUE_DEFAULT)[k]) + '"><i>mm</i></span></label>').join('') + '</div>' +
        '<label class="switch"><input type="checkbox" id="vToes" ' + (V.opts.includeToes ? 'checked' : '') + '> Score the forefoot + toes too</label><p class="tiny muted">NWB scans are lowered where the sole flattens under body weight (heel fat pad, met fat pad, lateral column, medial arch drop) before measuring. Values are typical adult numbers – adjust for the patient.</p></div>' +
      '<div class="card"><h3>Contact map</h3><canvas id="vMap" width="260" height="470" class="fit-canvas"></canvas></div></div></div>') +
    '<div class="card pd-vact"><label class="field">Validation notes<textarea id="vNotes" rows="2" placeholder="What to change (for a revision) or remarks">' + esc(w.validation?.notes || '') + '</textarea></label><div class="pd-actions">' +
      '<button class="btn primary big" id="vApprove" ' + (orderEngineBlock(o) ? 'disabled aria-disabled="true"' : '') + '>✓ Approve</button>' + (orderEngineBlock(o) ? '<p class="small" role="status">' + esc(orderEngineBlock(o)) + '</p>' : '') + '<button class="btn ghost big pd-red" id="vRevise">✎ Request revision</button><button class="btn ghost big adv-only" id="vRx">Edit prescription</button><button class="btn ghost big adv-only" id="vRegen">⟳ Regenerate print files & resubmit</button>' +
      '<button class="btn ghost big adv-only" id="vStl">⬇ STL (' + sideName(side) + ')</button><label class="btn ghost big pd-file adv-only">⬆ Import edited STL<input type="file" id="vImp" accept=".stl,model/stl,*/*" hidden></label>' + (V.imported[o.id + side] ? '<button class="btn ghost big" id="vImpClr">✕ Use generated insole</button>' : '') + '<button class="btn ghost big" id="vRep">📄 Customer report</button></div></div>';
  $('#vBack').onclick = () => { ctx.sel = null; ctx.queue = null; render(); };
  $$('#vSide button').forEach(b => b.onclick = () => { V.side = b.dataset.s; render(); });
  if (out) {
    V.res = out.res;
    const vw = viewerFor(ctx, $('#vHost')), grp = new THREE.Group(), md = out.res.md;
    const footGeo = A.state.uploaded?.[side]?.geometry ? colorFootMesh(A.state.uploaded[side].geometry, out.res) : plantarSheet(out.res);
    const ev = V.showEngine && V.engine[o.id + side]?.foot?.geometry ? V.engine[o.id + side] : null; // engine heatmap on the real scan mesh
    const foot = new THREE.Mesh(ev ? ev.foot.geometry : footGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, side: THREE.DoubleSide }));
    if (!ev && A.state.uploaded?.[side]?.geometry) { const { a, b, cz, x0, z0 } = out.res.placement; foot.applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, b, 1, cz, a - b * x0 - cz * z0, 0, 0, 1, 0, 0, 0, 0, 1)); }
    grp.add(foot);
    if (V.showInsole) { const ins = new THREE.Mesh(out.geo, new THREE.MeshStandardMaterial({ color: 0x3aa0ff, transparent: true, opacity: .28, depthWrite: false, side: THREE.DoubleSide })); grp.add(ins); }
    if (V.showLabel && out.plan) { try { grp.add(label3D(md, out.plan, out.geo)); } catch (e) { console.warn('label preview', e); } }
    const keep = V.keep && !!vw.obj; vw.set(grp, keep); vw.medialX = md.medialX; if (!keep) setTimeout(() => vw.view('bottom', false, md.medialX), 30); V.keep = false;
    $$('#vViews button').forEach(b => b.onclick = () => vw.view(b.dataset.view, true, md.medialX));
    V.mapT = drawContactMap($('#vMap'), out.res); drawReliefs(out.res);
    bindEdit(ctx, c, o, side, out);
    for (const s of sectionDefs(md)) { const st = drawSection($('#vSec_' + s.id), out.res, s); $('#vSecT_' + s.id).textContent = st ? s.name + ': ' + (st.contactPct ?? '–') + '% in contact, max gap ' + (st.maxGap ?? '–') + ' mm' : ''; }
    $('#vIns').onchange = e => { V.showInsole = e.target.checked; render(); };
    $('#vScan').onchange = e => { V.opts.scanMethod = e.target.value; render(); };
    $('#vSoft').onchange = e => { V.opts.soft = e.target.checked; render(); };
    $('#vToes').onchange = e => { V.opts.includeToes = e.target.checked; render(); };
    $$('[data-st]').forEach(i => i.onchange = () => { V.opts.st = { ...(V.opts.st || SOFT_TISSUE_DEFAULT), [i.dataset.st]: +i.value || 0 }; render(); });
  }
  const notes = () => $('#vNotes').value.trim();
  $('#vApprove').onclick = () => {
    const block = orderEngineBlock(o);
    if (block) { A.toast(block,4500); return; }
    const contact = {}; for (const s of sides) { try { const r = computeContact(ctx, c, o, s, V.opts)?.res; if (r) contact[s] = { score: r.score, verdict: r.verdict, regions: Object.fromEntries(Object.entries(r.regions).map(([k, v]) => [k, { contact: v.contact, meanGap: v.meanGap }])), warnings: r.warnings.map(x => x.text), soft: r.soft.factor, scanMethod: r.soft.scanMethod, imported: !!V.imported[o.id + s] }; } catch (e) { console.warn(e); } }
    const bad = Object.entries(contact).filter(([, v]) => v.verdict === 'FAIL'); if (bad.length && !confirm('Total contact FAIL on the ' + bad.map(([s]) => sideName(s).toLowerCase()).join(' + ') + ' foot. Approve anyway?')) return;
    let r = saveWf(c, o, { validation: { status: 'approved', at: new Date().toISOString(), by: who(), notes: notes() }, contact });
    if (['order_form', 'validation'].includes(wfOf(r.o).stage)) r = moveStage(r.c, r.o, 'manufacture', 'approved');
    if (r?.blocked) { A.toast(r.blocked,4500); return; }
    A.toast(o.id + ' approved → Manufacture'); nextInQueue(ctx);
  };
  $('#vRevise').onclick = () => { const n = notes(); if (!n) { A.toast('Write what should change in the notes'); $('#vNotes').focus(); return; }
    let r = saveWf(c, o, { validation: { status: 'revision', at: new Date().toISOString(), by: who(), notes: n }, revisions: (w.revisions || 0) + 1 });
    if (wfOf(r.o).stage !== 'order_form') moveStage(r.c, r.o, 'order_form', 'revision: ' + n); A.toast('Revision requested – back to Order form'); nextInQueue(ctx); };
  $('#vRx').onclick = () => openRxForm(ctx, c, o, () => { V.key = null; render(); });
  $('#vRegen').onclick = () => regenerate(ctx, c, o);
  $('#vStl').onclick = () => { const s = A.buildStl(side, o.id); A.download(s.name, s.data, 'model/stl'); A.toast('Edit it in your CAD tool, then use “Import edited STL” to re-check.', 4000); };
  $('#vImp').onchange = async e => { const f = e.target.files?.[0]; if (!f || !out) return; try { A.toast('Placing the edited insole on the scan…'); const buf = await f.arrayBuffer(); let g = new A.STLLoader().parse(buf); let lastFrame = null; try { lastFrame = A.buildStl(side, o.id).info.printFrame; } catch {} const reg = placeImported(g, out.res.md, { buf, side, lastFrame }); V.imported[o.id + side] = { geometry: reg.geometry, info: reg.info, name: f.name }; A.toast('Imported ' + f.name + (reg.info.mirrored ? ' (mirrored)' : '') + ' · placed by ' + reg.info.method, 4000); render(); } catch (er) { A.toast('Could not read the STL: ' + er.message, 4000); } };
  $('#vImpClr') && ($('#vImpClr').onclick = () => { delete V.imported[o.id + side]; render(); });
  $('#vRep').onclick = () => reportSheet(ctx, c, o);
  bindLabelEngine(ctx, c, o, side, out);
  if ($('#vF3dHost') && out) { $('#vF3dHost').innerHTML = panelHtml(sides, 'vF3d'); mountFit3D($('#vF3d'), { A, sides: [side], contact: { [side]: out.res }, customer: c, order: { ...o, wf: wfOf(o) } }); } // v15.7
}
function nextInQueue(ctx) { const q = ctx.queue; if (q) { const i = q.findIndex(x => x.cid === ctx.sel.cid && x.oid === ctx.sel.oid); ctx.sel = q[i + 1] || null; if (!ctx.sel) { ctx.queue = null; ctx.A.toast('Validation queue done ✓'); } } else ctx.sel = null; V.key = null; render(); }
function regenerate(ctx, c, o) {
  const A = ctx.A; loadOrderSession(c, o);
  const sides = (o.sides?.length ? o.sides : Object.keys(A.state.feet)).filter(s => A.state.feet[s]);
  const stls = sides.map(sd => A.buildStl(sd, o.id)), spec = { ...A.buildSpec(o.id, stls.map(x => x.info)), customer: { id: c.id, name: c.name, phone: c.phone }, prescription: wfOf(o).rx || null, regenerated: new Date().toISOString() };
  stls.forEach((x, i) => setTimeout(() => A.download(x.name, x.data, 'model/stl'), 350 * i));
  const r = saveWf(c, o, { filesAt: new Date().toISOString(), fileVersion: (wfOf(o).fileVersion || 1) + 1, validation: { ...(wfOf(o).validation || {}), status: wfOf(o).validation?.status === 'approved' ? 'approved' : 'resubmitted' } });
  if (wfOf(r.o).stage === 'order_form') moveStage(r.c, r.o, 'validation', 'resubmitted');
  if (A.cloudOn()) A.cloudJob('files', () => insertOrderCloud(r.c, r.o, spec, stls));
  A.toast('Print files rebuilt from the prescription (' + stls.length + ')' + (A.cloudOn() ? ' and uploaded' : ''), 4000); V.key = null; render();
}

/* =============== 9. customer PDF report =============== */
let libP = null;
const loadPdf = () => window.jspdf?.jsPDF ? Promise.resolve(window.jspdf.jsPDF) : (libP ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jspdf.umd.min.js'; s.onload = () => res(window.jspdf.jsPDF); s.onerror = () => { libP = null; rej(new Error('PDF library could not be loaded')); }; document.head.appendChild(s); }));
export { loadPdf };
function snapshot3D(obj, view = 'inside', medialX = -1, w = 640, h = 400) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(w, h, false); r.setPixelRatio(1);
  const sc = new THREE.Scene(); sc.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.2)); const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(200, 400, 300); sc.add(dl); sc.add(obj);
  const bb = new THREE.Box3().setFromObject(obj), c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3()), R0 = Math.max(s.x, s.y, s.z);
  const cam = new THREE.PerspectiveCamera(30, w / h, 1, 5000);
  const dir = view === 'bottom' ? new THREE.Vector3(0, -1, .001) : view === 'top' ? new THREE.Vector3(0, 1, .001) : new THREE.Vector3(medialX * 1, .35, -.25);
  cam.position.copy(c).add(dir.normalize().multiplyScalar(R0 * 2.1)); if (view === 'bottom' || view === 'top') cam.up.set(0, 0, -1); cam.lookAt(c);
  r.render(sc, cam); const url = r.domElement.toDataURL('image/png'); r.dispose(); r.forceContextLoss?.(); return url;
}
// v16.0: plan-view map of the real foot-to-insole gap bands saved on the order (wf.fitMap), light background for printing
function drawBandMap(cv, g) {
  const x = cv.getContext('2d'), w = cv.width, h = cv.height; x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
  const s = Math.min(w / g.nx, h / g.nz), ox = (w - g.nx * s) / 2, oy = (h - g.nz * s) / 2;
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) { const c = g.codes[j * g.nx + i]; if (c === '.') continue; const b = BANDS[+c]; x.fillStyle = 'rgb(' + b.pdf.join(',') + ')'; x.fillRect(ox + i * s, oy + h - oy * 2 - (j + 1) * s, s + 0.5, s + 0.5); }
}
export async function buildCustomerReport(ctx, c, o) {
  const A = ctx.A; loadOrderSession(c, o);
  const w = wfOf(o), sides = (o.sides?.length ? o.sides : Object.keys(A.state.feet)).filter(s => A.state.feet[s]);
  const feet = [];
  for (const s of sides) {
    const f = A.state.feet[s], fit = A.fittingFor(s), spec = A.currentSpec(s);
    let ct = null; try { ct = computeContact(ctx, c, o, s, { scanMethod: w.rx?.[s]?.scanMethod })?.res; } catch (e) { console.warn(e); }
    const map = document.createElement('canvas'); map.width = 300; map.height = 540; const fitR = w.fit?.[s] || null, fitMap = w.fitMap?.[s] || null; // v16.0 real foot-to-insole gap
    if (fitMap?.codes) drawBandMap(map, fitMap); else if (ct) drawContactMap(map, ct, { hatch: false });
    let img = null; try { const md = ct?.md || A.footModel(s); const g = A.state.uploaded?.[s]?.geometry; const obj = g ? A.heightColored(g) : A.buildFoot({ L: f.length, W: f.width, archType: A.archOf(s), side: s, peak: f.peakForefootPressure }); img = snapshot3D(obj, 'inside', md?.medialX ?? (s === 'L' ? 1 : -1)); } catch (e) { console.warn('snapshot', e); }
    let sole = null; try { if (ct) sole = snapshot3D(new THREE.Mesh(plantarSheet(ct), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide })), 'bottom', ct.md.medialX, 360, 560); } catch (e) { console.warn(e); }
    const corr = (fit?.corrections || []).filter(x => x.kind === 'bool' ? (fit.over?.[x.id] ?? x.value) : +(spec.fitting?.over?.[x.id] ?? x.value) > 0 && x.id !== 'archFill').map(x => ({ label: x.label, value: x.kind === 'bool' ? '' : (spec.fitting?.over?.[x.id] ?? x.value) + (x.unit === '°' ? '°' : x.unit ? ' ' + x.unit : ''), reason: x.reason }));
    feet.push({ side: s, f, m: fit?.measurements, ct, fitR, map: (ct || fitMap?.codes) ? map.toDataURL('image/png') : null, img, sole, corr, rxApplied: spec.rxApplied || [], rx: rxSummary(w.rx?.[s]) });
  }
  const jsPDF = await loadPdf(), F = (await import('./vendor/fonts/receipt-fonts.js')).default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true }); doc.addFileToVFS('fx-r.ttf', F.regular); doc.addFont('fx-r.ttf', 'FX', 'normal'); doc.addFileToVFS('fx-b.ttf', F.bold); doc.addFont('fx-b.ttf', 'FX', 'bold');
  const W = 210, M = 14, Rr = W - M, blue = [0, 153, 255], navy = [18, 17, 71], ink = [22, 35, 39], grey = [110, 120, 128];
  const font = (st = 'normal', size = 10, col = ink) => { doc.setFont('FX', st); doc.setFontSize(size); doc.setTextColor(...col); };
  const L = A.logoData(); let y = 0, page = 1;
  const header = () => { doc.setFillColor(...navy); doc.rect(0, 0, W, 26, 'F'); doc.setFillColor(...blue); doc.rect(0, 26, W, 1.6, 'F'); if (L.logo) { doc.setFillColor(255, 255, 255); doc.roundedRect(M - 2, 6, 14 * (L.logoAspect || 3.5) + 4, 14, 2, 2, 'F'); try { doc.addImage(L.logo, 'PNG', M, 7, 12 * (L.logoAspect || 3.5), 12); } catch { } } font('bold', 15, [255, 255, 255]); doc.text('Your foot & insole report', Rr, 14, { align: 'right' }); font('normal', 8.5, [200, 215, 235]); doc.text('Custom 3D-printed orthotics · Fixifoot Philippines', Rr, 20, { align: 'right' }); y = 36; };
  const footer = () => { font('normal', 7.4, grey); doc.text('Comfort product, not a medical device. Prescription reviewed by Fixifoot staff' + (w.validation?.by ? ' (' + w.validation.by + ')' : '') + '. If you have diabetes or pain, see your podiatrist.', M, 289); doc.text('Page ' + page, Rr, 289, { align: 'right' }); };
  const need = h => { if (y + h > 280) { footer(); doc.addPage(); page++; header(); } };
  header();
  const meta = [['Customer', c.name || '–'], ['Order', o.id], ['Date', dShort(o.date)], ['Product', o.product + ' · ' + sides.map(sideName).join(' + ')], ['Branch', branchName(w.branch)]];
  meta.forEach(([k, v], i) => { const col = i % 2, X = M + col * 92; if (col === 0 && i) y += 6; font('normal', 8.5, grey); doc.text(k, X, y); font('bold', 9.5); doc.text(String(v), X + 20, y); }); y += 10;
  for (const ft of feet) {
    need(110); doc.setFillColor(236, 245, 255); doc.roundedRect(M, y - 5, Rr - M, 9, 2, 2, 'F'); font('bold', 12, navy); doc.text(sideName(ft.side) + ' foot', M + 3, y + 1.2);
    if (ft.fitR) { const fm = ft.fitR.fitMatch; font('bold', 10, fm >= 75 ? [31, 160, 100] : fm >= 55 ? [196, 140, 18] : [205, 50, 65]); doc.text('Fit match ' + fm + '%', Rr - 3, y + 1.2, { align: 'right' }); }
    else if (ft.ct) { font('bold', 10, ft.ct.verdict === 'PASS' ? [39, 174, 96] : ft.ct.verdict === 'REVIEW' ? [196, 106, 18] : [192, 57, 43]); doc.text('Total contact ' + ft.ct.score + '%', Rr - 3, y + 1.2, { align: 'right' }); }
    y += 9; const top = y;
    if (ft.img) try { doc.addImage(ft.img, 'PNG', M, y, 80, 50); } catch { }
    if (ft.sole) try { doc.addImage(ft.sole, 'PNG', M + 82, y, 32, 50); } catch { }
    if (ft.map) try { doc.addImage(ft.map, 'PNG', M + 116, y, 28, 50); } catch { }
    font('normal', 7, grey); doc.text('Your 3D foot scan', M, y + 53); doc.text('Sole on the insole', M + 82, y + 53); doc.text(ft.fitR ? 'Fit map (real gap)' : 'Contact map', M + 116, y + 53);
    // legend
    let ly = y + 2; if (ft.fitR) { for (const b of BANDS) { doc.setFillColor(...b.pdf); doc.rect(M + 147, ly - 2.4, 3, 3, 'F'); font('normal', 7.4); doc.text(b.label + ' (' + b.range + ')', M + 151.5, ly); ly += 4.6; } ly += 2; for (const z of ft.fitR.zones || []) { font('normal', 7.6, grey); doc.text(z.name, M + 147, ly); font('bold', 7.8); doc.text(z.mm.toFixed(1) + ' mm', Rr, ly, { align: 'right' }); ly += 4.4; } } else for (const [k, t] of [['contact', 'Touching (0–1 mm)'], ['gap', 'Small gap (1–3 mm)'], ['far', 'Gap over 3 mm'], ['press', 'Firm pressure'], ['relief', 'Planned relief']]) { const col = CONTACT_COLORS[k]; doc.setFillColor(parseInt(col.slice(1, 3), 16), parseInt(col.slice(3, 5), 16), parseInt(col.slice(5, 7), 16)); doc.rect(M + 147, ly - 2.4, 3, 3, 'F'); font('normal', 7.4); doc.text(t, M + 151.5, ly); ly += 4.6; }
    if (ft.ct && !ft.fitR) { ly += 2; for (const r of ['heel', 'arch', 'met']) { const g = ft.ct.regions[r]; if (!g?.cells) continue; font('normal', 7.6, grey); doc.text(g.name, M + 147, ly); font('bold', 7.8); doc.text(g.contact + '%', Rr, ly, { align: 'right' }); ly += 4.4; } }
    y = top + 58;
    const m = ft.m || {}; font('bold', 10, navy); doc.text('What we measured', M, y); y += 5;
    const rows = [['Foot length', (m.lengthMm || ft.f.length) + ' mm (EU ' + Math.round(((m.lengthMm || ft.f.length) / 10 + 1.5) * 1.5) + ')'], ['Ball width', (m.ballWidthMm || ft.f.width) + ' mm'], ['Arch type', (m.archType || ft.f.archType || '–') + (m.archHeightMm != null ? ' · arch ' + m.archHeightMm + ' mm' : '')], ['Heel alignment', m.rearfootDeg != null ? m.rearfootDeg + '° ' + (m.rearfootDeg > 4 ? '(rolls inward)' : m.rearfootDeg < -2 ? '(rolls outward)' : '(normal range)') : '–']];
    for (const [k, v] of rows) { font('normal', 8.6, grey); doc.text(k, M + 2, y); font('normal', 8.8); doc.text(String(v), M + 40, y); y += 4.6; }
    y += 2; need(16); font('bold', 10, navy); doc.text('What we built into your insole – and why', M, y); y += 5;
    const engCup = w.engineMeta?.[ft.side]?.heel_cup_depth_mm; // v15.9: heel cup actually used by the engine (effective_params.heel_cup_depth_mm)
    const fixCup = x => engCup != null && /^heel cup/i.test(x.label || '') ? { ...x, label: 'Heel cup ' + (+(+engCup).toFixed(1)) + ' mm' } : x;
    const items = ft.corr.length || ft.rxApplied.length ? [...ft.rxApplied.map(x => fixCup({ label: x.label, value: '', reason: 'Prescribed by your clinician.' })),
 ...ft.corr.filter(x => !ft.rxApplied.some(r => r.label.toLowerCase().startsWith(x.label.toLowerCase().split(' ')[0]))).map(fixCup)] : [{ label: 'Total contact shape', value: '', reason: 'The top of the insole follows your scanned sole so the load is spread evenly.' }];
    for (const it of items) { const t = doc.splitTextToSize(it.reason || '', Rr - M - 66); need(t.length * 3.8 + 3); font('bold', 8.6); doc.text(doc.splitTextToSize(it.label + (it.value ? ' – ' + it.value : ''), 58), M + 2, y); font('normal', 8.2, grey); doc.text(t, M + 64, y); y += Math.max(t.length * 3.8, 4) + 2; }
    y += 4;
  }
  { const em = w.engineMeta || {}, it = w.intake || null; const sides = ['L', 'R'].filter(sd => em[sd]); // v15.8 intake + engine settings
    if (it || sides.length) { need(24); font('bold', 10, navy); doc.text('Shoe type, support and build', M, y); y += 5;
      const blocks = sides.length ? sides.map(sd => [sd, engineMetaRows(em[sd], it)]) : [[null, engineMetaRows(null, it)]];
      for (const [sd, rows] of blocks) { if (sd && blocks.length > 1) { font('bold', 8.6); doc.text(sd === 'L' ? 'Left' : 'Right', M + 2, y); y += 4.4; }
        for (const [k, v] of rows) { need(6); font('normal', 8.6, grey); doc.text(String(k), M + 2, y); font('normal', 8.8); doc.text(String(v), M + 62, y); y += 4.6; } }
      y += 3; } }
  need(26); doc.setDrawColor(...blue); doc.setLineWidth(.5); doc.line(M, y, Rr, y); y += 6; font('bold', 10, navy); doc.text('Care tips', M, y); y += 5; font('normal', 8.6);
  for (const t of ['Wear them a few hours a day for the first week, then longer.', 'Wipe with a damp cloth; keep away from car dashboards and direct heat.', 'Bring them to any Fixifoot branch for a free check-up or adjustment.']) { doc.text('• ' + t, M + 2, y); y += 4.6; }
  footer();
  const blob = doc.output('blob');
  saveWf(c, o, { reportAt: new Date().toISOString() });
  return { blob, name: 'Fixifoot-report-' + o.id + '.pdf' };
}
export async function reportSheet(ctx, c, o) {
  const A = ctx.A; A.toast('Building the customer report…');
  let rep; try { rep = await buildCustomerReport(ctx, c, o); } catch (e) { console.warn(e); return A.toast('Report failed: ' + e.message, 4500); }
  const first = (c.name || '').split(' ')[0] || 'there';
  const msg = 'Hi ' + first + ', here is your Fixifoot foot & insole report for order ' + o.id + '. Thank you for choosing Fixifoot!';
  A.sheet('<h3>📄 Customer report ready</h3><p class="small muted">' + esc(rep.name) + ' · ' + Math.round(rep.blob.size / 1024) + ' KB. Nothing is sent automatically – choose how to give it to the customer.</p>' +
    '<div class="pd-actions"><button class="btn primary big" id="rpDl">⬇ Download / open</button>' + (navigator.canShare ? '<button class="btn ghost big" id="rpShare">📤 Share (WhatsApp, Viber, Messenger, email…)</button>' : '') +
    (c.email ? '<a class="btn ghost big" id="rpMail" href="mailto:' + esc(c.email) + '?subject=' + encodeURIComponent('Your Fixifoot report – ' + o.id) + '&body=' + encodeURIComponent(msg + '\n\n(The PDF is attached.)\n\nFixifoot Philippines') + '">✉ Email draft to ' + esc(c.email) + '</a>' : '<p class="tiny muted">No email on file – add one on the customer card for an email draft.</p>') +
    (c.phone ? '<a class="btn ghost big" href="sms:' + esc(String(c.phone).replace(/[^\d+]/g, '')) + '?body=' + encodeURIComponent(msg) + '">💬 SMS text (attach the PDF in your messaging app)</a>' : '') + '</div><p class="tiny muted">The email draft opens in the device’s mail app; attach the downloaded PDF before sending.</p>');
  wide(false);
  $('#rpDl').onclick = () => A.downloadBlob(rep.blob, rep.name);
  $('#rpShare') && ($('#rpShare').onclick = async () => { const file = new File([rep.blob], rep.name, { type: 'application/pdf' }); if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Fixifoot report', text: msg }); saveWf(c, o, { reportSharedAt: new Date().toISOString() }); } catch (e) { if (e.name !== 'AbortError') A.toast('Share failed: ' + e.message); } } else A.downloadBlob(rep.blob, rep.name); });
}

/* =============== 12. manual on-screen insole editing (live heat map, version history, drives the print STL) =============== */
const r1 = v => Math.round(v * 10) / 10;
function baseEdit(out) { const p = out.spec.params; return { archBoost: r1(p.archBoost || 0), heelCupDepth: r1(p.heelCupDepth || 12), rearfootDeg: r1((p.medialPost || 0) - (p.lateralWedge || 0)), forefootDeg: r1((p.forefootVarusDeg || 0) - (p.forefootValgusDeg || 0)), metPad: { on: !!p.metPad, heightMm: r1(p.metPadMm || 4.5), offsetMm: r1(p.metPadShiftMm || 0) }, reliefs: (p.customReliefs || []).map(z => ({ ...z })) }; }
const curEdit = (ctx, o, side, out) => JSON.parse(JSON.stringify(ctx.A.state.edit?.[side] || wfOf(o).edit?.[side] || baseEdit(out)));
function editCard(ctx, c, o, side, out) {
  const e = curEdit(ctx, o, side, out), vers = wfOf(o).editVersions?.[side] || [], edited = !!wfOf(o).edit?.[side];
  const sl = (k, label, val, min, max, step, unit) => '<label class="field pd-sl">' + label + ' <b id="edv_' + k + '">' + val + ' ' + unit + '</b><input type="range" data-ed="' + k + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '"></label>';
  return '<div class="card pd-edit"><div class="row-between"><h3 style="margin:0">✋ Edit insole <small class="muted">live</small></h3>' + (edited ? '<span class="tag">edited · v' + vers.length + '</span>' : '<span class="tag">engine + prescription</span>') + '</div>' +
    '<p class="tiny muted">Each change rebuilds the 3D insole and the contact map. Every change is kept as a version; the final one is saved with the order and drives the regenerated print STL.</p>' +
    sl('archBoost', 'Arch height (extra)', e.archBoost, 0, 10, .5, 'mm') + sl('heelCupDepth', 'Heel cup depth', e.heelCupDepth, 6, 24, .5, 'mm') +
    sl('rearfootDeg', 'Rearfoot post (+ medial / − lateral)', e.rearfootDeg, -8, 8, .5, '°') + sl('forefootDeg', 'Forefoot post (+ varus / − valgus)', e.forefootDeg, -8, 8, .5, '°') +
    '<label class="pd-chk"><input type="checkbox" id="edPad" ' + (e.metPad.on ? 'checked' : '') + '> Metatarsal pad</label>' + (e.metPad.on ? sl('padH', 'Pad height', e.metPad.heightMm, 1, 9, .5, 'mm') + sl('padO', 'Pad position (+ towards toes)', e.metPad.offsetMm, -12, 12, 1, 'mm') : '') +
    '<div class="pd-relbar"><b class="small">Relief zones</b> <label class="small">depth <input type="number" id="edRelDepth" step=".5" min=".5" max="6" value="' + (V.relDepth || 2) + '" style="width:70px"> mm</label><button class="btn ghost small-btn ' + (V.draw ? 'on' : '') + '" id="edDraw">' + (V.draw ? '✏ Drawing… drag on the contact map' : '✏ Draw on the contact map') + '</button></div>' +
    (e.reliefs.length ? e.reliefs.map((z, i) => '<div class="pd-qi"><span>Zone ' + (i + 1) + ' · ' + z.depth + ' mm · ' + Math.round(z.u * 100) + '% from heel</span><button class="btn ghost small-btn" data-delrel="' + i + '">✕</button></div>').join('') : '<p class="tiny muted">None. Draw an area (e.g. under a painful spot) to sink the insole there.</p>') +
    '<div class="pd-actions"><button class="btn ghost small-btn" id="edUndo" ' + (vers.length ? '' : 'disabled') + '>↶ Undo</button><button class="btn ghost small-btn" id="edReset" ' + (edited ? '' : 'disabled') + '>Reset to engine + prescription</button></div>' +
    (vers.length ? '<details><summary class="small"><b>Version history (' + vers.length + ')</b></summary>' + vers.slice().reverse().map((v, ri) => { const i = vers.length - 1 - ri; return '<div class="pd-qi"><span>v' + (i + 1) + ' · ' + dTime(v.at) + ' · ' + esc(v.by || '') + ' · ' + esc(v.what || '') + (v.score != null ? ' · contact ' + v.score + '%' : '') + '</span>' + (i < vers.length - 1 ? '<button class="btn ghost small-btn" data-restore="' + i + '">Restore</button>' : '<small class="muted">current</small>') + '</div>'; }).join('') + '</details>' : '') + '</div>';
}
function commitEdit(ctx, c, o, side, e, what) {
  const A = ctx.A; A.state.edit = { ...(A.state.edit || {}), [side]: e };
  let score = null; try { score = computeContact(ctx, c, o, side, V.opts)?.res?.score ?? null; } catch (er) { console.warn(er); }
  const w = wfOf(o), vers = { ...(w.editVersions || {}) }; vers[side] = [...(vers[side] || []), { at: new Date().toISOString(), by: who(), what, edit: e, score }].slice(-60);
  saveWf(c, o, { edit: { ...(w.edit || {}), [side]: e }, editVersions: vers, editedAt: new Date().toISOString() });
  V.keep = true; V.keepScroll = true; render();
}
function bindEdit(ctx, c, o, side, out) {
  const A = ctx.A, e = curEdit(ctx, o, side, out), NAMES = { archBoost: 'arch', heelCupDepth: 'heel cup', rearfootDeg: 'rearfoot post', forefootDeg: 'forefoot post', padH: 'pad height', padO: 'pad position' };
  $$('[data-ed]').forEach(inp => { const k = inp.dataset.ed, unit = /Deg/.test(k) ? '°' : 'mm';
    inp.oninput = () => { $('#edv_' + k).textContent = inp.value + ' ' + unit; };
    inp.onchange = () => { const v = +inp.value; if (k === 'padH') e.metPad.heightMm = v; else if (k === 'padO') e.metPad.offsetMm = v; else e[k] = v; commitEdit(ctx, c, o, side, e, NAMES[k] + ' ' + v + ' ' + unit); }; });
  $('#edPad') && ($('#edPad').onchange = ev => { e.metPad.on = ev.target.checked; commitEdit(ctx, c, o, side, e, 'met pad ' + (e.metPad.on ? 'on' : 'off')); });
  $('#edRelDepth') && ($('#edRelDepth').onchange = ev => { V.relDepth = +ev.target.value || 2; });
  $('#edDraw') && ($('#edDraw').onclick = () => { V.draw = !V.draw; V.keep = true; V.keepScroll = true; render(); });
  $$('[data-delrel]').forEach(b => b.onclick = () => { e.reliefs.splice(+b.dataset.delrel, 1); commitEdit(ctx, c, o, side, e, 'relief zone removed'); });
  $('#edUndo') && ($('#edUndo').onclick = () => { const w = wfOf(o), vs = [...(w.editVersions?.[side] || [])]; vs.pop(); const prev = vs[vs.length - 1];
    const edit = { ...(w.edit || {}) }; if (prev) edit[side] = prev.edit; else delete edit[side];
    A.state.edit = { ...(A.state.edit || {}) }; if (prev) A.state.edit[side] = prev.edit; else delete A.state.edit[side];
    saveWf(c, o, { edit, editVersions: { ...(w.editVersions || {}), [side]: vs } }); A.toast(prev ? 'Undone → v' + vs.length : 'Undone → engine + prescription'); V.keep = true; V.keepScroll = true; render(); });
  $('#edReset') && ($('#edReset').onclick = () => { const w = wfOf(o), edit = { ...(w.edit || {}) }; delete edit[side]; if (A.state.edit) delete A.state.edit[side];
    const vers = { ...(w.editVersions || {}) }; vers[side] = [...(vers[side] || []), { at: new Date().toISOString(), by: who(), what: 'reset to engine + prescription', edit: null, score: null }];
    saveWf(c, o, { edit, editVersions: vers }); V.keep = true; V.keepScroll = true; render(); });
  $$('[data-restore]').forEach(b => b.onclick = () => { const v = (wfOf(o).editVersions?.[side] || [])[+b.dataset.restore]; if (v?.edit) commitEdit(ctx, c, o, side, JSON.parse(JSON.stringify(v.edit)), 'restored v' + (+b.dataset.restore + 1)); });
  // draw a relief ellipse on the contact map: press = centre, drag = size
  const cv = $('#vMap'); if (!cv || !V.draw) return; cv.style.touchAction = 'none'; cv.style.cursor = 'crosshair';
  const md = out.res.md, toUS = (px, py) => { const g = V.mapT.toGrid(px, py), r = md.rowAt(g.z), cc = (r.lo + r.hi) / 2, hw = Math.max(4, (r.hi - r.lo) / 2); return { u: md.uOfZ(g.z), sn: md.medialX * (g.x - cc) / hw }; };
  const pt = ev => { const b = cv.getBoundingClientRect(); return [(ev.clientX - b.left) * cv.width / b.width, (ev.clientY - b.top) * cv.height / b.height]; };
  let st = null;
  cv.onpointerdown = ev => { cv.setPointerCapture(ev.pointerId); st = pt(ev); };
  cv.onpointermove = ev => { if (!st) return; const p = pt(ev); drawContactMap(cv, out.res); drawReliefs(out.res); const x = cv.getContext('2d'); x.strokeStyle = '#162327'; x.setLineDash([4, 3]); x.lineWidth = 2; x.beginPath(); x.ellipse(st[0], st[1], Math.max(4, Math.abs(p[0] - st[0])), Math.max(4, Math.abs(p[1] - st[1])), 0, 0, 7); x.stroke(); x.setLineDash([]); };
  cv.onpointerup = ev => { if (!st) return; const p = pt(ev), a = toUS(st[0], st[1]), bx = toUS(p[0], st[1]), by = toUS(st[0], p[1]); st = null;
    const z = { u: +a.u.toFixed(3), sn: +a.sn.toFixed(3), ru: +Math.max(.02, Math.abs(by.u - a.u)).toFixed(3), rs: +Math.max(.08, Math.abs(bx.sn - a.sn)).toFixed(3), depth: V.relDepth || 2 };
    if (a.u < -.05 || a.u > 1.05) return A.toast('Draw inside the foot outline');
    e.reliefs = [...(e.reliefs || []), z]; V.draw = false; commitEdit(ctx, c, o, side, e, 'relief zone ' + z.depth + ' mm'); };
}
function drawReliefs(res) { const cv = $('#vMap'), e = res && V.mapT ? (ctxEdit()) : null; if (!cv || !e) return; const x = cv.getContext('2d'), md = res.md, G = res.grid;
  (e.reliefs || []).forEach((z, i) => { const zc = md.zOfU(z.u), r = md.rowAt(zc), cc = (r.lo + r.hi) / 2, hw = Math.max(4, (r.hi - r.lo) / 2), xc = cc + md.medialX * z.sn * hw;
    const px = V.mapT.ox + (xc - G.x0) * V.mapT.scale, py = V.mapT.oy + (G.nz * G.res - (zc - G.z0)) * V.mapT.scale, ry = z.ru * md.L * V.mapT.scale, rx = z.rs * hw * V.mapT.scale;
    x.strokeStyle = '#7b61ff'; x.lineWidth = 2; x.beginPath(); x.ellipse(px, py, Math.max(3, rx), Math.max(3, ry), 0, 0, 7); x.stroke(); x.fillStyle = '#7b61ff'; x.font = 'bold 11px sans-serif'; x.fillText(String(i + 1), px - 3, py + 4); }); }
const ctxEdit = () => { const s = V.side, A = window.__fixiApp; return A?.state?.edit?.[s] || null; };

/* =============== 13. insole text: preview (approximate decal; the engine debosses it into the print STL) =============== */
function labelCard(ctx, c, o, side, out) {
  const p = labelPlan(out.res.md, c, o, side); out.plan = p; const l = labelOf(o), ew = (wfOf(o).engine?.[side]?.warnings || []).filter(x => /text|textPlace|underside/i.test(x));
  return '<div class="card pd-lbl"><h3>Insole text <small class="muted">underside, under the heel</small></h3><div class="pd-lblrow"><canvas id="vLbl" width="170" height="300"></canvas><div>' +
    p.lines.map(x => '<p class="pd-lblline"><b>' + esc(x.text) + '</b> <small class="muted">' + x.cap + ' mm letters</small></p>').join('') +
    (l.place && l.place !== 'underside-heel' ? '<p class="pd-w pd-w-warn">⚠ Chosen: text on the ' + esc(l.place) + '. The print engine (v1) still puts it on the underside – footbed/side text is coming.</p>' : '') + ew.map(x => '<p class="pd-w pd-w-warn">⚠ Engine: ' + esc(x) + '</p>').join('') +
    (p.dropped ? '<p class="pd-w pd-w-warn">⚠ Name “' + esc(p.dropped) + '” is too long for this heel – shorten it (edit prescription → Insole text).</p>' : '') +
    '<p class="tiny muted">Debossed ' + p.depthMm + ' mm (safe for a 1 mm nozzle: 0.6–1 mm), bold, strokes ≥ ' + p.minStrokeMm + ' mm, auto-fit to ' + p.area.lenMm + ' × ' + p.area.widthMm + ' mm. Customer name: ' + (l.showName ? 'on' : 'off') + '.</p>' +
    '<label class="switch"><input type="checkbox" id="vLblShow" ' + (V.showLabel ? 'checked' : '') + '> Show on the 3D model</label> <button class="btn ghost small-btn" id="vLblSole">View underside</button> <button class="btn ghost small-btn" id="vLblEdit">Edit text</button></div></div></div>';
}
/* =============== engine adapter UI (Python Fixifoot engine) =============== */
function engineCard(ctx, c, o, side, out) {
  const e = wfOf(o).engine?.[side], url = engineUrl();
  return '<div class="card pd-eng"><h3>Fixifoot engine <small class="muted">' + (url ? 'connected: ' + esc(url) : 'not connected – files only') + '</small></h3>' +
    (e ? '<p><b>Engine contact: ' + (e.percent ?? '–') + '%</b> <small class="muted">(in-browser preview ' + out.res.score + '%) · ' + dTime(e.at) + '</small></p>' + (e.measurements ? '<p class="tiny">Engine measurements: ' + esc(Object.entries(e.measurements).slice(0, 8).map(([k, v]) => k + ' ' + v).join(' · ')) + '</p>' : '') + (e.warnings?.length ? '<p class="pd-w pd-w-warn">' + e.warnings.map(esc).join('<br>') + '</p>' : '') : '<p class="tiny muted">Sends the scan, prescription, manual edits and insole text to the engine; it returns the production STL (with the debossed text), a heatmap, % contact, measurements and a suggested Rx.</p>') +
    (V.engine[o.id + side]?.foot?.geometry ? '<label class="switch"><input type="checkbox" id="vEngShow" ' + (V.showEngine ? 'checked' : '') + '> Show the engine heatmap on the 3D foot (' + V.engine[o.id + side].n.toLocaleString() + ' points)</label>' : '') +
    '<div class="pd-actions">' + (url ? '<button class="btn ghost small-btn" id="vEngSend">⇪ Send to engine</button>' : '') + '<button class="btn ghost small-btn" id="vEngReq">⬇ Engine request (JSON)</button><label class="btn ghost small-btn pd-file">⬆ Import engine result<input type="file" id="vEngImp" accept=".json,application/json" hidden></label><button class="btn ghost small-btn" id="vEngUrl">⚙ Engine URL</button></div></div>';
}
function applyEngine(ctx, c, o, side, out, r, req) {
  const A = ctx.A, bad = checkEngineResult(r); if (bad.length) { A.toast('Engine result rejected: ' + bad.join('; '), 5000); return; }
  const eng = { ...(wfOf(o).engine || {}), [side]: engineSummary(r, req) }; const em = engineMeta(r); saveWf(c, o, { engine: eng, ...(em ? { engineMeta: { ...(wfOf(o).engineMeta || {}), [side]: em } } : {}) });
  const dist = engineDistances(r);
  const g = decodeInsole(A, r); if (g && out) { const reg = placeImported(g, out.res.md, { buf: g.userData?.buf, side, frame: r.insole?.frame?.split(/[ ,]/)[0], toApp: A.state.feet[side]?.align?.toApp }); V.imported[o.id + side] = { geometry: reg.geometry, info: reg.info, name: 'engine insole' }; }
  if (dist) { const ef = engineFootGeometry(A, side, dist, CONTACT_COLORS, r.contact?.plannedSoftTissueMm ?? 0.5); V.engine[o.id + side] = { foot: ef, dist, n: dist.length }; if (ef?.error) A.toast('Engine heatmap not shown: ' + ef.error, 5000); }
  A.toast('Engine result saved' + (r.contact?.percent != null ? ' · ' + r.contact.percent + '% contact' : '') + (g ? ' · engine insole loaded for the check' : ''), 4000); V.key = null; render();
}
function bindLabelEngine(ctx, c, o, side, out) {
  const A = ctx.A; if (!out) return;
  if ($('#vLbl') && out.plan) drawLabelPreview($('#vLbl'), out.res.md, out.plan);
  $('#vLblShow') && ($('#vLblShow').onchange = e => { V.showLabel = e.target.checked; V.keep = true; render(); });
  $('#vLblSole') && ($('#vLblSole').onclick = () => { V.showLabel = true; V.viewer?.view('bottom', true, out.res.md.medialX); });
  $('#vLblEdit') && ($('#vLblEdit').onclick = () => openRxForm(ctx, c, o, () => { V.key = null; render(); }));
  $('#vEngReq') && ($('#vEngReq').onclick = () => { try { const req = buildEngineRequest(A, c, o, side); A.download('engine-request-' + o.id + '-' + side + '.json', JSON.stringify(req, null, 1), 'application/json'); } catch (e) { A.toast('Could not build the request: ' + e.message, 4000); } });
  $('#vEngSend') && ($('#vEngSend').onclick = async () => { try { A.toast('Sending to the engine…'); const req = buildEngineRequest(A, c, o, side); const r = await callEngine(req); applyEngine(ctx, c, o, side, out, r, req); } catch (e) { A.toast('Engine: ' + e.message, 5000); } });
  $('#vEngImp') && ($('#vEngImp').onchange = async e => { const f = e.target.files?.[0]; if (!f) return; try { applyEngine(ctx, c, o, side, out, JSON.parse(await f.text())); } catch (er) { A.toast('Not a valid engine result: ' + er.message, 4000); } });
  $('#vEngShow') && ($('#vEngShow').onchange = e => { V.showEngine = e.target.checked; V.keep = true; render(); });
  $('#vEngUrl') && ($('#vEngUrl').onclick = () => { const u = prompt('Fixifoot engine URL (empty = default):', engineUrl()); if (u == null) return; setEngineUrl(u); V.keep = true; render(); });
}
