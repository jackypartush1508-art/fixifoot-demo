import { kpiEvent, incompleteScanDetails, runSettingsStale } from './analysis21.js'; // v21 KPI
// Fixifoot v20 – customer diagnosis screen (#s-analysis), portrait assessment PDF + share bar.
// Data rule: every number shown comes from the engine "diagnostics" object (contract: foot_health_score, score_band,
// left_score, right_score, asymmetry, pronation, hotspots, recommendation, before_after) or from measurements already
// in app state. Nothing is estimated or invented here; a missing field hides its element.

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
  if (typeof d.score_summary === 'string' && d.score_summary.trim()) return d.score_summary.trim();
  const notes = findingsOf(d.recommendation).map(f => String(f.note || '').trim()).filter(Boolean);
  for (const t of [d.score_summary, d.summary]) {
    if (typeof t === 'string' && t.trim() && !notes.includes(t.trim())) return t.trim();
  }
  const v = num(d.foot_health_score); if (v == null) return '';
  if (v >= 85) return 'Your overall scan results are in the optimal range.';
  if (v >= 70) return 'Your overall scan results are in a good range, with some areas to support.';
  if (v >= 50) return 'Your overall scan results suggest your feet would benefit from targeted support.';
  return 'Your overall scan results suggest areas of higher strain that would benefit from support.';
}
function measuredBalance(sides) { // fallback: measured scan values already in app state (no engine asymmetry)
  const st = A().state; if (sides.length < 2) return null;
  const L = st.feet.L, R = st.feet.R; if (!L || !R) return null;
  const out = [];
  if (isNum(L.length) && isNum(R.length)) out.push('Length: Left ' + L.length + ' mm · Right ' + R.length + ' mm');
  if (isNum(L.width) && isNum(R.width)) out.push('Width: Left ' + L.width + ' mm · Right ' + R.width + ' mm');
  return out.length ? out : null;
}


