// Fixifoot v20 – customer diagnosis screen (#s-analysis), portrait assessment PDF + share bar.
// Data rule: every number shown comes from the engine "diagnostics" object (contract: foot_health_score, score_band,
// left_score, right_score, asymmetry, pronation, hotspots, recommendation, before_after) or from measurements already
// in app state. Nothing is estimated or invented here; a missing field hides its element.
import { drawFootprint } from './geometry.js';

const A = () => window.__fixiApp;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isNum = v => typeof v === 'number' && isFinite(v);
const num = v => (isNum(v) ? v : (typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : null));
const pct = v => { const n = num(v); return n == null ? null : (Math.round(n * 10) / 10) + '%'; };
const mm = v => { const n = num(v); return n == null ? null : (Math.round(n * 10) / 10) + ' mm'; };
const MODELS = { everyday: 'Everyday', sport: 'Sport', work: 'Work & Stand' };
const LR = ['L', 'R'];
const sideName = s => (s === 'L' ? 'Left' : 'Right');

/* ---------------- diagnostics store ---------------- */
// Engine responses are kept per foot (fit3d engineFor -> captureEngineDiagnostics). A pair response (/analyze-pair)
// carries left/right inside pronation/hotspots/before_after; a single-foot response carries the direct object.
const store = { pair: null, L: null, R: null };
export function captureEngineDiagnostics(side, res) {
  const d = res && typeof res === 'object' ? (res.diagnostics || res.analysis?.diagnostics || null) : null;
  if (!d || typeof d !== 'object') return;
  const paired = ['pronation', 'hotspots', 'before_after'].some(k => d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && (d[k].left || d[k].right)) || d.asymmetry;
  if (paired) store.pair = d; else if (side === 'L' || side === 'R') store[side] = d;
  try { if ($('#s-analysis')?.classList.contains('active')) renderV20Analysis(); } catch (e) { console.warn('v20 refresh', e); }
}
function perSide(d, key, sd) {
  const x = d?.[key]; if (!x || typeof x !== 'object') return null;
  if (Array.isArray(x)) return x;
  if ('left' in x || 'right' in x) return x[sd === 'L' ? 'left' : 'right'] ?? null;
  return x; // single-foot response: direct object
}
// Returns { d, sides: scanned sides, get(key, sd) } or null when no engine diagnostics exist.
export function getDiagnostics() {
  const st = A()?.state; if (!st) return null;
  const sides = LR.filter(s => st.feet?.[s]);
  const mock = window.__fixiV20Diagnostics;
  let d = mock && typeof mock === 'object' ? mock : (st.diagnostics && typeof st.diagnostics === 'object' ? st.diagnostics : null);
  if (!d && store.pair) d = store.pair;
  if (!d) {
    const ls = LR.filter(s => store[s]);
    if (ls.length === 1) d = store[ls[0]];
    else if (ls.length === 2) { // two single-foot responses: merge per side, no pair-level fields are invented
      const [a, b] = [store.L, store.R];
      d = { ...a, pronation: { left: perSide(a, 'pronation', 'L'), right: perSide(b, 'pronation', 'R') }, hotspots: { left: perSide(a, 'hotspots', 'L'), right: perSide(b, 'hotspots', 'R') },
        before_after: { left: perSide(a, 'before_after', 'L'), right: perSide(b, 'before_after', 'R') }, left_score: num(a.left_score) ?? num(a.foot_health_score), right_score: num(b.right_score) ?? num(b.foot_health_score),
        foot_health_score: null, score_band: null, asymmetry: null, recommendation: a.recommendation || b.recommendation || null, _merged: true };
    }
  }
  if (!d) return null;
  const single = sides.length === 1 ? sides[0] : null;
  return { d, sides, single, side: sd => perSide(d, 'pronation', sd), raw: d };
}

