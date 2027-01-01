import { fitVerdict } from './engine-fit.js';
import { reportAssessmentHtml, guaranteeHtml, mountReportShare, hasShoeSizeEstimate } from './v20.js'; // v20 assessment + guarantee + share
// Fixifoot v16.0 – customer fit report (ref1): a full-screen report over the studio + "Save as PDF" (browser print, light theme).
// Every number comes from the measured fit (W.fit[side].m: real foot-to-insole gaps), the scan measurements and the engine metadata.
import { BANDS, verdictOf } from './gapfit.js';
import { snapViews, legendHtml } from './fit3d.js';
const T = s => s; // English only (v16.0)
const lr = arr => ['L', 'R'].filter(s => arr.includes(s)); // v17.1: Left on the left, Right on the right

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
// v17.0 H1: the official PDF needs a verified engine result; a preview (engine failed / offline) cannot be exported as the official report
const engineBacked = sd => { const k = ctx?.fit?.(sd)?.kind; return k === 'pair' || k === 'engine'; };
function pdfBtnHtml() {
  if (engineBacked(side)) return '<button class="btn ghost" data-rp="pdf">⇩ ' + T('Save as PDF') + '</button>';
  const why = ctx?.fit?.(side)?.m ? T('Engine result required for PDF') : T('Waiting for the engine result…');
  return '<button class="btn ghost rp-pdf-blocked" data-rp="pdf" disabled aria-disabled="true" title="' + why + '">⇩ ' + T('Save as PDF') + '</button><span class="rp-pdf-note" role="status">' + why + '</span>';
}
function draw() {
  const el = document.getElementById('fxReport'); if (!el) return;
  const sd = side, f = ctx.fit(sd), m = f?.m, sim = ctx.sim(sd), sn = snaps[sd] || {}, cust = ctx.cust() || {}, em = ctx.meta(sd) || {}, sides = ctx.sides();
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const sname = s => T(s === 'L' ? 'Left foot' : 'Right foot');
  const head = '<header class="rp-head"><div class="rp-brand"><b>FIXIFOOT</b><small>SMART FIT 3D VIEWER</small></div><div class="rp-title"><h1>' + T('Personal insole fit report') + '</h1><p>' + T(hasShoeSizeEstimate() ? 'Estimated from your shoe size' : '3D analysis, contact map, support and recommendations') + '</p></div>' +
    '<div class="rp-chips"><div class="rp-chip"><small>' + T('Patient') + '</small><b>' + esc(cust.name || '–') + '</b>' + (cust.idShort ? '<small>ID ' + esc(cust.idShort) + '</small>' : '') + '</div><div class="rp-chip"><small>' + T('Date') + '</small><b>' + date + '</b></div></div>' +
    '<div class="rp-acts no-print">' + pdfBtnHtml() + '<button class="btn ghost" data-rp="close" aria-label="' + T('Close') + '">✕</button></div></header>';
  if (!m) { el.innerHTML = '<div class="rp">' + head + reportAssessmentHtml() + '<p class="muted rp-wait">' + T('Measuring the fit…') + '</p></div>'; bind(el); return; }
  const v = fitVerdict(m,verdictOf), Z = k => m.callouts.find(c => c.key === k);
  const ePct = ctx.eng?.(sd)?.pct; const rows4 = [['Total Contact Area', typeof ePct === 'number' ? ePct : m.contact], ['Support Coverage', m.support], ['Pressure Balance', sim ? sim.balance : null, sim ? T('Simulated') : ''], ['Shape Fit', Math.round((100 - m.bands[3]) * 10) / 10]];
  const reg = [['heel', 'Heel'], ['latArch', 'Lateral Arch'], ['medArch', 'Medial Arch'], ['met', 'Forefoot'], ['toes', 'Toes']].map(([k, n]) => ({ n, z: Z(k) }));
  const sz = m.size || {}, em2 = ctx.eng?.(sd)?.meas || {}, E = (k, fb) => (typeof em2[k] === 'number' ? em2[k] : fb), meas = [['Foot length', E('lengthMm', sz.length)], ['Forefoot width', E('ballWidthMm', sz.forefoot)], ['Midfoot width', sz.midfoot], ['Heel width', E('heelWidthMm', sz.heel)], ['Arch height', E('archHeightMm', sz.arch)]];
  const recs = (ctx.recs(sd) || []).map(r => [r.ok, T(r.k) + ': ' + T(r.t)]);
  const rs = em.recommended_size; if (rs?.eu) recs.push([true, T('Recommended size') + ': EU ' + rs.eu + (rs.us_men ? ' · US M ' + rs.us_men : '') + (rs.uk ? ' · UK ' + rs.uk : '')]);
  recs.push([true, 'Wearing in: 2–3 hours a day in the first week, then all day']);
  recs.push([true, 'Come back for a quick check after 4–6 weeks']);
  const call = (sn.labels || []).map((L, i) => { const visible=m.callouts.filter(c=>c.pos); const c = L.key ? m.callouts.find(x=>x.key===L.key) : visible[i]; if (!c) return ''; const x = Math.max(8, Math.min(92, L.x)), y = Math.max(8, Math.min(92, L.y)); return '<span class="rp-call b' + c.band + '" style="left:' + x + '%;top:' + y + '%"><small>' + T(c.name) + '</small><b>' + (c.mm == null ? '—' : f1(c.mm) + ' ' + mmU()) + '</b></span>'; }).join('');
  const views = [['side', 'Side'], ['rear', 'Rear'], ['front', 'Front'], ['top', 'Sole map']].map(([k, n]) => '<figure>' + (sn[k] ? '<img alt="" src="' + sn[k] + '">' : '<div class="rp-noimg"></div>') + '<figcaption>' + T(n) + '</figcaption></figure>').join('');
  const gapR = m.gapLo != null ? f1(m.gapLo) + ' – ' + f1(m.gapHi) : '–';
  el.innerHTML = '<div class="rp">' + head + reportAssessmentHtml() +
    '<section class="rp-c rp-map"><h3>' + T('Contact Map') + '</h3><div class="rp-soles">' + lr(sides).map(s => '<figure><canvas data-rpmap="' + s + '" width="260" height="600"></canvas><figcaption>' + T(s === 'L' ? 'Left' : 'Right') + '</figcaption></figure>').join('') + '</div><div class="f3d-legend rp-legend">' + legendHtml(false).replace(/<b>([^<]*)<\/b>/g, (a, t) => '<b>' + T(t) + '</b>').replace(/<small>over 1.5 mm<\/small>/, '<small>' + T('over 1.5 mm') + '</small>') + '</div></section>' +
    '<section class="rp-c rp-views"><h3>' + T('Viewing angles') + '</h3><div class="rp-vgrid">' + views + '</div></section>' +
    '<section class="rp-hero">' + (sides.length > 1 ? '<div class="rp-sides no-print">' + lr(sides).map(s => '<button class="' + (s === sd ? 'on' : '') + '" data-rpside="' + s + '">' + sname(s) + '</button>').join('') + '</div>' : '') + '<div class="rp-print-side">' + sname(sd) + '</div>' + (sn.iso ? '<img class="rp-iso" alt="" src="' + sn.iso + '">' : '<div class="rp-noimg big">' + T('Loading…') + '</div>') + call + (f.kind === 'app' ? '<p class="rp-prev">' + T('Preview (engine offline)') + '</p>' : '') + '</section>' +
    '<section class="rp-c rp-sum"><h3>' + T('Fit summary') + '</h3><div class="rp-sumin"><div class="rp-gauge fs-' + v.cls + '">' + ring(m.fitMatch) + '<div><b>' + (m.fitMatch == null ? '—' : f1(m.fitMatch) + '%') + '</b><small>' + T('Overall fit') + '</small></div></div><div class="rp-rows">' + rows4.map(([t, val, note]) => '<div><span>' + T(t) + (note ? ' <em>' + note + '</em>' : '') + '</span><b>' + (val == null ? '–' : f1(val) + '%') + '</b><i class="' + (val == null ? 'na' : 'ok') + '">' + (val == null ? '–' : '✓') + '</i></div>').join('') + '</div></div></section>' +
    '<section class="rp-c rp-reg"><h3>' + T('Support by region') + '</h3><div class="rp-regs">' + reg.map(({ n, z }) => '<div class="rp-regc' + (z ? ' b' + z.band : ' na') + '"><small>' + T(n) + '</small><i style="--w:' + (z && z.okPct != null ? z.okPct : 0) + '%"></i><b>' + (z && z.okPct != null ? z.okPct + '%' : '—') + '</b></div>').join('') + '</div></section>' +
    '<section class="rp-c rp-meas"><h3>' + T('Key measurements') + ' <small>(' + mmU() + ')</small></h3>' + meas.map(([t, val]) => '<div class="rp-kv"><span>' + T(t) + '</span><b>' + f1(val) + ' <small>' + mmU() + '</small></b></div>').join('') + '</section>' +
    '<section class="rp-tiles">' + [['Fit', (m.fitMatch == null ? '—' : f1(m.fitMatch) + '%'), 'Fit within 1 mm'], ['Support', f1(m.support) + '%', 'supported area'], ['Gap range', gapR + ' <small>' + mmU() + '</small>', 'between foot and insole']].map(([t, b, s]) => '<div class="rp-c rp-tile"><h3>' + T(t) + '</h3><b>' + b + '</b><small>' + T(s) + '</small></div>').join('') + '</section>' +
    '<section class="rp-c rp-recs"><h3>' + T('Recommendations') + '</h3>' + recs.map(([ok, t]) => '<p class="' + (ok === false ? 'warn' : ok == null ? 'na' : 'ok') + '"><i>' + (ok === false ? '!' : ok == null ? '–' : '✓') + '</i>' + esc(t) + '</p>').join('') + (sim ? '<p class="rp-simnote">' + T('Simulated') + ' · ' + sim.weightKg + ' ' + kgU() + '</p>' : '') + '</section>' +
    guaranteeHtml() + '<footer class="rp-foot">ⓘ ' + T('This report is based on a 3D scan and the measured fit of your insole. Skeleton shown in the 3D viewer is a visual overlay for illustration. Comfort product – not a medical diagnosis. See a podiatrist for diabetes or ongoing pain.') + '</footer></div>';
  sides.forEach(s => { const cv = el.querySelector('[data-rpmap="' + s + '"]'); if (cv) ctx.drawPlantar(cv, s); });
  el.querySelectorAll('.rp-vgrid img').forEach(im => brighten(im));
  bind(el);
}
function bind(el) {
  el.querySelectorAll('[data-rp]').forEach(b => b.onclick = () => (b.dataset.rp === 'pdf' ? savePdf(b) : close()));
  mountReportShare(el.querySelector('.rp-acts'));
  el.querySelectorAll('[data-rpside]').forEach(b => b.onclick = () => switchSide(b.dataset.rpside));
  separateReportCalls(el); // v17.0 M8
}
// v17.0 M8: on a narrow report hero the 3D callouts can overlap; nudge overlapping labels apart (vertically, then sideways) and keep them inside the hero
function separateReportCalls(root) {
  for (const hero of root.querySelectorAll('.rp-hero')) {
    const calls = [...hero.querySelectorAll('.rp-call')]; if (calls.length < 2) continue;
    const H = hero.getBoundingClientRect(); if (!H.width) continue;
    for (const c of calls) { c.style.marginTop = ''; c.style.marginLeft = ''; }
    const rects = () => calls.map(c => c.getBoundingClientRect());
    for (let it = 0; it < 30; it++) {
      let moved = false; const R = rects();
      for (let i = 0; i < calls.length; i++) for (let j = i + 1; j < calls.length; j++) {
        const a = R[i], b = R[j], pad = 4;
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left) + pad, oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + pad;
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const up = calls[i], dn = calls[j];
        const ui = (a.top + a.bottom) <= (b.top + b.bottom) ? i : j, li = ui === i ? j : i;
        const shift = (k, dx, dy) => { const c = calls[k]; c.style.marginLeft = ((parseFloat(c.style.marginLeft) || 0) + dx) + 'px'; c.style.marginTop = ((parseFloat(c.style.marginTop) || 0) + dy) + 'px'; };
        if (oy <= ox) { shift(ui, 0, -oy / 2); shift(li, 0, oy / 2); }
        else { const leftIsI = (a.left + a.right) <= (b.left + b.right); shift(leftIsI ? i : j, -ox / 2, 0); shift(leftIsI ? j : i, ox / 2, 0); }
        R[i] = calls[i].getBoundingClientRect(); R[j] = calls[j].getBoundingClientRect();
      }
      // keep inside the hero
      calls.forEach((c, k) => { const r = c.getBoundingClientRect(); let dx = 0, dy = 0;
        if (r.left < H.left + 4) dx = H.left + 4 - r.left; else if (r.right > H.right - 4) dx = H.right - 4 - r.right;
        if (r.top < H.top + 4) dy = H.top + 4 - r.top; else if (r.bottom > H.bottom - 4) dy = H.bottom - 4 - r.bottom;
        if (dx || dy) { c.style.marginLeft = ((parseFloat(c.style.marginLeft) || 0) + dx) + 'px'; c.style.marginTop = ((parseFloat(c.style.marginTop) || 0) + dy) + 'px'; moved = true; } });
      if (!moved) break;
    }
  }
}
export const reportOpen = () => !!document.getElementById('fxReport');
export function refreshReport() { if (reportOpen()) draw(); }