/* ---------------- comparison: neutral silhouettes + estimated metric bars ---------------- */
const clampPct = v => Math.max(0, Math.min(100, v));
function metricsOf(ba) {
  if (!ba || typeof ba !== 'object') return [];
  const rows = [];
  const pair = (label, b, a) => {
    const B = num(b), Aa = num(a); if (B == null && Aa == null) return;
    rows.push({ label, before: B, after: Aa, text: B != null && Aa != null ? pct(B) + ' → ' + pct(Aa) : B != null ? pct(B) + ' without support' : pct(Aa) + ' with Fixifoot' });
  };
  pair('Arch contact', ba.arch_contact_before_pct, ba.arch_contact_after_pct);
  const h = num(ba.heel_peak_reduction_pct);
  if (h != null) rows.push({ label: 'Heel pressure relief', before: null, after: Math.max(0, h), text: pct(h) });
  pair('Stability', ba.alignment_stability_before_pct, ba.alignment_stability_after_pct);
  return rows;
}
function zoneY(zone) {
  const z = String(zone || '').toLowerCase();
  if (/heel|rear|calc/.test(z)) return .13;
  if (/mid|arch/.test(z)) return .45;
  if (/fore|met|ball|toe|hallux|ray/.test(z)) return .72;
  return null;
}
function silhouette(d, sd, pdf = false) {
  const f = A().state.feet[sd] || {};
  const hs = perSide(d, 'hotspots', sd);
  const list = (Array.isArray(hs) ? hs : []).filter(h => h && ((Array.isArray(h.xy_mm) && h.xy_mm.length >= 2) || (h.xy_mm && typeof h.xy_mm === 'object')));
  const fill = pdf ? '#E6F1F4' : '#0E2A38', stroke = pdf ? '#7FA9B5' : '#1F4A5C';
  const dots = [], labels = [];
  list.slice(0, 4).forEach(h => {
    const raw = Array.isArray(h.xy_mm) ? h.xy_mm : [h.xy_mm.x, h.xy_mm.y];
    const x = num(raw[0]), y = num(raw[1]);
    const L = num(f.length), W = num(f.width);
    const z = zoneY(h.zone || h.label);
    let u = null, dx = 0;
    if (x != null && y != null && L && W && y >= 0 && y <= L && Math.abs(x) <= W / 2) {
      u = y / L;
      const consistent = z == null || Math.abs(u - z) <= .25;
      if (consistent) dx = (x / W) * 52;
      else u = null;
    }
    if (u == null) u = z;
    if (u == null) return;
    if (labels.length >= 0) {
      const yy = 158 - u * 146;
      const half = u < .3 ? 13 : u < .55 ? 12 : u < .82 ? 19 : 9;
      const xx = 36 + Math.max(-half, Math.min(half, dx));
      dots.push({ xx, yy });
      labels.push({ yy, label: h.label || h.zone || '' });
    }
  });
  // draw a right foot (big toe on the left); mirror so the left foot's big toe faces inward
  const mirror = sd === 'L' ? ' transform="translate(72 0) scale(-1 1)"' : '';
  const shape = '<g' + mirror + '><path class="v20-sil" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" d="M17 53 C12 38 19 29 35 29 C53 28 62 40 61 58 C60 73 53 82 48 98 C43 114 47 129 47 141 C47 154 40 160 31 160 C20 159 17 148 19 135 C21 120 24 111 22 96 C20 80 19 66 17 53 Z"/>' +
    [[20,18,8,10],[34,16,5.5,7],[44,19,4.5,6],[52,24,4,5],[58,31,3.5,4]].map(([cx,cy,rx,ry]) => '<ellipse class="v20-sil" cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.6"/>').join('') + '</g>' +
    dots.map(p => '<circle cx="' + p.xx.toFixed(1) + '" cy="' + p.yy.toFixed(1) + '" r="4.2" fill="#FBBF24" stroke="' + (pdf ? '#92400E' : '#071822') + '" stroke-width="1"/>').join('');
  // labels sit outside the silhouette to stay readable on narrow screens
  const sy = labels.map((l, i) => ({ ...l, i })).sort((a, b) => a.yy - b.yy);
  sy.forEach((l, i) => { l.ly = Math.max(l.yy, i ? sy[i - 1].ly + 24 : 12); });
  for (let i = sy.length - 1; i >= 0; i--) { const lim = i === sy.length - 1 ? 156 : sy[i + 1].ly - 24; if (sy[i].ly > lim) sy[i].ly = lim; }
  const ink = pdf ? '#0B1929' : '#F1F5F9';
  const outer = sd === 'L';
  const annotations = sy.map(l => {
    const p = dots[l.i], words = String(l.label).split(/\s+/).filter(Boolean), lines = [];
    words.forEach(w => { const last = lines.length - 1; if (last >= 0 && (lines[last] + ' ' + w).length <= 13) lines[last] += ' ' + w; else lines.push(w); });
    const shown = lines.length > 2 ? [lines[0], lines.slice(1).join(' ')] : lines;
    const tx = outer ? 74 : 74;
    return '<path d="M' + p.xx.toFixed(1) + ' ' + p.yy.toFixed(1) + ' L70 ' + l.ly.toFixed(1) + '" fill="none" stroke="' + (pdf ? '#92400E' : '#FBBF24') + '" stroke-width=".8" opacity=".7"/>' +
      '<text x="' + tx + '" y="' + (l.ly + 3 - (shown.length - 1) * 6).toFixed(1) + '" font-size="11" fill="' + ink + '">' + shown.map((t, k) => '<tspan x="' + tx + '" dy="' + (k ? 12 : 0) + '">' + esc(t) + '</tspan>').join('') + '</text>';
  }).join('');
  // Keep both silhouettes balanced: left foot labels on its outer (left) side, right foot labels on its outer (right) side.
  let inner = '<g transform="translate(8 0)">' + shape + annotations + '</g>';
  if (outer) {
    inner = '<g transform="translate(84 0)">' + shape + '</g>' + sy.map(l => {
      const p = dots[l.i], words = String(l.label).split(/\s+/).filter(Boolean), lines = [];
      words.forEach(w => { const last = lines.length - 1; if (last >= 0 && (lines[last] + ' ' + w).length <= 13) lines[last] += ' ' + w; else lines.push(w); });
      const shown = lines.length > 2 ? [lines[0], lines.slice(1).join(' ')] : lines;
      return '<path d="M' + (p.xx + 84).toFixed(1) + ' ' + p.yy.toFixed(1) + ' L84 ' + l.ly.toFixed(1) + '" fill="none" stroke="' + (pdf ? '#92400E' : '#FBBF24') + '" stroke-width=".8" opacity=".7"/>' +
        '<text x="80" y="' + (l.ly + 3 - (shown.length - 1) * 6).toFixed(1) + '" text-anchor="end" font-size="11" fill="' + ink + '">' + shown.map((t, k) => '<tspan x="80" dy="' + (k ? 12 : 0) + '">' + esc(t) + '</tspan>').join('') + '</text>';
    }).join('');
  }
  const vb = list.length ? '0 0 162 164' : '0 0 72 164';
  if (!list.length) inner = shape;
  return '<figure class="v20-silfig" data-side="' + sd + '"><svg class="v20-silhouette' + (list.length ? ' labeled' : '') + '" viewBox="' + vb + '" role="img" aria-label="' + esc(sideName(sd) + ' foot' + (labels.length ? ': ' + labels.map(l => l.label).join(', ') : '')) + '">' + inner + '</svg><figcaption>' + sideName(sd) + ' foot</figcaption></figure>';
}
function comparisonHtml(d, sides, pdf = false) {
  const bs = LR.filter(s => sides.includes(s) && metricsOf(perSide(d, 'before_after', s)).length);
  if (!bs.length) return '';
  const H = pdf ? 'h2' : 'h3';
  const bar = (kind, v) => v == null ? '' : '<span class="v20-bar v20-bar-' + kind + '"><i style="width:' + clampPct(v) + '%"></i></span>';
  return '<section class="v20-compare' + (pdf ? ' v20-compare-pdf' : '') + '" aria-label="Without Support versus With Fixifoot">' +
    '<div class="v20-compare-head"><' + H + '>Without Support vs With Fixifoot</' + H + '><span class="v20-est">Estimated</span></div>' +
    '<div class="v20-silhouettes">' + bs.map(s => silhouette(d, s, pdf)).join('') + '</div>' +
    '<div class="v20-legend"><span><i class="v20-key-before"></i>Without Support</span><span><i class="v20-key-after"></i>With Fixifoot</span></div>' +
    '<div class="v20-metric-grid' + (bs.length === 1 ? ' single' : '') + '">' + bs.map(s =>
      '<div class="v20-metric-col" data-side="' + s + '"><h4>' + sideName(s) + ' foot</h4>' + metricsOf(perSide(d, 'before_after', s)).map(r =>
        '<div class="v20-metric"' + (r.title ? ' title="' + esc(r.title) + '"' : '') + '><div class="v20-metric-top"><span>' + r.label + '</span><b>' + esc(r.text) + '</b></div><div class="v20-bars">' + bar('before', r.before) + bar('after', r.after) + '</div></div>'
      ).join('') + '</div>').join('') + '</div>' +
    '<p class="v20-est-note">Estimated from your 3D scan.</p></section>';
}