/* ---------------- view model (only real values) ---------------- */
function scoreColor(v) { return v >= 85 ? '#34D399' : v >= 70 ? '#22D3EE' : v >= 50 ? '#FBBF24' : '#F87171'; }
function scoreBandByRange(v) { return v >= 85 ? 'Optimal Alignment' : v >= 70 ? 'Good Support' : v >= 50 ? 'Needs Support' : 'High Strain'; }
function modelOf(rec) {
  if (!rec) return null;
  const id = String(rec.model || '').toLowerCase().trim();
  if (MODELS[id]) return { id, label: MODELS[id] };
  const lab = String(rec.model_label || '').toLowerCase();
  const k = Object.keys(MODELS).find(m => lab.startsWith(m));
  return k ? { id: k, label: MODELS[k] } : null;
}
function offloadsOf(rec) {
  return (Array.isArray(rec?.offloads) ? rec.offloads : []).filter(o => o && o.auto_suggested !== false).map(o => {
    const id = String(o.id || '').toLowerCase();
    const label = id.includes('heel') ? 'Heel Spur Relief' : id.includes('met') ? 'Metatarsal Offload' : (o.label || null);
    return label ? { id, label, reason: o.reason || '' } : null;
  }).filter(Boolean);
}
function findingsOf(rec) {
  return (Array.isArray(rec?.top_findings) ? rec.top_findings : []).filter(f => f && (f.title || f.value)).slice(0, 3);
}
function sentenceOf(d) {
  const f = findingsOf(d.recommendation).find(x => x.note);
  return f?.note || d.recommendation?.reason || '';
}
function baRows(ba) {
  if (!ba || typeof ba !== 'object') return null;
  const rows = [];
  const pair = (label, b, a) => { const B = pct(b), Aa = pct(a); if (B != null || Aa != null) rows.push({ label, before: B, after: Aa }); };
  pair('Arch contact', ba.arch_contact_before_pct, ba.arch_contact_after_pct);
  pair('Alignment stability', ba.alignment_stability_before_pct, ba.alignment_stability_after_pct);
  const red = (label, v) => { const p = pct(v); if (p != null) rows.push({ label, reduction: p }); };
  red('Heel peak pressure reduction', ba.heel_peak_reduction_pct);
  red('Forefoot peak pressure reduction', ba.forefoot_peak_reduction_pct);
  return rows.length ? rows : null;
}
function measuredBalance(sides) { // fallback: measured scan values already in app state (no engine asymmetry)
  const st = A().state; if (sides.length < 2) return null;
  const L = st.feet.L, R = st.feet.R; if (!L || !R) return null;
  const out = [];
  if (isNum(L.length) && isNum(R.length)) out.push('Length: Left ' + L.length + ' mm · Right ' + R.length + ' mm');
  if (isNum(L.width) && isNum(R.width)) out.push('Width: Left ' + L.width + ' mm · Right ' + R.width + ' mm');
  return out.length ? out : null;
}

/* ---------------- analysis screen ---------------- */
let cmpTab = 'before';
const ui = { side: null };
function ringSvg(v, size = 108) {
  const r = 50, C = 2 * Math.PI * r, col = scoreColor(v);
  return '<svg class="v20-ring" viewBox="0 0 120 120" width="' + size + '" height="' + size + '" aria-hidden="true"><circle cx="60" cy="60" r="' + r + '" class="v20-ring-bg"/>' +
    '<circle cx="60" cy="60" r="' + r + '" class="v20-ring-fg" stroke="' + col + '" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + (C * (1 - Math.max(0, Math.min(100, v)) / 100)).toFixed(2) + '"/></svg>';
}
function footCanvasHtml(sd, cls) { return '<figure class="v20-foot"><canvas data-v20foot="' + sd + '" data-cls="' + cls + '" width="200" height="300"></canvas><figcaption>' + sideName(sd) + ' foot</figcaption></figure>'; }
function paintFeet(root) {
  const st = A().state;
  $$('canvas[data-v20foot]', root).forEach(cv => {
    const sd = cv.dataset.v20foot, f = st.feet[sd]; if (!f) return;
    try { drawFootprint(cv, { archType: A().archOf(sd), peak: f.peakForefootPressure, side: sd, W: f.width || 100 }); } catch (e) { console.warn('v20 footprint', e); }
  });
}
function moveOldCard(into) {
  const sec = $('#s-analysis'), card = sec?.querySelector('.rx-card.result-card'), body = $('#analysisClinicalAcc .t-acc-body');
  const seg = $('#analysisSideSeg');
  if (!card || !body) return;
  if (into) {
    if (card.parentElement !== body) body.insertBefore(card, body.firstChild);
    if (seg && seg.parentElement !== body) body.insertBefore(seg, card);
    card.classList.add('v20-in-acc');
  } else {
    const acc = $('#analysisClinicalAcc');
    if (seg && seg.parentElement !== sec) sec.insertBefore(seg, card.parentElement === sec ? card : acc);
    if (card.parentElement !== sec) sec.insertBefore(card, acc);
    card.classList.remove('v20-in-acc');
  }
}