// v16.2: "Save as PDF" builds a one-page A4 landscape PDF in the browser (html2canvas + jsPDF, both vendored) and downloads it.
// The report is cloned off-screen at a fixed landscape size with the light print style. window.print() stays as the fallback.
let libP = null;
function loadLib(src, ready) {
  if (ready()) return Promise.resolve();
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = () => ready() ? res() : rej(new Error(src)); s.onerror = () => rej(new Error(src)); document.head.appendChild(s); });
}
function loadLibs() { return libP ||= Promise.all([loadLib('vendor/html2canvas.min.js', () => !!window.html2canvas), loadLib('vendor/jspdf.umd.min.js', () => !!window.jspdf?.jsPDF)]).catch(e => { libP = null; throw e; }); }
// put a 3D snapshot on a light background: near-black pixels become light grey-blue
function lighten(img) {
  return new Promise(res => {
    const go = () => { try {
      const w = img.naturalWidth, h = img.naturalHeight; if (!w) return res();
      const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, w, h), p = d.data;
      for (let i = 0; i < p.length; i += 4) { const L = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
        if (L < 34) { const t = L / 34; p[i] = 236 + t * 8; p[i + 1] = 241 + t * 6; p[i + 2] = 247 + t * 4; }
        else { p[i] = Math.min(255, p[i] * 1.12 + 10); p[i + 1] = Math.min(255, p[i + 1] * 1.12 + 10); p[i + 2] = Math.min(255, p[i + 2] * 1.12 + 10); } }
      g.putImageData(d, 0, 0); res(c.toDataURL('image/jpeg', 0.9));
    } catch (e) { res(); } };
    if (img.complete) go(); else { img.onload = go; img.onerror = () => res(); }
  });
}
async function savePdf(btn) {
  if (!engineBacked(side)) { btn.disabled = true; return; } // v17.0 H1
  const src = document.querySelector('#fxReport .rp'); if (!src) return window.print();
  const old = btn.innerHTML; btn.disabled = true; btn.textContent = T('Preparing PDF…');
  let host = null;
  try {
    await loadLibs();
    const W = 1400, H = 990;
    host = document.createElement('div'); host.id = 'fxReportPdfHost';
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + W + 'px;height:' + H + 'px;background:#fff;overflow:hidden;z-index:-1;';
    const wrap = document.createElement('div'); wrap.id = 'fxReportPdf'; wrap.className = 'rp-pdf';
    const clone = src.cloneNode(true);
    const sc = src.querySelectorAll('canvas'), dc = clone.querySelectorAll('canvas');
    dc.forEach((c, i) => { const im = document.createElement('img'); im.src = sc[i].toDataURL('image/png'); im.className = c.className; im.alt = ''; c.replaceWith(im); });
    clone.querySelectorAll('.no-print').forEach(e => e.remove());
    wrap.appendChild(clone); host.appendChild(wrap); document.body.appendChild(host);
    await Promise.all([...clone.querySelectorAll('.rp-vgrid img, .rp-iso')].map(async im => { const u = await lighten(im); if (u) im.src = u; }));
    await Promise.all([...clone.querySelectorAll('img')].map(im => im.decode ? im.decode().catch(() => {}) : null));
    // v17.0 L2: the clone carries any phone-viewport label offsets from the live report; clear them and lay the labels out again at the 1400 px PDF width
    clone.querySelectorAll('.rp-call').forEach(c => { c.style.marginTop = ''; c.style.marginLeft = ''; });
    separateReportCalls(clone);
    const ch = clone.scrollHeight; if (ch > H) { const k = H / ch; clone.style.transformOrigin = 'top left'; clone.style.transform = 'scale(' + k + ')'; clone.style.width = (W / k) + 'px'; }
    const cv = await window.html2canvas(wrap, { backgroundColor: '#ffffff', scale: 2, width: W, height: H, windowWidth: W, windowHeight: H, logging: false });
    const pdf = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    pdf.addImage(cv.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, 297, 210, undefined, 'FAST');
    const nm = (ctx?.cust?.()?.name || 'customer').replace(/[^\w\-]+/g, '_');
    pdf.save('Fixifoot-fit-report-' + nm + '-' + side + '.pdf');
  } catch (e) { console.warn('PDF download failed, using print', e); window.print(); }
  finally { host?.remove(); btn.disabled = false; btn.innerHTML = old; }
}

// v16.2 item 8: the viewing-angle thumbnails were too dark on screen. Brighten the snapshot (foot lifted, dark background kept navy, not black).
function brighten(img) {
  if (img.dataset.bright || !img.src.startsWith('data:')) return; img.dataset.bright = '1';
  const go = () => { try {
    const w = img.naturalWidth, h = img.naturalHeight; if (!w) return;
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, w, h), p = d.data;
    for (let i = 0; i < p.length; i += 4) { const L = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
      if (L < 30) { p[i] = 16 + L * 0.5; p[i + 1] = 30 + L * 0.7; p[i + 2] = 52 + L * 0.9; }
      else { const f = v => Math.min(255, 255 * Math.pow(v / 255, 0.62) * 1.05); p[i] = f(p[i]); p[i + 1] = f(p[i + 1]); p[i + 2] = f(p[i + 2]); } }
    g.putImageData(d, 0, 0); img.src = c.toDataURL('image/jpeg', 0.9);
  } catch (e) {} };
  if (img.complete && img.naturalWidth) go(); else img.addEventListener('load', go, { once: true });
}