/* ---------------- analysis screen ---------------- */
function ringSvg(v, size = 108) {
  const r = 50, C = 2 * Math.PI * r, col = scoreColor(v);
  return '<svg class="v20-ring" viewBox="0 0 120 120" width="' + size + '" height="' + size + '" aria-hidden="true"><circle cx="60" cy="60" r="' + r + '" class="v20-ring-bg"/>' +
    '<circle cx="60" cy="60" r="' + r + '" class="v20-ring-fg" stroke="' + col + '" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + (C * (1 - Math.max(0, Math.min(100, v)) / 100)).toFixed(2) + '"/></svg>';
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

function setDockModel(sec, model) {
  const dock = $('.bottom-actions [data-go="s-health"]', sec);
  if (!dock) return;
  if (model) {
    dock.textContent = 'Continue with ' + model.label;
    dock.dataset.v20model = model.id;
  } else if ('v20model' in dock.dataset) {
    dock.textContent = 'Continue to questions';
    delete dock.dataset.v20model;
  }
}

// Customer-facing explanations stay tied to the engine finding. Raw engine wording remains available to staff.
function customerSummary(d) {
  const raw = sentenceOf(d);
  if (!raw) return '';
  const score = num(d.foot_health_score);
  const band = String(d.score_band || (score != null ? scoreBandByRange(score) : ''));
  const single = /^Your (left|right) foot scores/i.test(raw);
  const feet = single ? 'Your ' + raw.match(/^Your (left|right) foot/i)[1].toLowerCase() + ' foot' : 'Your feet';
  const pair = single ? 'Your custom insole' : 'Your custom pair';
  if (/supination/i.test(raw)) return (single ? feet + ' has a high arch, which puts more pressure on the outer edge.' : 'Your high arches put more pressure on the outer edges of your feet.') + ' ' + pair + ' will add cushioning and spread that pressure more evenly.';
  if (/overpronat|pronat/i.test(raw)) {
    if (/needs support|higher strain|critical/i.test(band) || (score != null && score < 60)) return single ? feet + ' needs extra support. Your custom insole will help keep each step stable and balanced.' : 'Your feet need extra support. Your custom pair will help keep each step stable and balanced.';
    return feet + (single ? ' rolls' : ' roll') + ' slightly inward. ' + pair + ' will help support your ' + (single ? 'arch.' : 'arches.');
  }
  if (/left-to-right|asymmetr/i.test(raw)) return 'Your left and right feet are different. Each custom insole will be shaped to fit its own foot.';
  if (/cushioning will unload|heel/i.test(raw) && /heel/i.test(raw)) return 'Your scan shows extra pressure on your heel. ' + pair + ' will add cushioning there.';
  if (/unload.*metatarsal|forefoot/i.test(raw)) return 'Your scan shows extra pressure on the ball of your foot. ' + pair + ' will add cushioning there.';
  if (/midfoot/i.test(raw)) return 'Your scan shows extra pressure in the middle of your foot. ' + pair + ' will help support your arch.';
  if (/needs support|support/i.test(band) || (score != null && score < 60)) return feet + (single ? ' needs' : ' need') + ' extra support. ' + pair + ' will be made to fit your scan.';
  if (/fair/i.test(band)) return feet + (single ? ' is' : ' are') + ' in a fair range. ' + pair + ' will be made to fit your scan.';
  if (/optimal|good/i.test(band) || (score != null && score >= 60)) return feet + (single ? ' is' : ' are') + ' well aligned. ' + pair + ' will be made to fit your scan.';
  return pair + ' will be made to fit your scan.';
}
function customerFinding(f) {
  const id = String(f.id || '').toLowerCase();
  const title = String(f.title || ''), value = String(f.value || ''), note = String(f.note || '');
  const out = { title, value, note };
  if (id === 'alignment' || /arch.*alignment/i.test(title)) {
    if (/overpronat|pronat/i.test(value + ' ' + note)) {
      out.value = /mild/i.test(value) ? 'Mild Inward Roll' : 'Inward Roll';
      out.note = /mild/i.test(value) ? 'Your foot rolls slightly inward as you walk. Your insole will add gentle support under your arch.' : 'Your arch flattens inward when you stand or walk. Your insole will support your arch and help keep your step steady.';
    } else if (/supinat|high.*arch/i.test(value + ' ' + note)) {
      out.value = 'High Arch'; out.note = 'Your high arch puts more pressure on the outer edge of your foot. Your insole will add cushioning to spread that pressure.';
    } else if (/neutral/i.test(value)) {
      out.value = 'Balanced Arch'; out.note = 'Your arch is well aligned. Your insole will cushion your foot while keeping this natural alignment.';
    } else { out.value = title === 'Arch & Alignment' ? 'See your arch results' : value; out.note = 'Your insole will support your arch based on your scan.'; if (out.value === 'See your arch results') out.value = 'Arch support'; }
  } else if (id === 'load' || /load point/i.test(title)) {
    out.title = 'Where Your Foot Takes Pressure';
    if (/heel/i.test(value + ' ' + note)) {
      out.value = value.replace(/Heel Impact Zone/i, 'Heel');
      out.note = /concentrated|high/i.test(note) ? 'Your heel takes a lot of pressure. Your insole will cushion your heel to soften each step.' : /even/i.test(note) ? 'Pressure on your heel is even.' : 'Your insole will cushion and support your heel.';
    } else if (/forefoot|metatarsal/i.test(value + ' ' + note)) {
      out.value = value.replace(/Forefoot Ball Zone/i, 'Ball of Foot');
      out.note = /elevated|high/i.test(note) ? 'The ball of your foot takes extra pressure. Your insole will help spread this pressure across your foot.' : /balanced/i.test(note) ? 'Weight is balanced across the ball of your foot.' : 'Your insole will support the ball of your foot for more comfortable steps.';
    } else if (/midfoot|arch/i.test(value + ' ' + note)) {
      out.value = value.replace(/Midfoot Arch Support/i, 'Middle of Foot');
      out.note = /collapse/i.test(note) ? 'The middle of your foot flattens under your weight. Your insole will support this area.' : /healthy/i.test(note) ? 'The middle of your foot takes a healthy share of your weight.' : 'Your insole will support the middle of your foot and spread your weight more evenly.';
    } else { out.value = 'See pressure results'; out.note = 'Your insole will spread pressure based on your scan.'; }
  } else if (id === 'asymmetry' || /left vs right/i.test(title)) {
    out.value = value.replace(/Notable Asymmetry/i, 'Noticeable Difference').replace(/Mild Asymmetry/i, 'Slight Difference').replace(/Balanced L\/R/i, 'Similar Feet');
    const arch = note.match(/^(left|right) arch sits ([\d.]+) mm lower/i);
    const len = note.match(/^(left|right) foot measures ([\d.]+) mm longer/i);
    if (arch) out.note = 'Your ' + arch[1].toLowerCase() + ' arch is ' + arch[2] + ' mm lower. Each insole is shaped for its own foot.';
    else if (len) out.note = 'Your ' + len[1].toLowerCase() + ' foot is ' + len[2] + ' mm longer. Each insole is sized for its own foot.';
    else if (/closely matched/i.test(note)) out.note = 'Your left and right feet are very similar.';
    else if (/load balance/i.test(note)) out.note = 'Your left and right feet carry weight differently. Each insole is shaped for its own foot.';
    else out.note = /asymmetr/i.test(value) ? 'Your left and right feet are different. Each insole is shaped for its own foot.' : 'Each insole is shaped for its own foot.';
    if (!/^(Noticeable Difference|Slight Difference|Similar Feet)$/.test(out.value)) out.value = 'Difference between feet';
  } else if (id === 'support_fit') {
    out.title = 'Expected Arch Contact';
    out.value = value.replace(' -> ', ' to ').replace(/Arch Contact/i, 'of arch supported');
    out.note = note ? 'Your custom insole will support more of your arch.' : '';
  } else {
    out.title = 'Scan Finding';
    out.value = 'Custom support';
    out.note = 'Your insole will be made to fit your scan.';
  }
  if (!note) out.note = '';
  return out;
}
function customerOffload(o) {
  if (o.id.includes('heel')) return 'Heel Cushioning';
  if (o.id.includes('met')) return 'Ball of Foot Support';
  return 'Extra Support';
}
export function customerRecommendation(rec) {
  const raw = String(rec?.reason || rec?.why || '').trim();
  if (!raw) return '';
  const model = String(rec?.model || rec?.id || '').toLowerCase();
  if (/long hours of standing/i.test(raw) || (model === 'work' && /heel stabilization/i.test(raw))) return 'This model adds support for your heels and arches during long hours of standing and walking.';
  if (/dynamic heel cradle/i.test(raw)) return 'This model cushions impact and helps keep your steps steady during active movement.';
  if (/balanced total-contact/i.test(raw)) return 'This model supports your arches throughout the day and fits everyday shoes.';
  if (model === 'work') return 'This model is recommended for the support your feet need.';
  if (model === 'sport') return 'This model is recommended for the cushioning your feet need.';
  if (model === 'everyday') return 'This model is recommended for everyday comfort based on your scan.';
  return 'This model is recommended based on your scan.';
}
function roleText(tag, cls, customer, raw) {
  const c = customer == null ? '' : String(customer), r = raw == null ? '' : String(raw);
  const base = cls ? cls + ' ' : '';
  if (c === r) return c ? '<' + tag + (cls ? ' class="' + cls + '"' : '') + '>' + esc(c) + '</' + tag + '>' : '';
  return (c ? '<' + tag + ' class="' + base + 'cust-only">' + esc(c) + '</' + tag + '>' : '') +
    (r ? '<' + tag + ' class="' + base + 'staff-only">' + esc(r) + '</' + tag + '>' : '');
}

function assessmentUnavailable() {
  const st = A()?.state; if (!st) return false;
  const sides = LR.filter(s => st.feet?.[s]);
  if (!sides.length) return false;
  const analysis = window.__fixiV21Analysis;
  const success = !!analysis && analysis.status >= 200 && analysis.status < 300;
  const scanned = sides.some(s => st.feet[s]?.source === 'file');
  if (!scanned) return !!analysis && !success;
  if ((st.pendingRescan || []).some(s => !st.feet?.[s])) return true;
  if (!success) return true;
  const sig = sides.map(s => s + ':' + (st.feet[s]?.source || '') + ':' + (st.feet[s]?.mapId || '') + ':' + (st.feet[s]?.file || '')).join('|');
  const p = window.__fixiV21Print;
  if (p && !p.pending && !runSettingsStale() && sides.some(s => incompleteScanDetails(p.feet?.[s]).length)) return true;
  return !!analysis.scanSignature && analysis.scanSignature !== sig;
}
function estimatedFromShoeSize() {
  const st = A()?.state;
  const feet = st ? LR.map(s => st.feet?.[s]).filter(Boolean) : [];
  return feet.length > 0 && !feet.some(f => f.source === 'file' || f.source === 'sample' || f.source === 'demo') && feet.some(f => f.source === 'self');
}
export function hasShoeSizeEstimate() { return estimatedFromShoeSize(); }

export function syncAssessmentVisibility() {
  const sec = $('#s-analysis'); if (!sec || !A()?.state) return false;
  const unavailable = assessmentUnavailable();
  sec.classList.toggle('v21-no-results', unavailable);
  let placeholder = $('#v21ResultsPlaceholder');
  if (!placeholder && unavailable) {
    placeholder = document.createElement('p');
    placeholder.id = 'v21ResultsPlaceholder';
    placeholder.className = 'muted';
    placeholder.textContent = 'Results appear after a successful scan';
    const dock = sec.querySelector(':scope > .bottom-actions');
    if (dock) dock.before(placeholder); else sec.appendChild(placeholder);
  }
  if (placeholder) placeholder.classList.toggle('hidden', !unavailable);
  const estimated = estimatedFromShoeSize();
  let label = $('#v21EstimatedAssessment');
  if (!label && estimated) {
    label = document.createElement('p');
    label.id = 'v21EstimatedAssessment';
    label.className = 'v21-estimated';
    label.textContent = 'Estimated from your shoe size';
    sec.querySelector('h2')?.after(label);
  }
  if (label) label.classList.toggle('hidden', !estimated);
  return unavailable;
}
export function renderV20Analysis() {
  const sec = $('#s-analysis'); if (!sec || !A()?.state) return;
  let host = $('#v20Diag');
  if (!host) { host = document.createElement('div'); host.id = 'v20Diag'; host.className = 'v20-diag'; sec.querySelector('h2')?.after(host); }
  const unavailable = syncAssessmentVisibility();
  const D = unavailable ? null : getDiagnostics();
  const share = ensureShareBars();
  if (share.analysis) {
    const bar = share.analysis, dock = sec.querySelector(':scope > .bottom-actions');
    if (!D && dock) {
      if (dock.nextElementSibling !== bar) dock.after(bar);
    } else if (D) {
      const acc = $('#analysisClinicalAcc');
      if (acc && acc.nextElementSibling !== bar) acc.after(bar);
    }
    const hasData = LR.some(s => !!A().state.feet?.[s]);
    bar.classList.toggle('hidden', !hasData);
    bar.querySelectorAll('[data-v20share]').forEach(b => b.classList.toggle('hidden', !hasData));
  }
  if (!D) { // live engine has no diagnostics yet: keep the v19.6 screen exactly as it was
    host.innerHTML = ''; host.classList.add('hidden'); sec.classList.remove('v20-on');
    setDockModel(sec, null); moveOldCard(false);
    
    return;
  }
  const { d, sides } = D;
  sec.classList.add('v20-on'); host.classList.remove('hidden'); moveOldCard(true);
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
      (sentence ? roleText('p', 'v20-sentence', customerSummary(d), sentence) : '') +
      '</div>' +
      (sides.length > 1 && (ls != null || rs != null) ? '<div class="v20-sidescore">' + (ls != null ? '<span class="v20-sidechip">Left <b>' + Math.round(ls) + '</b></span>' : '') + (rs != null ? '<span class="v20-sidechip">Right <b>' + Math.round(rs) + '</b></span>' : '') + '</div>' : '') +
      '</div></section>';
  }

  // B. exactly the engine's top findings (max 3)
  let finds = '';
  if (findings.length) {
    let loadIndex = findings.findIndex(f => String(f.id || '').toLowerCase() === 'load');
    if (loadIndex < 0) loadIndex = findings.findIndex(f => f.id !== 'asymmetry' && f.id !== 'alignment' && /^(primary load point|peak pressure zone)$/i.test(String(f.title || '').trim()));
    const asym = d.asymmetry && typeof d.asymmetry === 'object' ? d.asymmetry : null;
    const bal = !asym ? measuredBalance(sides) : null;
    finds = '<section class="v20-findings" aria-label="Key findings">' + findings.map((f, i) => {
      const st = String(f.status || '').toLowerCase();
      const isLoad = i === loadIndex;
      const isBal = f.id === 'asymmetry';
      let extra = '';
      if (isBal && asym) {
        const bits = [];
        if (mm(asym.arch_height_diff_mm)) bits.push('Arch height difference ' + mm(asym.arch_height_diff_mm));
        if (mm(asym.length_diff_mm)) bits.push('Length difference ' + mm(asym.length_diff_mm));
        if (mm(asym.width_diff_mm)) bits.push('Width difference ' + mm(asym.width_diff_mm));
        if (bits.length) extra += '<p class="v20-f-delta">' + bits.map(esc).join(' · ') + '</p>';
      } else if (isBal && bal) extra += '<p class="v20-f-delta">' + bal.map(esc).join(' · ') + ' <small>(measured from scan)</small></p>';
      if (isLoad && offs.length) extra += '<div class="v20-pills">' + offs.map(o => roleText('span', 'v20-pill', customerOffload(o), o.label)).join('') + '</div>';
      const cf = customerFinding(f);
      return '<article class="v20-find st-' + esc(st || 'info') + '">' + roleText('span', 'v20-f-title', cf.title, f.title || '') + roleText('b', 'v20-f-value', cf.value, f.value || '') + roleText('p', 'v20-f-note', cf.note, f.note || '') + extra + '</article>';
    }).join('') + '</section>';
  }

  // C. Without Support vs With Fixifoot
  const cmp = comparisonHtml(d, sides);

  // D. recommendation
  let recH = '';
  if (model) {
    recH = '<section class="v20-rec" aria-label="Recommended model"><div class="v20-rec-txt"><span class="v20-kicker">Recommended for your feet</span><h3>' + esc(model.label) + '</h3>' +
      (rec.reason ? roleText('p', '', customerRecommendation(rec), rec.reason) : '') +
      (offs.length ? '<div class="v20-pills">' + offs.map(o => roleText('span', 'v20-pill', '+ ' + customerOffload(o), '+ ' + o.label)).join('') + '</div>' : '') +
      '</div><button type="button" class="v20-choose-other" data-v20other>Choose a different model</button></section>';
  }
  host.innerHTML = hero + finds + cmp + recH;
  setDockModel(sec, model);
  const other = $('[data-v20other]', host);
  if (other) other.onclick = () => A().show('s-products'); // existing model picker; don't preselect the recommendation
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
  if (estimatedFromShoeSize()) lines.push('Estimated from your shoe size');
  if (o.orderId) lines.push('Order: ' + o.orderId);
  if (D) {
    const d = D.d, s = num(d.foot_health_score);
    if (s != null) lines.push('Foot Health Score: ' + Math.round(s) + '/100' + (d.score_band ? ' (' + d.score_band + ')' : ''));
    findingsOf(d.recommendation).map(customerFinding).forEach(f => lines.push('• ' + [f.title, f.value].filter(Boolean).join(': ')));
    const m = modelOf(d.recommendation); if (m) lines.push('Recommended model: ' + m.label);
    offloadsOf(d.recommendation).forEach(x => lines.push('Suggested: ' + customerOffload(x)));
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
  const meas = sides.map(s => { const f = st.feet[s]; return '<div class="v20p-lr"><b>' + sideName(s) + ' foot</b>' +
    (isNum(f.length) ? '<span>Length ' + f.length + ' mm</span>' : '') +
    (isNum(f.width) ? '<span>Width ' + f.width + ' mm</span>' : '') +
    '<span>Arch: ' + esc(A().R.ARCH_FRIENDLY[A().archOf(s)]) + '</span></div>'; }).join('');
  return '<div class="v20p">' +
    '<header class="v20p-head"><div class="v20p-brand"><b>FIXIFOOT</b><small>PHILIPPINES</small></div><div class="v20p-title"><h1>Personal Foot Assessment</h1>' + (estimatedFromShoeSize() ? '<p class="v20p-estimated"><b>Estimated from your shoe size</b></p>' : '') + '</div>' +
    '<div class="v20p-meta">' + (o.name ? '<div><small>Customer</small><b>' + esc(o.name) + '</b></div>' : '') + '<div><small>Date</small><b>' + g.issued + '</b></div>' + (o.orderId ? '<div><small>Order</small><b>' + esc(o.orderId) + '</b></div>' : '') + '</div></header>' +
    (score != null || findings.length || model ? '<section class="v20p-band">' + (score != null ? '<div class="v20p-scorebox">' + ring + '<div><small>Foot Health Score</small>' + (d.score_band ? '<b class="v20p-bandlbl">' + esc(d.score_band) + '</b>' : '') + (sides.length > 1 && (ls != null || rs != null) ? '<span>' + (ls != null ? 'Left ' + Math.round(ls) : '') + (ls != null && rs != null ? ' · ' : '') + (rs != null ? 'Right ' + Math.round(rs) : '') + '</span>' : '') + '</div></div>' : '') +
      (findings.length ? '<div class="v20p-finds">' + findings.map(f => customerFinding(f)).map(f => '<div><small>' + esc(f.title || '') + '</small><b>' + esc(f.value || '') + '</b>' + (f.note ? '<p>' + esc(f.note) + '</p>' : '') + '</div>').join('') + '</div>' : '') +
      (model ? '<div class="v20p-rec"><small>Recommended model</small><b>' + esc(model.label) + '</b>' + (d.recommendation?.reason ? '<p>' + esc(customerRecommendation(d.recommendation)) + '</p>' : '') + (offs.length ? '<div>' + offs.map(x => '<span class="v20p-pill">' + esc(customerOffload(x)) + '</span>').join('') + '</div>' : '') + '</div>' : '') +
    '</section>' : '') +
    '<section class="v20p-cmp"><h2>Left &amp; Right comparison</h2><div class="v20p-lrs">' + meas + '</div>' +
      (asym?.summary ? '<p class="v20p-asym">' + esc(customerFinding({ id: 'asymmetry', note: asym.summary }).note) + '</p>' : '') +
      (d ? comparisonHtml(d, sides, true) : '') + '</section>' +
    '<section class="v20p-guar"><div class="v20p-seal" aria-hidden="true">✓</div><div><h2>30-Day Comfort &amp; Free Reprint Guarantee</h2>' +
      '<p>' + (estimatedFromShoeSize() ? 'Estimated from your shoe size. These insoles are built from your shoe size, not from a 3D scan.' : 'Your Fixifoot insoles are 3D-printed to your exact foot scan.') + ' If they don\'t feel right within 30 days of delivery, visit any Fixifoot Philippines clinic for a complimentary adjustment or one free reprint.</p>' +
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
  kpiEvent(kind === 'pdf' ? 'pdf_downloaded' : 'shared', { channel: kind });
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
  const estimated = estimatedFromShoeSize();
  const D = getDiagnostics();
  if (!D) return estimated ? '<section class="rp-c v20-rp-assess"><h3>Foot Assessment</h3><p><b>Estimated from your shoe size</b></p></section>' : '';
  const d = D.d, sides = D.sides, score = num(d.foot_health_score), findings = findingsOf(d.recommendation), model = modelOf(d.recommendation), offs = offloadsOf(d.recommendation);
  const ls = num(d.left_score), rs = num(d.right_score);
  if (score == null && !findings.length && !model) return estimated ? '<section class="rp-c v20-rp-assess"><h3>Foot Assessment</h3><p><b>Estimated from your shoe size</b></p></section>' : '';
  return '<section class="rp-c v20-rp-assess"><h3>Foot Assessment</h3>' + (estimated ? '<p><b>Estimated from your shoe size</b></p>' : '') + '<div class="v20-rp-in">' +
    (score != null ? '<div class="v20-rp-score">' + ringSvg(score, 64).replace(/v20-ring/g, 'v20-ring v20-rp-ring') + '<div class="v20-rp-sv"><b>' + Math.round(score) + '</b><small>/100</small></div></div><div class="v20-rp-band">' + (d.score_band ? '<b>' + esc(d.score_band) + '</b>' : '') + (sides.length > 1 && (ls != null || rs != null) ? '<small>' + (ls != null ? 'Left ' + Math.round(ls) : '') + (ls != null && rs != null ? ' · ' : '') + (rs != null ? 'Right ' + Math.round(rs) : '') + '</small>' : '') + '</div>' : '') +
    findings.map(f => customerFinding(f)).map(f => '<div class="v20-rp-f"><small>' + esc(f.title || '') + '</small><b>' + esc(f.value || '') + '</b></div>').join('') +
    (model ? '<div class="v20-rp-f v20-rp-rec"><small>Recommended model</small><b>' + esc(model.label) + '</b>' + (offs.length ? '<span>' + offs.map(x => esc(customerOffload(x))).join(' · ') + '</span>' : '') + '</div>' : '') +
    '</div></section>';
}
export function guaranteeHtml() {
  const o = orderInfo(), g = guaranteeDates();
  return '<section class="v20-rp-guar"><div class="v20p-seal" aria-hidden="true">✓</div><div><h3>30-Day Comfort &amp; Free Reprint Guarantee</h3>' +
    '<p>' + (estimatedFromShoeSize() ? 'Estimated from your shoe size. These insoles are built from your shoe size, not from a 3D scan.' : 'Your Fixifoot insoles are 3D-printed to your exact foot scan.') + ' If they don\'t feel right within 30 days of delivery, visit any Fixifoot Philippines clinic for a complimentary adjustment or one free reprint.</p>' +
    '<div class="v20p-gmeta">' + (o.orderId ? '<span>Order ID: <b>' + esc(o.orderId) + '</b></span>' : '') + '<span>Issued: <b>' + g.issued + '</b></span><span>Valid Until: <b>' + g.until + '</b></span><span>Fixifoot Philippines</span></div></div></section>';
}

function boot() {
  const start = () => { if (!A()) return setTimeout(start, 50); ensureShareBars(); renderV20Analysis();
    window.__fixiV20 = { renderV20Analysis, captureEngineDiagnostics, getDiagnostics, buildAssessmentPdf, summaryText, reportAssessmentHtml, guaranteeHtml, mountReportShare }; };
  start();
}
boot();

window.addEventListener('fixi-analysis', () => { try { renderV20Analysis(); } catch (e) { console.warn('v20 analysis state', e); } });