export function renderV20Analysis() {
  const sec = $('#s-analysis'); if (!sec || !A()?.state) return;
  let host = $('#v20Diag');
  if (!host) { host = document.createElement('div'); host.id = 'v20Diag'; host.className = 'v20-diag'; sec.querySelector('h2')?.after(host); }
  const D = getDiagnostics();
  const share = ensureShareBars();
  if (!D) { // live engine has no diagnostics yet: keep the v19.6 screen exactly as it was
    host.innerHTML = ''; host.classList.add('hidden'); sec.classList.remove('v20-on'); moveOldCard(false);
    
    return;
  }
  const { d, sides } = D;
  sec.classList.add('v20-on'); host.classList.remove('hidden'); moveOldCard(true);
  if (!ui.side || !sides.includes(ui.side)) ui.side = sides[0] || A().state.side;
  const score = num(d.foot_health_score);
  const band = typeof d.score_band === 'string' && d.score_band.trim() ? d.score_band : (score != null ? scoreBandByRange(score) : '');
  const sentence = sentenceOf(d);
  const ls = num(d.left_score), rs = num(d.right_score);
  const rec = d.recommendation || null, findings = findingsOf(rec), offs = offloadsOf(rec), model = modelOf(rec);

  // A. hero
  let hero = '';
  if (score != null || sides.length) {
    hero = '<section class="v20-hero" aria-label="Foot Health Score">' +
      (score != null ? '<div class="v20-score" role="img" aria-label="Foot Health Score ' + Math.round(score) + ' out of 100">' + ringSvg(score) + '<div class="v20-score-val"><b style="color:' + scoreColor(score) + '">' + Math.round(score) + '</b><small>/100</small></div></div>' : '') +
      '<div class="v20-hero-txt"><span class="v20-kicker">Foot Health Score</span>' +
      (band ? '<h3 class="v20-band"' + (score != null ? ' style="color:' + scoreColor(score) + '"' : '') + '>' + esc(band) + '</h3>' : '') +
      (sentence ? '<p class="v20-sentence">' + esc(sentence) + '</p>' : '') +
      (sides.length > 1 && (ls != null || rs != null) ? '<div class="v20-sidescore">' + (ls != null ? '<span>Left foot <b>' + Math.round(ls) + '</b></span>' : '') + (rs != null ? '<span>Right foot <b>' + Math.round(rs) + '</b></span>' : '') + '</div>' : '') +
      (sides.length > 1 ? '<div class="v20-seg" role="group" aria-label="Foot">' + sides.map(s => '<button type="button" class="v20-seg-btn' + (s === ui.side ? ' on' : '') + '" data-v20side="' + s + '" aria-pressed="' + (s === ui.side) + '">' + sideName(s) + ' foot</button>').join('') + '</div>' : '') +
      '</div></section>';
  }

  // B. exactly the engine's top findings (max 3)
  let finds = '';
  if (findings.length) {
    const asym = d.asymmetry && typeof d.asymmetry === 'object' ? d.asymmetry : null;
    const bal = !asym ? measuredBalance(sides) : null;
    finds = '<section class="v20-findings" aria-label="Key findings">' + findings.map((f, i) => {
      const st = String(f.status || '').toLowerCase();
      const isLoad = f.id === 'load' || i === findings.length - 1;
      const isBal = f.id === 'asymmetry';
      let extra = '';
      if (isBal && asym) {
        const bits = [];
        if (mm(asym.arch_height_diff_mm)) bits.push('Arch height difference ' + mm(asym.arch_height_diff_mm));
        if (mm(asym.length_diff_mm)) bits.push('Length difference ' + mm(asym.length_diff_mm));
        if (mm(asym.width_diff_mm)) bits.push('Width difference ' + mm(asym.width_diff_mm));
        if (bits.length) extra += '<p class="v20-f-delta">' + bits.map(esc).join(' · ') + '</p>';
      } else if (isBal && bal) extra += '<p class="v20-f-delta">' + bal.map(esc).join(' · ') + ' <small>(measured from scan)</small></p>';
      if (isLoad && offs.length) extra += '<div class="v20-pills">' + offs.map(o => '<span class="v20-pill">' + esc(o.label) + '</span>').join('') + '</div>';
      return '<article class="v20-find st-' + esc(st || 'info') + '"><span class="v20-f-title">' + esc(f.title || '') + '</span><b class="v20-f-value">' + esc(f.value || '') + '</b>' + (f.note ? '<p class="v20-f-note">' + esc(f.note) + '</p>' : '') + extra + '</article>';
    }).join('') + '</section>';
  }

  // C. Without Support vs With Fixifoot
  let cmp = '';
  const baSides = sides.filter(s => baRows(perSide(d, 'before_after', s)));
  if (baSides.length) {
    const col = (kind) => '<div class="v20-cmp-col v20-' + kind + (cmpTab === kind ? ' on' : '') + '" data-cmpcol="' + kind + '"><h4>' + (kind === 'before' ? 'Without Support' : 'With Fixifoot') + '</h4>' +
      '<div class="v20-feet">' + baSides.map(s => footCanvasHtml(s, kind)).join('') + '</div>' +
      '<ul class="v20-cmp-list">' + baSides.map(s => { const rows = baRows(perSide(d, 'before_after', s)); return rows.filter(r => r.before !== undefined).map(r => { const v = kind === 'before' ? r.before : r.after; return v != null ? '<li>' + (baSides.length > 1 ? sideName(s) + ' · ' : '') + esc(r.label) + ' <b>' + v + '</b></li>' : ''; }).join('') +
        (kind === 'after' ? rows.filter(r => r.reduction).map(r => '<li class="v20-red">' + (baSides.length > 1 ? sideName(s) + ' · ' : '') + esc(r.label) + ' <b>−' + r.reduction + '</b></li>').join('') : ''); }).join('') + '</ul></div>';
    cmp = '<section class="v20-cmp" aria-label="Without Support versus With Fixifoot"><div class="v20-cmp-head"><h3>Without Support vs With Fixifoot</h3>' +
      '<div class="v20-seg v20-cmp-tabs" role="tablist"><button type="button" role="tab" class="v20-seg-btn' + (cmpTab === 'before' ? ' on' : '') + '" data-cmptab="before">Without Support</button><button type="button" role="tab" class="v20-seg-btn' + (cmpTab === 'after' ? ' on' : '') + '" data-cmptab="after">With Fixifoot</button></div></div>' +
      '<div class="v20-cmp-grid">' + col('before') + col('after') + '</div>' +
      '<p class="v20-cmp-note tiny">Foot outlines are illustrations of your measured arch type; percentages are from your scan analysis.</p></section>';
  }

  // D. recommendation
  let recH = '';
  if (model) {
    recH = '<section class="v20-rec" aria-label="Recommended model"><div class="v20-rec-txt"><span class="v20-kicker">Recommended for your feet</span><h3>' + esc(model.label) + '</h3>' +
      (rec.reason ? '<p>' + esc(rec.reason) + '</p>' : '') +
      (offs.length ? '<div class="v20-pills">' + offs.map(o => '<span class="v20-pill" title="' + esc(o.reason) + '">+ ' + esc(o.label) + '</span>').join('') + '</div>' : '') +
      '</div><button type="button" class="btn primary big v20-cta" data-v20model="' + model.id + '">Continue with ' + esc(model.label) + '</button></section>';
  }
  host.innerHTML = hero + finds + cmp + recH;
  paintFeet(host);
  $$('[data-v20side]', host).forEach(b => b.onclick = () => { ui.side = b.dataset.v20side; A().state.side = ui.side; A().show('s-analysis'); });
  $$('[data-cmptab]', host).forEach(b => b.onclick = () => { cmpTab = b.dataset.cmptab; renderV20Analysis(); });
  const cta = $('[data-v20model]', host);
  if (cta) cta.onclick = () => {
    const p = A().R.PRODUCTS.find(x => x.id === cta.dataset.v20model);
    if (p) { const s = A().state; if (s.product?.id !== p.id) { s.product = p; s.color = p.colors?.[0]; s.strapColor = p.strapColors?.[0]; } if (s.design) s.design.productId = p.id; }
    A().show('s-health'); // continues the existing flow (questions -> products, where the chosen model stays selected)
  };
}

