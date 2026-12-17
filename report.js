// Fixifoot v16.0 – customer fit report (ref1): a full-screen report over the studio + "Save as PDF" (browser print, light theme).
// Every number comes from the measured fit (W.fit[side].m: real foot-to-insole gaps), the scan measurements and the engine metadata.
import { BANDS, verdictOf } from './gapfit.js';
import { snapViews, legendHtml } from './fit3d.js';
const T = s => s; // English only (v16.0)

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mmU = () => 'mm', kgU = () => 'kg';
const f1 = v => (v == null || !isFinite(v) ? '–' : (+v).toFixed(1));
const ring = (v, r = 52, cls = '') => { const C = 2 * Math.PI * r; return '<svg viewBox="0 0 120 120" class="rp-ring ' + cls + '"><circle cx="60" cy="60" r="' + r + '" class="g-bg"/><circle cx="60" cy="60" r="' + r + '" class="g-fg" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - (v || 0) / 100)).toFixed(1) + '"/></svg>'; };
let ctx = null, side = null, snaps = {};

export async function openReport(c) {
  ctx = c; side = c.side(); let el = document.getElementById('fxReport');
  if (!el) { el = document.createElement('div'); el.id = 'fxReport'; document.body.appendChild(el); }
  snaps[side] = snapViews() || snaps[side]; draw(); document.body.classList.add('fx-report-open');
}
function close() { document.getElementById('fxReport')?.remove(); document.body.classList.remove('fx-report-open'); }
async function switchSide(sd) {
  if (sd === side) return; side = sd; draw();
  if (!snaps[sd]) { ctx.showSide(sd); const t0 = Date.now(); while (Date.now() - t0 < 12000) { await new Promise(r => setTimeout(r, 400)); if (ctx.side() === sd && ctx.fit(sd)?.m && ctx.ready(sd)) break; } await new Promise(r => setTimeout(r, 300)); snaps[sd] = snapViews(); if (side === sd) draw(); }
}
function draw() {
  const el = document.getElementById('fxReport'); if (!el) return;
  const sd = side, f = ctx.fit(sd), m = f?.m, sim = ctx.sim(sd), sn = snaps[sd] || {}, cust = ctx.cust() || {}, em = ctx.meta(sd) || {}, sides = ctx.sides();
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const sname = s => T(s === 'L' ? 'Left foot' : 'Right foot');
  const head = '<header class="rp-head"><div class="rp-brand"><b>FIXIFOOT</b><small>SMART FIT 3D VIEWER</small></div><div class="rp-title"><h1>' + T('Personal insole fit report') + '</h1><p>' + T('3D analysis, contact map, support and recommendations') + '</p></div>' +
    '<div class="rp-chips"><div class="rp-chip"><small>' + T('Patient') + '</small><b>' + esc(cust.name || '–') + '</b>' + (cust.idShort ? '<small>ID ' + esc(cust.idShort) + '</small>' : '') + '</div><div class="rp-chip"><small>' + T('Date') + '</small><b>' + date + '</b></div></div>' +
    '<div class="rp-acts no-print"><button class="btn ghost" data-rp="pdf">⇩ ' + T('Save as PDF') + '</button><button class="btn ghost" data-rp="close" aria-label="' + T('Close') + '">✕</button></div></header>';
  if (!m) { el.innerHTML = '<div class="rp">' + head + '<p class="muted rp-wait">' + T('Measuring the fit…') + '</p></div>'; bind(el); return; }
  const v = verdictOf(m.fitMatch), Z = k => m.callouts.find(c => c.key === k);
  const ePct = ctx.eng?.(sd)?.pct; const rows4 = [['Total Contact Area', typeof ePct === 'number' ? ePct : m.contact], ['Support Coverage', m.support], ['Pressure Balance', sim ? sim.balance : null, sim ? T('Simulated') : ''], ['Shape Fit', Math.round((100 - m.bands[3]) * 10) / 10]];
  const reg = [['heel', 'Heel'], ['latArch', 'Lateral Arch'], ['medArch', 'Medial Arch'], ['met', 'Forefoot'], ['toes', 'Toes']].map(([k, n]) => ({ n, z: Z(k) }));
  const sz = m.size || {}, em2 = ctx.eng?.(sd)?.meas || {}, E = (k, fb) => (typeof em2[k] === 'number' ? em2[k] : fb), meas = [['Foot length', E('lengthMm', sz.length)], ['Forefoot width', E('ballWidthMm', sz.forefoot)], ['Midfoot width', sz.midfoot], ['Heel width', E('heelWidthMm', sz.heel)], ['Arch height', E('archHeightMm', sz.arch)]];
  const recs = (ctx.recs(sd) || []).map(r => [r.ok, T(r.k) + ': ' + T(r.t)]);
  const rs = em.recommended_size; if (rs?.eu) recs.push([true, T('Recommended size') + ': EU ' + rs.eu + (rs.us_men ? ' · US M ' + rs.us_men : '') + (rs.uk ? ' · UK ' + rs.uk : '')]);
  recs.push([true, 'Wearing in: 2–3 hours a day in the first week, then all day']);
  recs.push([true, 'Come back for a quick check after 4–6 weeks']);
  const call = (sn.labels || []).map((L, i) => { const c = m.callouts[i]; if (!c) return ''; const x = Math.max(8, Math.min(92, L.x)), y = Math.max(8, Math.min(92, L.y)); return '<span class="rp-call b' + c.band + '" style="left:' + x + '%;top:' + y + '%"><small>' + T(c.name) + '</small><b>' + f1(c.mm) + ' ' + mmU() + '</b></span>'; }).join('');
  const views = [['side', 'Side'], ['rear', 'Rear'], ['front', 'Front'], ['top', 'Sole map']].map(([k, n]) => '<figure>' + (sn[k] ? '<img alt="" src="' + sn[k] + '">' : '<div class="rp-noimg"></div>') + '<figcaption>' + T(n) + '</figcaption></figure>').join('');
  const gapR = m.gapLo != null ? f1(m.gapLo) + ' – ' + f1(m.gapHi) : '–';
  el.innerHTML = '<div class="rp">' + head +
    '<section class="rp-c rp-map"><h3>' + T('Contact Map') + '</h3><div class="rp-soles">' + sides.map(s => '<figure><canvas data-rpmap="' + s + '" width="104" height="240"></canvas><figcaption>' + T(s === 'L' ? 'Left' : 'Right') + '</figcaption></figure>').join('') + '</div><div class="f3d-legend rp-legend">' + legendHtml(false).replace(/<b>([^<]*)<\/b>/g, (a, t) => '<b>' + T(t) + '</b>').replace(/<small>over 1.5 mm<\/small>/, '<small>' + T('over 1.5 mm') + '</small>') + '</div></section>' +
    '<section class="rp-c rp-views"><h3>' + T('Viewing angles') + '</h3><div class="rp-vgrid">' + views + '</div></section>' +
    '<section class="rp-hero">' + (sides.length > 1 ? '<div class="rp-sides no-print">' + sides.map(s => '<button class="' + (s === sd ? 'on' : '') + '" data-rpside="' + s + '">' + sname(s) + '</button>').join('') + '</div>' : '') + '<div class="rp-print-side">' + sname(sd) + '</div>' + (sn.iso ? '<img class="rp-iso" alt="" src="' + sn.iso + '">' : '<div class="rp-noimg big">' + T('Loading…') + '</div>') + call + (f.kind === 'app' ? '<p class="rp-prev">' + T('Preview (engine offline)') + '</p>' : '') + '</section>' +
    '<section class="rp-c rp-sum"><h3>' + T('Fit summary') + '</h3><div class="rp-sumin"><div class="rp-gauge fs-' + v.cls + '">' + ring(m.fitMatch) + '<div><b>' + f1(m.fitMatch) + '%</b><small>' + T('Overall fit') + '</small></div></div><div class="rp-rows">' + rows4.map(([t, val, note]) => '<div><span>' + T(t) + (note ? ' <em>' + note + '</em>' : '') + '</span><b>' + (val == null ? '–' : f1(val) + '%') + '</b><i class="' + (val == null ? 'na' : 'ok') + '">' + (val == null ? '–' : '✓') + '</i></div>').join('') + '</div></div></section>' +
    '<section class="rp-c rp-reg"><h3>' + T('Support by region') + '</h3><div class="rp-regs">' + reg.map(({ n, z }) => '<div class="rp-regc' + (z ? ' b' + z.band : ' na') + '"><small>' + T(n) + '</small><i style="--w:' + (z ? z.okPct : 0) + '%"></i><b>' + (z ? z.okPct + '%' : '–') + '</b></div>').join('') + '</div></section>' +
    '<section class="rp-c rp-meas"><h3>' + T('Key measurements') + ' <small>(' + mmU() + ')</small></h3>' + meas.map(([t, val]) => '<div class="rp-kv"><span>' + T(t) + '</span><b>' + f1(val) + ' <small>' + mmU() + '</small></b></div>').join('') + '</section>' +
    '<section class="rp-tiles">' + [['Fit', f1(m.fitMatch) + '%', 'Fit within 1 mm'], ['Support', f1(m.support) + '%', 'supported area'], ['Gap range', gapR + ' <small>' + mmU() + '</small>', 'between foot and insole']].map(([t, b, s]) => '<div class="rp-c rp-tile"><h3>' + T(t) + '</h3><b>' + b + '</b><small>' + T(s) + '</small></div>').join('') + '</section>' +
    '<section class="rp-c rp-recs"><h3>' + T('Recommendations') + '</h3>' + recs.map(([ok, t]) => '<p class="' + (ok === false ? 'warn' : ok == null ? 'na' : 'ok') + '"><i>' + (ok === false ? '!' : ok == null ? '–' : '✓') + '</i>' + esc(t) + '</p>').join('') + (sim ? '<p class="rp-simnote">' + T('Simulated') + ' · ' + sim.weightKg + ' ' + kgU() + '</p>' : '') + '</section>' +
    '<footer class="rp-foot">ⓘ ' + T('This report is based on a 3D scan and the measured fit of your insole. It is not a medical diagnosis. If you have pain or diabetes, see your doctor or podiatrist.') + '</footer></div>';
  sides.forEach(s => { const cv = el.querySelector('[data-rpmap="' + s + '"]'); if (cv) ctx.drawPlantar(cv, s); });
  bind(el);
}
function bind(el) {
  el.querySelectorAll('[data-rp]').forEach(b => b.onclick = () => (b.dataset.rp === 'pdf' ? window.print() : close()));
  el.querySelectorAll('[data-rpside]').forEach(b => b.onclick = () => switchSide(b.dataset.rpside));
}
export const reportOpen = () => !!document.getElementById('fxReport');
export function refreshReport() { if (reportOpen()) draw(); }
