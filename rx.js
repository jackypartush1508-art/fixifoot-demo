// Fixifoot v15 – structured clinical prescription (Podform-style) + auto-suggestion from the scan
//  rx (per foot) -> insole params (fit.js mods), templates, suggestion with rationale, diff log for rule tuning.
import { SCAN_METHODS } from './contact.js';
const r1 = v => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const DENSITY = [['soft', 'Soft', '80-85A'], ['medium-soft', 'Medium-soft', '85A'], ['medium', 'Medium', '90A'], ['medium-firm', 'Medium-firm', '92A'], ['firm', 'Firm', '95A']];
export const WIDTHS = [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide'], ['extra-wide', 'Extra wide']];
export const PADS = [['metatarsal', 'Metatarsal pad'], ['heel', 'Heel cushion pad'], ['neuroma', 'Neuroma pad'], ['arch', 'Arch pad'], ['cuboid', 'Cuboid pad'], ['toeCrest', 'Toe crest']];

export const emptyRx = () => ({
  scanMethod: '', shoe: { system: 'EU', size: '', width: '', lengthMm: null },
  heelCupMm: null, archHeightMm: null, archDensity: '',
  mods: { heelSkiveDeg: 0, rearfootWedge: { side: '', value: 0, unit: 'deg' }, forefootWedge: { side: '', value: 0, unit: 'deg' }, metCutout: '', fasciaGroove: false, flange: { side: '', mm: 0 }, liftMm: 0, navicularAccommodation: false, childGrowthMm: 0 },
  pads: { metatarsal: false, heel: false, neuroma: false, arch: false, cuboid: false, toeCrest: false },
  notes: ''
});
export const normRx = rx => { const e = emptyRx(), r = rx || {}; return { ...e, ...r, shoe: { ...e.shoe, ...(r.shoe || {}) }, mods: { ...e.mods, ...(r.mods || {}), rearfootWedge: { ...e.mods.rearfootWedge, ...(r.mods?.rearfootWedge || {}) }, forefootWedge: { ...e.mods.forefootWedge, ...(r.mods?.forefootWedge || {}) }, flange: { ...e.mods.flange, ...(r.mods?.flange || {}) } }, pads: { ...e.pads, ...(r.pads || {}) } }; };

// mm of wedge at the edge of a heel / forefoot of width w -> degrees
export const mmToDeg = (mm, w) => r1(Math.atan(mm / Math.max(30, w || 60)) * 180 / Math.PI);

// prescription -> params (runs after the orthotist engine; the clinician's prescription wins). Returns what was applied (for reports).
export function applyRx(p, rxIn, md = null) {
  if (!rxIn) return [];
  const rx = normRx(rxIn), m = rx.mods, applied = [], set = (k, v, label) => { p[k] = v; applied.push({ key: k, value: v, label }); };
  const heelW = md?.heelW || 62, ballW = md?.W || 95;
  if (rx.heelCupMm != null && rx.heelCupMm !== '') set('heelCupDepth', +rx.heelCupMm, 'Heel cup ' + rx.heelCupMm + ' mm');
  if (rx.archHeightMm != null && rx.archHeightMm !== '') set('archBoost', clamp(+rx.archHeightMm, 0, 10), 'Arch support +' + rx.archHeightMm + ' mm over the scanned arch');
  if (rx.pads.arch && !(rx.archHeightMm > 0)) set('archBoost', Math.max(p.archBoost || 0, 2), 'Arch pad (+2 mm)');
  const d = DENSITY.find(x => x[0] === rx.archDensity); if (d) set('shore', d[2], 'Density ' + d[1] + ' (TPU ' + d[2] + ')');
  const rw = m.rearfootWedge; if (rw.side && +rw.value) { const deg = rw.unit === 'mm' ? mmToDeg(+rw.value, heelW) : +rw.value;
    if (rw.side === 'medial') { set('medialPost', deg, 'Medial rearfoot wedge ' + rw.value + (rw.unit === 'mm' ? ' mm (≈' + deg + '°)' : '°')); p.lateralWedge = 0; }
    else { set('lateralWedge', deg, 'Lateral rearfoot wedge ' + rw.value + (rw.unit === 'mm' ? ' mm (≈' + deg + '°)' : '°')); p.medialPost = 0; } }
  else if (rw.side === 'none') { p.medialPost = 0; p.lateralWedge = 0; applied.push({ key: 'medialPost', value: 0, label: 'No rearfoot posting' }); }
  if (+m.heelSkiveDeg) set('medialHeelSkive', +m.heelSkiveDeg, 'Medial heel skive ' + m.heelSkiveDeg + '°');
  const fw = m.forefootWedge; if (fw.side && +fw.value) { const deg = fw.unit === 'mm' ? mmToDeg(+fw.value, ballW) : +fw.value;
    set(fw.side === 'medial' ? 'forefootVarusDeg' : 'forefootValgusDeg', deg, (fw.side === 'medial' ? 'Forefoot varus (medial) wedge ' : 'Forefoot valgus (lateral) wedge ') + fw.value + (fw.unit === 'mm' ? ' mm (≈' + deg + '°)' : '°')); p.forefootWedge = true; }
  if (m.metCutout) { set('metCutout', m.metCutout, m.metCutout === 'first' ? '1st met-head cut-out' : 'Met-head cut-out (2–4)'); p.metCutoutMm = 2; }
  if (m.fasciaGroove) { set('fasciaGroove', true, 'Plantar fascia groove'); p.fasciaGrooveMm = 2; }
  if (m.flange.side && +m.flange.mm) { if (m.flange.side !== 'lateral') set('flangeMedialMm', +m.flange.mm, 'Medial flange +' + m.flange.mm + ' mm'); if (m.flange.side !== 'medial') set('flangeLateralMm', +m.flange.mm, 'Lateral flange +' + m.flange.mm + ' mm'); }
  if (+m.liftMm) set('heelLift', +m.liftMm, 'Heel lift ' + m.liftMm + ' mm');
  if (m.navicularAccommodation) { set('navicularAcc', true, 'Navicular accommodation'); p.navicularAccMm = 2; }
  if (+m.childGrowthMm) set('childGrowthMm', +m.childGrowthMm, 'Child growth room ' + m.childGrowthMm + ' mm (noted on the spec)');
  if (rx.pads.metatarsal) set('metPad', 'standard', 'Metatarsal pad');
  if (rx.pads.neuroma) set('metPad', 'neuroma', 'Neuroma pad (between 3rd/4th met heads)');
  if (rx.pads.heel) set('heelCutout', true, 'Heel cushion pocket (soft insert)');
  if (rx.pads.cuboid) set('cuboidPad', 3, 'Cuboid pad 3 mm');
  if (rx.pads.toeCrest) set('toeCrest', true, 'Toe crest');
  return applied;
}

// auto-suggestion from the orthotist engine measurements (fittingFor) – a DRAFT the clinician reviews and approves
export function suggestRx(fit, ctx = {}) {
  const rx = emptyRx(), why = {}, m = fit?.measurements || {}, C = id => fit?.corrections?.find(c => c.id === id)?.value;
  rx.scanMethod = ctx.scanMethod || (ctx.soleOnly ? 'fullwb_plate' : m.source === 'file' ? 'unknown' : '');
  why.scanMethod = ctx.soleOnly ? 'Sole-only plate scan (EZSTEP-type: no dorsum, rim walls) – treated as weight-bearing; change it if the patient was seated / NWB.' : m.source === 'file' ? 'Phone / file scan – set the real method (NWB, foam box, glass) so the soft-tissue correction is right.' : 'No 3D scan.';
  if (m.lengthMm) { const eu = Math.round((m.lengthMm / 10 + 1.5) * 1.5); rx.shoe.size = String(eu); rx.shoe.lengthMm = m.lengthMm; why.shoe = 'Foot length ' + m.lengthMm + ' mm → EU ' + eu + ' (Paris point).'; }
  if (m.lengthMm && m.ballWidthMm) { const ratio = m.ballWidthMm / m.lengthMm; rx.shoe.width = ratio < .36 ? 'narrow' : ratio > .42 ? 'wide' : 'normal'; why.width = 'Ball width ' + m.ballWidthMm + ' mm = ' + Math.round(ratio * 100) + '% of length.'; }
  const cup = C('heelCupDepth'); if (cup != null) { rx.heelCupMm = cup; why.heelCupMm = fit.corrections.find(c => c.id === 'heelCupDepth').reason; }
  const boost = C('archBoost'); rx.archHeightMm = boost ?? 0; why.archHeightMm = (fit?.corrections?.find(c => c.id === 'archBoost')?.reason) || '';
  const arch = m.archType || 'normal', dia = !!fit?.ctx?.diabetic, kid = !!fit?.ctx?.kid;
  rx.archDensity = dia ? 'soft' : kid ? 'medium-soft' : arch === 'flat' || (m.rearfootDeg > 6) ? 'medium-firm' : arch === 'high' ? 'medium-soft' : 'medium';
  why.archDensity = dia ? 'Diabetes: soft, accommodative.' : kid ? 'Child: medium-soft.' : arch === 'flat' || m.rearfootDeg > 6 ? 'Flat / pronated foot: medium-firm shell for control.' : arch === 'high' ? 'High arch (rigid, shock-absorbing need): medium-soft.' : 'Normal arch: medium.';
  const mp = C('medialPost') || 0, lw = C('lateralWedge') || 0;
  if (mp) { rx.mods.rearfootWedge = { side: 'medial', value: mp, unit: 'deg' }; why.rearfootWedge = fit.corrections.find(c => c.id === 'medialPost').reason; }
  else if (lw) { rx.mods.rearfootWedge = { side: 'lateral', value: lw, unit: 'deg' }; why.rearfootWedge = fit.corrections.find(c => c.id === 'lateralWedge').reason; }
  else { rx.mods.rearfootWedge = { side: 'none', value: 0, unit: 'deg' }; why.rearfootWedge = 'Rearfoot ' + (m.rearfootDeg ?? '–') + '° – no posting.'; }
  if (m.rearfootDeg != null && m.rearfootDeg >= 7 && !dia && !kid) { rx.mods.heelSkiveDeg = clamp(Math.round(m.rearfootDeg - 4), 2, 6); why.heelSkive = 'Heel valgus ' + m.rearfootDeg + '° (≥ 7°): Kirby medial heel skive ' + rx.mods.heelSkiveDeg + '° on top of the post.'; }
  if (C('metPad')) { rx.pads.metatarsal = true; why.pads = fit.corrections.find(c => c.id === 'metPad').reason; }
  if (C('forefootRelief') && !dia) { rx.mods.metCutout = 'first'; why.metCutout = fit.corrections.find(c => c.id === 'forefootRelief').reason; }
  if (dia) { rx.mods.metCutout = ''; rx.pads.heel = true; why.pads = (why.pads ? why.pads + ' ' : '') + 'Diabetes: soft relief pockets (offload) instead of firm pads.'; }
  const lift = C('heelLift') || 0; if (lift) { rx.mods.liftMm = lift; why.lift = fit.corrections.find(c => c.id === 'heelLift').reason; }
  if (kid) { rx.mods.childGrowthMm = 6; why.child = 'Child foot: 6 mm growth room.'; }
  const conds = ctx.conditions || [];
  if (conds.includes('plantar_fasciitis') || conds.includes('heel_spur')) { rx.pads.heel = true; why.heel = 'Heel pain / plantar fasciitis: soft heel cushion.'; }
  if (conds.includes('mortons_neuroma')) { rx.pads.neuroma = true; rx.pads.metatarsal = false; why.neuroma = "Morton's neuroma: neuroma pad between the 3rd and 4th met heads."; }
  rx.notes = 'Auto-suggested from the scan (' + (arch) + ' arch' + (m.archHeightIndex != null ? ', AHI ' + m.archHeightIndex + '%' : '') + (m.rearfootDeg != null ? ', rearfoot ' + m.rearfootDeg + '°' + (m.rearfootEstimated ? ' estimated – no heel geometry in the scan' : '') : '') + ').' +
    (ctx.archH != null && ctx.otherArchH != null && Math.abs(ctx.archH - ctx.otherArchH) >= 2.5 ? ' Asymmetric arches (this foot ' + ctx.archH + ' mm vs other ' + ctx.otherArchH + ' mm) – each insole is built from its own scan, never mirrored.' : '') + ' Review before approval.';
  return { rx, why, measured: { archType: arch, archHeightMm: m.archHeightMm, archHeightIndex: m.archHeightIndex, rearfootDeg: m.rearfootDeg, csi: m.csi, lengthMm: m.lengthMm, ballWidthMm: m.ballWidthMm, heelWidthMm: m.heelWidthMm, approx: !!m.approx } };
}

// flat diff (path -> {from, to}) between the suggestion and the clinician's final prescription
export function diffRx(a, b) {
  const out = {}, walk = (x, y, pre) => { const keys = new Set([...Object.keys(x || {}), ...Object.keys(y || {})]);
    for (const k of keys) { const p = pre ? pre + '.' + k : k, u = x?.[k], v = y?.[k];
      if (u && typeof u === 'object' && !Array.isArray(u)) walk(u, v, p); else if (JSON.stringify(u ?? null) !== JSON.stringify(v ?? null) && !(isEmpty(u) && isEmpty(v))) out[p] = { from: u ?? null, to: v ?? null }; } };
  walk(normRx(a), normRx(b), ''); delete out.notes; return out;
};
const isEmpty = v => v == null || v === '' || v === 0 || v === false;

// human summary for cards / labels / PDF
export function rxSummary(rxIn) {
  if (!rxIn) return [];
  const rx = normRx(rxIn), m = rx.mods, out = [];
  const sm = SCAN_METHODS.find(s => s[0] === rx.scanMethod); if (sm) out.push(['Scan method', sm[1]]);
  if (rx.shoe.size) out.push(['Shoe', rx.shoe.system + ' ' + rx.shoe.size + (rx.shoe.width ? ' · ' + rx.shoe.width : '') + (rx.shoe.lengthMm ? ' · ' + rx.shoe.lengthMm + ' mm' : '')]);
  if (rx.heelCupMm != null && rx.heelCupMm !== '') out.push(['Heel cup', rx.heelCupMm + ' mm']);
  if (rx.archHeightMm != null && rx.archHeightMm !== '') out.push(['Arch height', '+' + rx.archHeightMm + ' mm']);
  if (rx.archDensity) out.push(['Arch density', DENSITY.find(d => d[0] === rx.archDensity)?.[1] || rx.archDensity]);
  if (+m.heelSkiveDeg) out.push(['Heel skive', m.heelSkiveDeg + '°']);
  if (m.rearfootWedge.side && +m.rearfootWedge.value) out.push(['Rearfoot wedge', m.rearfootWedge.side + ' ' + m.rearfootWedge.value + (m.rearfootWedge.unit === 'mm' ? ' mm' : '°')]);
  if (m.forefootWedge.side && +m.forefootWedge.value) out.push(['Forefoot wedge', m.forefootWedge.side + ' ' + m.forefootWedge.value + (m.forefootWedge.unit === 'mm' ? ' mm' : '°')]);
  if (m.metCutout) out.push(['Met cut-out', m.metCutout === 'first' ? '1st met head' : 'met heads 2–4']);
  if (m.fasciaGroove) out.push(['Fascia groove', 'yes']);
  if (m.flange.side && +m.flange.mm) out.push(['Flange', m.flange.side + ' ' + m.flange.mm + ' mm']);
  if (+m.liftMm) out.push(['Lift', m.liftMm + ' mm']);
  if (m.navicularAccommodation) out.push(['Navicular accommodation', 'yes']);
  if (+m.childGrowthMm) out.push(['Child growth', m.childGrowthMm + ' mm']);
  const pads = PADS.filter(([k]) => rx.pads[k]).map(([, n]) => n); if (pads.length) out.push(['Pads', pads.join(', ')]);
  if (rx.notes) out.push(['Notes', rx.notes]);
  return out;
}
export const BUILTIN_TEMPLATES = [
  { id: 'tpl-sandal-support', name: 'Sandal – arch support (flat foot)', category: 'sandal', builtin: true, rx: { archDensity: 'medium-firm', archHeightMm: 2, heelCupMm: 12, mods: { rearfootWedge: { side: 'medial', value: 3, unit: 'deg' } }, notes: 'Contoured footbed, medial support, moderate heel cup for open footwear.' } },
  { id: 'tpl-sandal-comfort', name: 'Sandal – cushioned comfort', category: 'sandal', builtin: true, rx: { archDensity: 'medium-soft', archHeightMm: 0, heelCupMm: 10, pads: { heel: true }, notes: 'Full contact, soft heel, everyday comfort.' } },
  { id: 'tpl-pf', name: 'Plantar fasciitis', category: 'insole', builtin: true, rx: { archDensity: 'medium', archHeightMm: 2, pads: { heel: true }, mods: { fasciaGroove: true }, notes: 'Heel cushion + fascia groove, moderate arch.' } },
  { id: 'tpl-flat', name: 'Flexible flat foot (adult)', category: 'insole', builtin: true, rx: { archDensity: 'medium-firm', archHeightMm: 3, heelCupMm: 16, mods: { rearfootWedge: { side: 'medial', value: 4, unit: 'deg' } }, notes: 'Pronation control.' } },
  { id: 'tpl-cavus', name: 'High arch / cavus', category: 'insole', builtin: true, rx: { archDensity: 'medium-soft', archHeightMm: 0, mods: { rearfootWedge: { side: 'lateral', value: 3, unit: 'deg' } }, pads: { metatarsal: true }, notes: 'Full contact, lateral wedge, met pad.' } },
  { id: 'tpl-metatarsalgia', name: 'Metatarsalgia', category: 'insole', builtin: true, rx: { archDensity: 'medium', pads: { metatarsal: true }, mods: { metCutout: 'all' }, notes: 'Met pad behind the heads + cut-out.' } },
  { id: 'tpl-diabetic', name: 'Diabetic accommodative', category: 'insole', builtin: true, rx: { archDensity: 'soft', archHeightMm: 0, pads: { heel: true }, mods: { metCutout: 'all', rearfootWedge: { side: 'none', value: 0, unit: 'deg' } }, notes: 'Total contact, soft, offload pockets. Podiatrist review.' } },
  { id: 'tpl-child', name: 'Child (growth)', category: 'insole', builtin: true, rx: { archDensity: 'medium-soft', heelCupMm: 12, mods: { childGrowthMm: 6 }, notes: 'Gentle support, growth room.' } }
];

// v15 manual on-screen editing (validation step): final say over the geometry, applied after the prescription
export function applyEdit(p, e) {
  if (!e) return [];
  const out = [], set = (k, v, label) => { p[k] = v; out.push({ key: k, value: v, label }); };
  if (e.archBoost != null) set('archBoost', Math.max(0, +e.archBoost), 'Arch height +' + e.archBoost + ' mm (edited)');
  if (e.heelCupDepth != null) set('heelCupDepth', +e.heelCupDepth, 'Heel cup ' + e.heelCupDepth + ' mm (edited)');
  if (e.rearfootDeg != null) { const v = +e.rearfootDeg; p.medialPost = v > 0 ? v : 0; p.lateralWedge = v < 0 ? -v : 0; if (v <= 0) p.medialHeelSkive = 0; out.push({ key: 'rearfoot', value: v, label: v ? (v > 0 ? 'Medial' : 'Lateral') + ' rearfoot post ' + Math.abs(v) + '° (edited)' : 'No rearfoot post (edited)' }); }
  if (e.forefootDeg != null) { const v = +e.forefootDeg; p.forefootVarusDeg = v > 0 ? v : 0; p.forefootValgusDeg = v < 0 ? -v : 0; p.forefootWedge = !!v; if (v) out.push({ key: 'forefoot', value: v, label: (v > 0 ? 'Forefoot varus (medial) ' : 'Forefoot valgus (lateral) ') + Math.abs(v) + '° (edited)' }); }
  if (e.metPad) { if (e.metPad.on) { p.metPad = p.metPad === 'neuroma' ? 'neuroma' : 'standard'; p.metPadMm = +e.metPad.heightMm || 4.5; p.metPadShiftMm = +e.metPad.offsetMm || 0; out.push({ key: 'metPad', value: p.metPadMm, label: 'Met pad ' + p.metPadMm + ' mm, ' + (p.metPadShiftMm >= 0 ? '+' : '') + p.metPadShiftMm + ' mm (edited)' }); } else { p.metPad = null; out.push({ key: 'metPad', value: 0, label: 'No met pad (edited)' }); } }
  if (e.reliefs?.length) set('customReliefs', e.reliefs.map(z => ({ u: +z.u, sn: +z.sn, ru: +z.ru, rs: +z.rs, depth: +z.depth })), e.reliefs.length + ' relief zone(s) drawn on screen');
  return out;
}