/* ---------------- share bars ---------------- */
function shareBarHtml(id) {
  return '<div class="v20-share" id="' + id + '" role="group" aria-label="Share your assessment">' +
    '<button type="button" class="btn ghost v20-sh-pdf" data-v20share="pdf">⇩ Download PDF</button>' +
    '<button type="button" class="btn ghost v20-sh-wa" data-v20share="wa">Send via WhatsApp</button>' +
    '<button type="button" class="btn ghost v20-sh-mail" data-v20share="mail">Send via Email</button></div>';
}
function ensureShareBars() {
  const out = {};
  const sec = $('#s-analysis'), acc = $('#analysisClinicalAcc');
  if (sec && acc && !$('#v20ShareAnalysis')) { acc.insertAdjacentHTML('afterend', shareBarHtml('v20ShareAnalysis')); bindShare($('#v20ShareAnalysis')); }
  out.analysis = $('#v20ShareAnalysis');
  const th = $('#thanks .thanks-card');
  if (th && !$('#v20ShareThanks')) { const anchor = $('#thanksReceipt'); anchor.insertAdjacentHTML('afterend', shareBarHtml('v20ShareThanks')); bindShare($('#v20ShareThanks')); }
  return out;
}
function bindShare(bar) {
  if (!bar) return;
  bar.querySelectorAll('[data-v20share]').forEach(b => b.onclick = () => shareAction(b.dataset.v20share, b));
}
export function mountReportShare(acts) {
  if (!acts || acts.querySelector('.v20-share')) return;
  const span = document.createElement('span'); span.innerHTML = shareBarHtml('v20ShareReport');
  const bar = span.firstElementChild; acts.insertBefore(bar, acts.firstChild); bindShare(bar);
}

/* ---------------- summary text (real values only) ---------------- */
function orderInfo() {
  const id = ($('#thanksNo')?.textContent || '').replace(/^Order no\.\s*/, '').trim();
  return { orderId: id || null, name: ($('#custName')?.value || '').trim() || null, email: ($('#custEmail')?.value || '').trim() || null, phone: ($('#custPhone')?.value || '').trim() || null };
}
const fmtD = dt => dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
function guaranteeDates() { const now = new Date(), until = new Date(now.getTime() + 30 * 86400000); return { issued: fmtD(now), until: fmtD(until) }; }
export function summaryText() {
  const D = getDiagnostics(), o = orderInfo(), g = guaranteeDates(), lines = ['Your Fixifoot Foot Assessment'];
  if (o.orderId) lines.push('Order: ' + o.orderId);
  if (D) {
    const d = D.d, s = num(d.foot_health_score);
    if (s != null) lines.push('Foot Health Score: ' + Math.round(s) + '/100' + (d.score_band ? ' (' + d.score_band + ')' : ''));
    findingsOf(d.recommendation).forEach(f => lines.push('• ' + [f.title, f.value].filter(Boolean).join(': ')));
    const m = modelOf(d.recommendation); if (m) lines.push('Recommended model: ' + m.label);
    offloadsOf(d.recommendation).forEach(x => lines.push('Suggested: ' + x.label));
  } else {
    const st = A().state, sides = LR.filter(s => st.feet?.[s]);
    sides.forEach(s => { const f = st.feet[s]; lines.push(sideName(s) + ' foot: ' + A().R.ARCH_FRIENDLY[A().archOf(s)] + (isNum(f.length) ? ' · ' + f.length + ' mm' : '')); });
  }
  lines.push('30-Day Comfort & Free Reprint Guarantee – valid until ' + g.until + '.');
  lines.push('Comfort product – not a medical diagnosis. fixifoot.ph');
  return lines.join('\n');
}

/* ---------------- portrait assessment PDF (clean white) ---------------- */
function pdfHtml() {
  const D = getDiagnostics(), st = A().state, o = orderInfo(), g = guaranteeDates();
  const sides = LR.filter(s => st.feet?.[s]);
  const d = D?.d || null;
  const score = d ? num(d.foot_health_score) : null;
  const findings = d ? findingsOf(d.recommendation) : [];
  const model = d ? modelOf(d.recommendation) : null;
  const offs = d ? offloadsOf(d.recommendation) : [];
  const ls = d ? num(d.left_score) : null, rs = d ? num(d.right_score) : null;
  const asym = d?.asymmetry && typeof d.asymmetry === 'object' ? d.asymmetry : null;
  const C = 2 * Math.PI * 50;
  const ring = score == null ? '' : '<div class="v20p-score"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="50" class="bg"/><circle cx="60" cy="60" r="50" class="fg" stroke="' + (score >= 70 ? '#0E7490' : score >= 50 ? '#B45309' : '#B91C1C') + '" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + (C * (1 - score / 100)).toFixed(2) + '"/></svg><div><b>' + Math.round(score) + '</b><small>/100</small></div></div>';
  const meas = sides.map(s => { const f = st.feet[s]; return '<div class="v20p-lr"><small>' + sideName(s) + ' foot</small><b>' + esc(A().R.ARCH_FRIENDLY[A().archOf(s)]) + '</b><span>' + (isNum(f.length) ? f.length + ' mm long' : '') + (isNum(f.width) ? ' · ' + f.width + ' mm wide' : '') + '</span></div>'; }).join('');
  const baSides = d ? sides.filter(s => baRows(perSide(d, 'before_after', s))) : [];
  const baTable = baSides.length ? '<table class="v20p-ba"><thead><tr><th></th>' + baSides.map(s => '<th colspan="2">' + sideName(s) + ' foot</th>').join('') + '</tr><tr><th></th>' + baSides.map(() => '<th>Without Support</th><th>With Fixifoot</th>').join('') + '</tr></thead><tbody>' +
    [['Arch contact', 'arch_contact_before_pct', 'arch_contact_after_pct'], ['Alignment stability', 'alignment_stability_before_pct', 'alignment_stability_after_pct']].map(([lab, b, a]) => '<tr><td>' + lab + '</td>' + baSides.map(s => { const x = perSide(d, 'before_after', s); return '<td>' + (pct(x[b]) ?? '–') + '</td><td>' + (pct(x[a]) ?? '–') + '</td>'; }).join('') + '</tr>').join('') +
    [['Heel peak pressure reduction', 'heel_peak_reduction_pct'], ['Forefoot peak pressure reduction', 'forefoot_peak_reduction_pct']].map(([lab, k]) => baSides.some(s => pct(perSide(d, 'before_after', s)[k]) != null) ? '<tr><td>' + lab + '</td>' + baSides.map(s => '<td colspan="2">' + (pct(perSide(d, 'before_after', s)[k]) != null ? '−' + pct(perSide(d, 'before_after', s)[k]) : '–') + '</td>').join('') + '</tr>' : '').join('') +
    '</tbody></table>' : '';
  return '<div class="v20p">' +
    '<header class="v20p-head"><div class="v20p-brand"><b>FIXIFOOT</b><small>PHILIPPINES</small></div><div class="v20p-title"><h1>Personal Foot Assessment &amp; Prescription</h1></div>' +
    '<div class="v20p-meta">' + (o.name ? '<div><small>Customer</small><b>' + esc(o.name) + '</b></div>' : '') + '<div><small>Date</small><b>' + g.issued + '</b></div>' + (o.orderId ? '<div><small>Order</small><b>' + esc(o.orderId) + '</b></div>' : '') + '</div></header>' +
    (score != null || findings.length || model ? '<section class="v20p-band">' + (score != null ? '<div class="v20p-scorebox">' + ring + '<div><small>Foot Health Score</small>' + (d.score_band ? '<b class="v20p-bandlbl">' + esc(d.score_band) + '</b>' : '') + (sides.length > 1 && (ls != null || rs != null) ? '<span>' + (ls != null ? 'Left ' + Math.round(ls) : '') + (ls != null && rs != null ? ' · ' : '') + (rs != null ? 'Right ' + Math.round(rs) : '') + '</span>' : '') + '</div></div>' : '') +
      (findings.length ? '<div class="v20p-finds">' + findings.map(f => '<div><small>' + esc(f.title || '') + '</small><b>' + esc(f.value || '') + '</b>' + (f.note ? '<p>' + esc(f.note) + '</p>' : '') + '</div>').join('') + '</div>' : '') +
      (model ? '<div class="v20p-rec"><small>Recommended model</small><b>' + esc(model.label) + '</b>' + (d.recommendation?.reason ? '<p>' + esc(d.recommendation.reason) + '</p>' : '') + (offs.length ? '<div>' + offs.map(x => '<span class="v20p-pill">' + esc(x.label) + '</span>').join('') + '</div>' : '') + '</div>' : '') +
    '</section>' : '') +
    '<section class="v20p-cmp"><h2>Left &amp; Right comparison</h2><div class="v20p-feet">' + sides.map(s => '<figure><canvas data-v20foot="' + s + '" width="200" height="300"></canvas><figcaption>' + sideName(s) + ' foot</figcaption></figure>').join('') + '</div><div class="v20p-lrs">' + meas + '</div>' +
      (asym?.summary ? '<p class="v20p-asym">' + esc(asym.summary) + '</p>' : '') +
      (baTable ? '<h2>Without Support vs With Fixifoot</h2>' + baTable : '') + '</section>' +
    '<section class="v20p-guar"><div class="v20p-seal" aria-hidden="true">✓</div><div><h2>30-Day Comfort &amp; Free Reprint Guarantee</h2>' +
      '<p>Your Fixifoot insoles are 3D-printed to your exact foot scan. If they don\'t feel right within 30 days of delivery, visit any Fixifoot Philippines clinic for a complimentary adjustment or one free reprint.</p>' +
      '<div class="v20p-gmeta">' + (o.orderId ? '<span>Order ID: <b>' + esc(o.orderId) + '</b></span>' : '') + '<span>Issued: <b>' + g.issued + '</b></span><span>Valid Until: <b>' + g.until + '</b></span><span>Fixifoot Philippines</span></div></div></section>' +
    '<footer class="v20p-foot">Comfort product – not a medical diagnosis. · fixifoot.ph</footer></div>';
}
let libP = null;
function loadLib(src, ready) { return new Promise((res, rej) => { if (ready()) return res(); const s = document.createElement('script'); s.src = src; s.onload = () => ready() ? res() : rej(new Error(src)); s.onerror = () => rej(new Error(src)); document.head.appendChild(s); }); }
function loadLibs() { return libP ||= Promise.all([loadLib('vendor/html2canvas.min.js', () => !!window.html2canvas), loadLib('vendor/jspdf.umd.min.js', () => !!window.jspdf?.jsPDF)]).catch(e => { libP = null; throw e; }); }
export async function buildAssessmentPdf() {
  await loadLibs();
  const W = 794, H = 1123; // A4 portrait @96dpi
  const host = document.createElement('div'); host.id = 'v20PdfHost';
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + W + 'px;height:' + H + 'px;background:#fff;overflow:hidden;';
  host.innerHTML = pdfHtml(); document.body.appendChild(host);
  try {
    paintFeet(host);
    const page = host.firstElementChild;
    const ch = page.scrollHeight; if (ch > H) { const k = H / ch; page.style.transformOrigin = 'top left'; page.style.transform = 'scale(' + k + ')'; page.style.width = (W / k) + 'px'; }
    const cv = await window.html2canvas(host, { backgroundColor: '#ffffff', scale: 2, width: W, height: H, windowWidth: W, windowHeight: H, logging: false });
    const pdf = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    pdf.addImage(cv.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    const blob = pdf.output('blob');
    const nm = (orderInfo().name || 'customer').replace(/[^\w\-]+/g, '_');
    return { blob, name: 'Fixifoot-foot-assessment-' + nm + '.pdf' };
  } finally { host.remove(); }
}
function saveBlob(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
const toast = (m, t) => A()?.toast?.(m, t);

async function shareAction(kind, btn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Preparing…';
  let pdf = null;
  try { pdf = await buildAssessmentPdf(); } catch (e) { console.warn('v20 pdf', e); }
  btn.disabled = false; btn.textContent = old;
  const text = summaryText();
  if (kind === 'pdf') { if (pdf) { saveBlob(pdf.blob, pdf.name); toast('Assessment PDF downloaded'); } else toast('Could not create the PDF', 4000); return; }
  if (kind === 'wa') {
    if (pdf && navigator.canShare && navigator.share) {
      const file = new File([pdf.blob], pdf.name, { type: 'application/pdf' });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Your Fixifoot Foot Assessment', text }); return; }
        catch (e) { if (e && e.name === 'AbortError') return; }
      }
    }
    if (pdf) saveBlob(pdf.blob, pdf.name);
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
    if (pdf) toast('PDF downloaded – attach it in WhatsApp');
    return;
  }
  if (kind === 'mail') {
    if (pdf) saveBlob(pdf.blob, pdf.name);
    const to = orderInfo().email || '';
    location.href = 'mailto:' + encodeURIComponent(to) + '?subject=' + encodeURIComponent('Your Fixifoot Foot Assessment') + '&body=' + encodeURIComponent(text + (pdf ? '\n\n(Your PDF report was downloaded – please attach it to this email.)' : ''));
    if (pdf) toast('PDF downloaded – attach it to the email');
  }
}

/* ---------------- report.js hook: assessment block inside the customer fit report ---------------- */
export function reportAssessmentHtml() {
  const D = getDiagnostics(); if (!D) return '';
  const d = D.d, sides = D.sides, score = num(d.foot_health_score), findings = findingsOf(d.recommendation), model = modelOf(d.recommendation), offs = offloadsOf(d.recommendation);
  const ls = num(d.left_score), rs = num(d.right_score);
  if (score == null && !findings.length && !model) return '';
  return '<section class="rp-c v20-rp-assess"><h3>Foot Assessment</h3><div class="v20-rp-in">' +
    (score != null ? '<div class="v20-rp-score">' + ringSvg(score, 64).replace(/v20-ring/g, 'v20-ring v20-rp-ring') + '<div class="v20-rp-sv"><b>' + Math.round(score) + '</b><small>/100</small></div></div><div class="v20-rp-band">' + (d.score_band ? '<b>' + esc(d.score_band) + '</b>' : '') + (sides.length > 1 && (ls != null || rs != null) ? '<small>' + (ls != null ? 'Left ' + Math.round(ls) : '') + (ls != null && rs != null ? ' · ' : '') + (rs != null ? 'Right ' + Math.round(rs) : '') + '</small>' : '') + '</div>' : '') +
    findings.map(f => '<div class="v20-rp-f"><small>' + esc(f.title || '') + '</small><b>' + esc(f.value || '') + '</b></div>').join('') +
    (model ? '<div class="v20-rp-f v20-rp-rec"><small>Recommended model</small><b>' + esc(model.label) + '</b>' + (offs.length ? '<span>' + offs.map(x => esc(x.label)).join(' · ') + '</span>' : '') + '</div>' : '') +
    '</div></section>';
}
export function guaranteeHtml() {
  const o = orderInfo(), g = guaranteeDates();
  return '<section class="v20-rp-guar"><div class="v20p-seal" aria-hidden="true">✓</div><div><h3>30-Day Comfort &amp; Free Reprint Guarantee</h3>' +
    '<p>Your Fixifoot insoles are 3D-printed to your exact foot scan. If they don\'t feel right within 30 days of delivery, visit any Fixifoot Philippines clinic for a complimentary adjustment or one free reprint.</p>' +
    '<div class="v20p-gmeta">' + (o.orderId ? '<span>Order ID: <b>' + esc(o.orderId) + '</b></span>' : '') + '<span>Issued: <b>' + g.issued + '</b></span><span>Valid Until: <b>' + g.until + '</b></span><span>Fixifoot Philippines</span></div></div></section>';
}

function boot() {
  const start = () => { if (!A()) return setTimeout(start, 50); ensureShareBars(); if ($('#s-analysis')?.classList.contains('active')) renderV20Analysis();
    window.__fixiV20 = { renderV20Analysis, captureEngineDiagnostics, getDiagnostics, buildAssessmentPdf, summaryText, reportAssessmentHtml, guaranteeHtml, mountReportShare }; };
  start();
}
boot();
