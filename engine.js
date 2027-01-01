import { fetchEngineWithRetry } from './engine-retry.js';
// Fixifoot v15.1 – insole text (underside label) preview + adapter for the Python "Fixifoot engine"
// The browser keeps a live, approximate preview (contact.js / rx.js); the engine produces the production STL with the real
// debossed text, parametric edits and its own contact heatmap. The JSON contract is documented in ENGINE_INTEGRATION.md.
import * as THREE from 'three';

export const LABEL_RULES = { depthMm: 0.8, minDepthMm: 0.6, maxDepthMm: 1.0, font: 'bold sans-serif (engine: Helvetiker Bold / DejaVu Sans Bold)', minCapMm: 5, minStrokeMm: 1.6,
  caps: [9, 7, 6], uFrom: .05, uTo: .40, widthUse: .72, maxNameChars: 22 };
export const cleanName = s => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9&.\-' ]/g, '').replace(/\s+/g, ' ').trim().slice(0, LABEL_RULES.maxNameChars);
export const labelOf = o => ({ showName: false, name: '', ...(o?.wf?.label || o?.workflow?.label || {}) });

// lines printed under the heel: FIXIFOOT always, the customer name when the order asks for it, then side marker + order number
export function labelLines(c, o, side) {
  const l = labelOf(o), name = l.showName ? cleanName(l.name || c?.name) : '';
  return [{ role: 'logo', text: 'FIXIFOOT' }, ...(name ? [{ role: 'name', text: name }] : []), { role: 'marker', text: (side === 'L' ? 'L' : 'R') + '  ' + String(o?.id || '').toUpperCase() }];
}

// available area on the underside of the heel/rearfoot (does not touch the fit surface); text runs heel -> toe, lines stacked across
export function labelArea(md) {
  const R = LABEL_RULES; let wMin = Infinity, cs = 0, n = 0;
  for (let u = R.uFrom; u <= R.uTo + 1e-6; u += .025) { const r = md.rowAt(md.zOfU(u)); wMin = Math.min(wMin, r.hi - r.lo); cs += (r.lo + r.hi) / 2; n++; }
  return { lenMm: (R.uTo - R.uFrom) * md.L * .92, widthMm: wMin * R.widthUse, cx: cs / n, uc: (R.uFrom + R.uTo) / 2 };
}
const measure = (() => { let cv; return (t, capMm) => { cv ||= document.createElement('canvas'); const x = cv.getContext('2d'); x.font = '900 100px Arial, Helvetica, sans-serif'; return x.measureText(t).width / 72 * capMm; }; })(); // cap ≈ .72 em

// auto-fit: shrink everything to the area; if a line would fall under the minimum letter height, shrink only that line, then drop the name
export function fitLabel(lines, area) {
  const R = LABEL_RULES; let L = lines.map((l, i) => ({ ...l, cap: R.caps[Math.min(i === 0 ? 0 : l.role === 'name' ? 1 : 2, 2)] })), dropped = null;
  for (let pass = 0; pass < 3; pass++) {
    const gap = c => .5 * c, stackH = L.reduce((s, l, i) => s + l.cap + (i ? gap(l.cap) : 0), 0);
    const k = Math.min(1, area.widthMm / stackH); L = L.map(l => ({ ...l, cap: l.cap * k }));
    L = L.map(l => { const w = measure(l.text, l.cap); return w > area.lenMm ? { ...l, cap: l.cap * area.lenMm / w } : l; });
    const bad = L.find(l => l.cap < R.minCapMm);
    if (!bad) break;
    if (bad.role === 'name') { dropped = bad.text; L = L.filter(l => l !== bad); continue; }
    if (bad.role === 'marker' && bad.text.length > 10) { bad.text = bad.text.replace(/^([LR])\s+FXF-/, '$1 '); continue; }
    break;
  }
  L = L.map(l => ({ ...l, cap: +l.cap.toFixed(1), widthMm: +measure(l.text, l.cap).toFixed(1) }));
  return { lines: L, dropped, ok: L.every(l => l.cap >= R.minCapMm - .05), area: { lenMm: +area.lenMm.toFixed(1), widthMm: +area.widthMm.toFixed(1) } };
}
export function labelPlan(md, c, o, side, depthMm = LABEL_RULES.depthMm) {
  const area = labelArea(md), f = fitLabel(labelLines(c, o, side), area);
  return { ...f, depthMm: Math.min(LABEL_RULES.maxDepthMm, Math.max(LABEL_RULES.minDepthMm, depthMm)), mode: 'deboss', placement: 'underside-heel', direction: 'heel-to-toe', centerU: area.uc, centerX: +area.cx.toFixed(1), font: LABEL_RULES.font, minStrokeMm: LABEL_RULES.minStrokeMm };
}

// texture with the label (as seen from below); 1 px = .25 mm
function labelTexture(plan, { ink = '#14323a', bg = null } = {}) {
  const pxmm = 4, W = Math.ceil(plan.area.lenMm * pxmm), H = Math.ceil(plan.area.widthMm * pxmm), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d'); if (bg) { x.fillStyle = bg; x.fillRect(0, 0, W, H); }
  const tot = plan.lines.reduce((s, l, i) => s + l.cap + (i ? .5 * l.cap : 0), 0); let y = (plan.area.widthMm - tot) / 2 * pxmm;
  x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  plan.lines.forEach((l, i) => { if (i) y += .5 * l.cap * pxmm; y += l.cap * pxmm; x.font = '900 ' + (l.cap / .72 * pxmm).toFixed(1) + 'px Arial, Helvetica, sans-serif'; x.fillText(l.text, W / 2, y); });
  return cv;
}
// 2-D preview: underside outline (seen from below, toes up) with the label
export function drawLabelPreview(canvas, md, plan) {
  const x = canvas.getContext('2d'), W = canvas.width, H = canvas.height, s = Math.min((H - 16) / md.L, (W - 16) / (md.W * 1.25)); x.clearRect(0, 0, W, H);
  const mir = -md.medialX, px = X => W / 2 + mir * (X - plan.centerX) * s * -1, py = u => H - 8 - u * md.L * s;
  x.beginPath(); const N = 60; for (let i = 0; i <= N; i++) { const u = i / N, r = md.rowAt(md.zOfU(u)); i ? x.lineTo(px(r.lo), py(u)) : x.moveTo(px(r.lo), py(u)); } for (let i = N; i >= 0; i--) { const u = i / N, r = md.rowAt(md.zOfU(u)); x.lineTo(px(r.hi), py(u)); }
  x.closePath(); x.fillStyle = '#e9eef0'; x.fill(); x.strokeStyle = '#9fb3b8'; x.lineWidth = 1.5; x.stroke();
  const tex = labelTexture(plan); x.save(); x.translate(px(plan.centerX), py(plan.centerU)); x.rotate(-Math.PI / 2); x.drawImage(tex, -plan.area.lenMm * s / 2, -plan.area.widthMm * s / 2, plan.area.lenMm * s, plan.area.widthMm * s); x.restore();
  x.fillStyle = '#5b7177'; x.font = '11px sans-serif'; x.fillText('underside · toes up', 8, 14);
}
// 3-D preview: the label as a decal on the underside of the insole (approximate; the engine debosses it into the STL)
export function label3D(md, plan, geo) {
  geo.computeBoundingBox(); const y = geo.boundingBox.min.y - .05, tex = new THREE.CanvasTexture(labelTexture(plan, { ink: '#0d2a31' })); tex.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(plan.area.lenMm, plan.area.widthMm), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  const dz = md.zOfU(plan.centerU + .01) - md.zOfU(plan.centerU); // toe direction along z
  m.rotation.order = 'YXZ'; m.rotation.x = Math.PI / 2; m.rotation.y = dz > 0 ? -Math.PI / 2 : Math.PI / 2; if (md.medialX > 0) m.scale.y = -1;
  m.position.set(plan.centerX, y, md.zOfU(plan.centerU)); m.renderOrder = 5; return m;
}

/* ================= v17.0 engine API key (kept only on this device, never in the public code) ================= */
const KEY_STORE = 'fxEngineKey';
export const engineKey = () => { try { return (localStorage.getItem(KEY_STORE) || '').trim(); } catch { return ''; } };
export const hasEngineKey = () => !!engineKey();
export function setEngineKey(k) { k = String(k || '').trim(); try { if (k) localStorage.setItem(KEY_STORE, k); else localStorage.removeItem(KEY_STORE); } catch {} try { window.dispatchEvent(new CustomEvent('fx-engine-key')); } catch {} return !!k; }
export const engineKeyHeaders = () => { const k = engineKey(); return k ? { 'X-API-Key': k } : {}; };
// #engineKey=<key> on load: save it on this device, then strip the hash from the address bar at once
(function readKeyFromHash() {
  try { const h = location.hash || ''; const m = /(?:^#|[#&])engineKey=([^&]+)/.exec(h);
    if (!m) return; let k = m[1]; try { k = decodeURIComponent(k); } catch {}
    setEngineKey(k);
    const rest = h.replace(/(^#|[#&])engineKey=[^&]+/, '$1').replace(/[#&]+$/, '');
    history.replaceState(null, '', location.pathname + location.search + (rest && rest !== '#' ? rest : ''));
  } catch {}
})();
// protected engine files (/files/{job}/{filename}): fetch with the key and download as a blob
export async function fetchEngineFile(u, name) {
  const base = engineUrl(), url = /^https?:/i.test(u) ? u : base + (u.startsWith('/') ? '' : '/') + u;
  if (new URL(url).origin !== new URL(base).origin) throw new Error('not an engine file URL');
  const r = await fetchEngineWithRetry(url, { headers: engineKeyHeaders(), cache: 'no-store' });
  if (!r.ok) { const e = new Error('engine file HTTP ' + r.status); e.status = r.status; throw e; }
  const blob = await r.blob();
  if (name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
  return blob;
}
let clearFitCacheHook = () => {};
export function onEngineKeySaved(fn) { clearFitCacheHook = fn; }
// staff modal: masked input, Save / Clear, status
export function openEngineKeyModal() {
  document.getElementById('fxKeyModal')?.remove();
  const d = document.createElement('div'); d.id = 'fxKeyModal'; d.className = 'fx-key-modal'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'fxKeyTitle');
  const saved = hasEngineKey();
  d.innerHTML = '<div class="fx-key-box"><h3 id="fxKeyTitle">Engine API Key</h3>' +
    '<p class="fx-key-status ' + (saved ? 'ok' : 'no') + '" id="fxKeyStatus">' + (saved ? '✓ An API key is saved on this device' : '✕ No API key saved on this device') + '</p>' +
    '<p class="fx-key-note">The key lets this device use the Fixifoot print engine. It is stored only in this browser and sent as a request header.</p>' +
    '<label class="fx-key-lbl">API key<input id="fxKeyIn" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (saved ? '••••••••  (type to replace)' : 'Paste the engine API key') + '"></label>' +
    '<div class="fx-key-actions"><button type="button" class="btn primary" id="fxKeySave">Save</button><button type="button" class="btn ghost" id="fxKeyClear">Clear</button><button type="button" class="btn ghost" id="fxKeyClose">Close</button></div></div>';
  document.body.appendChild(d);
  const close = () => d.remove();
  d.addEventListener('click', e => { if (e.target === d) close(); });
  d.querySelector('#fxKeyClose').onclick = close;
  d.querySelector('#fxKeySave').onclick = () => { const v = d.querySelector('#fxKeyIn').value.trim(); const st = d.querySelector('#fxKeyStatus'); if (!v) { st.textContent = 'Type or paste a key first'; return; } setEngineKey(v); try { clearFitCacheHook(); } catch {} close(); window.dispatchEvent(new CustomEvent('fx-engine-retry')); };
  d.querySelector('#fxKeyClear').onclick = () => { setEngineKey(''); d.querySelector('#fxKeyIn').value = ''; const st = d.querySelector('#fxKeyStatus'); st.textContent = '✕ No API key saved on this device'; st.className = 'fx-key-status no'; };
  setTimeout(() => d.querySelector('#fxKeyIn').focus(), 50);
}

/* ========================= engine adapter ========================= */
export const ENGINE_VERSION = 'fixifoot-engine/1';
const normUrl = u => String(u || '').trim().replace(/\/+$/, '');
export const defaultEngineUrl = () => normUrl(window.FIXI_ENGINE_URL);
// v21: local-only test override ?engine=http://127.0.0.1:4183 (kept for this tab only)
const queryEngineUrl = () => { try { if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return ''; const q = new URLSearchParams(location.search).get('engine'); if (q && /^https?:\/\//i.test(q)) sessionStorage.setItem('fxEngineOverride', q); return normUrl(sessionStorage.getItem('fxEngineOverride')); } catch { return ''; } };
export const engineUrl = () => queryEngineUrl() || normUrl(localStorage.getItem('fxEngineUrl')) || defaultEngineUrl();
// save a per-device engine URL; empty or equal to the default clears the override
export function setEngineUrl(u) { const n = normUrl(u); if (!n || n === defaultEngineUrl()) localStorage.removeItem('fxEngineUrl'); else localStorage.setItem('fxEngineUrl', n); return engineUrl(); }
// GET {url}/health -> {ok, status, ms, engineVersion, error}
export async function testEngine(url = engineUrl(), timeoutMs = 15000) {
  url = normUrl(url); if (!url) return { ok: false, error: 'no engine URL' };
  const t0 = performance.now(), ac = new AbortController(), t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url + '/health', { method: 'GET', cache: 'no-store', signal: ac.signal, ...(hasEngineKey() ? { headers: engineKeyHeaders() } : {}) });
    const ms = Math.round(performance.now() - t0); let j = null; try { j = await r.json(); } catch {}
    if (!r.ok) return { ok: false, status: r.status, ms, error: 'HTTP ' + r.status };
    if (!j || (j.status && j.status !== 'ok')) return { ok: false, status: r.status, ms, error: 'unexpected answer' + (j?.status ? ' (' + j.status + ')' : ' (not the Fixifoot engine)') };
    return { ok: true, status: r.status, ms, engineVersion: j.engineVersion || j.version || null };
  } catch (e) { return { ok: false, ms: Math.round(performance.now() - t0), error: e.name === 'AbortError' ? 'timeout' : 'not reachable (offline, wrong URL, or blocked by CORS)' }; }
  finally { clearTimeout(t); }
}
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };

export function buildEngineRequest(A, c, o, side, { includeScan = true } = {}) {
  const s = A.state, w = o.wf || {}, foot = s.feet[side] || {}, md = A.footModel(side), sp = A.currentSpec(side), p = A.ensureProduct();
  let scan = { side, source: foot.source || null, file: foot.file || s.rawScans?.[side]?.name || null, units: 'mm', soleOnly: !!foot.align?.soleOnly, scanMethod: w.rx?.[side]?.scanMethod || null, toAppMatrix: foot.align?.toApp || null, storagePath: (o.scanPaths || o.scans || {})[side] || null };
  const raw = s.rawScans?.[side]?.geo;
  if (includeScan && raw) { const data = new A.STLExporter().parse(new THREE.Mesh(raw), { binary: true }); scan = { ...scan, format: 'stl', encoding: 'base64', frame: 'as-scanned', data: b64(new Uint8Array(data.buffer || data)) }; }
  const plan = md ? labelPlan(md, c, o, side) : null;
  return { version: ENGINE_VERSION, requestId: crypto.randomUUID(), createdAt: new Date().toISOString(), orderId: o.id, side, branchId: w.branchId || o.branch_id || null,
    product_type: (w.category || (p.kind === 'insole' ? 'insole' : 'sandal')),
    customer: { id: c.id, name: c.name || null }, product: { id: p.id, kind: p.kind, name: p.name, shore: sp.params?.shore || null, sku: w.sku || null },
    sandal: (w.category || (p.kind === 'insole' ? 'insole' : 'sandal')) === 'sandal' ? (w.sandal || {}) : null,
    scan, appMeasurements: md ? { lengthMm: md.L, ballWidthMm: md.W, heelWidthMm: md.heelW, archHeightMm: md.archH, csi: md.csi, archType: foot.archType || null, rearfootDeg: foot.rearfootDeg ?? null, ballLinePct: Math.round(md.ballU * 100), archApexPct: Math.round(md.archU * 100) } : null,
    rx: (() => {
      const baseRx = w.rx?.[side] ? { ...w.rx[side] } : {};
      const rx = { ...baseRx, product_type: (w.category || (p.kind === 'insole' ? 'insole' : 'sandal')) };
      if (!rx.outline || rx.outline === 'template') { delete rx.outline; delete rx.outlineType; }
      // v15.9: auto prescription heel cup shouldn't override shoe-type preset
      if (w.rx?.[side]) {
        const auto = w.rxAuto === true || (!o.wf && !w.rxSuggested) || (w.via === 'wizard' && w.rxSuggested?.[side]?.rx && ['heelCupMm', 'heelCup', 'heel_cup'].every(k => JSON.stringify(w.rxSuggested[side].rx[k] ?? null) === JSON.stringify(w.rx[side][k] ?? null)) && !w.rxEditedHeel);
        if (auto) { delete rx.heelCupMm; delete rx.heelCup; delete rx.heel_cup; }
      }
      // v19 Stage 3 locked API contract: rx.model, rx.met_pad, rx.heel_spur_offload, rx.wound_offload
      const rel = w.intake?.relief || s.design?.relief || s.relief || {};
      const MODELS = ['sport', 'everyday', 'work'];
      rx.model = MODELS.includes(p.id) ? p.id : 'everyday';
      rx.met_pad = p.model?.noMetDome ? false : (rel.metPad || (sp.params?.metPad ? true : false));
      rx.heel_spur_offload = rel.heelSpur || (sp.params?.heelCutout ? true : false);
      rx.wound_offload = rel.woundOffload || (sp.params?.offloadPockets ? true : false);
      rx.length_mode = p.model?.length === '3/4' ? 'three_quarter' : 'full';
      return rx;
    })(), // v15.9: official template is the engine default; never send rx.outline unless an old outline was explicitly chosen
    edit: w.edit?.[side] || null, params: sp.params,
    text: plan ? { enabled: true, mode: 'deboss', placement: 'underside-heel', direction: 'heel-to-toe', depthMm: plan.depthMm, font: 'bold', minStrokeMm: plan.minStrokeMm, minCapMm: LABEL_RULES.minCapMm, autoFit: true,
      lines: plan.lines.map(l => ({ role: l.role, text: l.text, capMm: l.cap })), customerName: labelOf(o).showName ? cleanName(labelOf(o).name || c.name) : null, sideMarker: side, orderNo: o.id, area: { uFrom: LABEL_RULES.uFrom, uTo: LABEL_RULES.uTo, ...plan.area } } : null,
    ...intakeFields(w, c), // v15.8 shoe_type, weight_kg, support_level override, staff sliders (only touched ones)
    // v19: clinical offloading pads & 3/4 length mode (official Fixifoot template outline preserved 1:1)
    ...(() => {
      const rel = w.intake?.relief || s.design?.relief || s.relief || {};
      const out = {};
      if (rel.metPad || sp.params?.metPad) out.met_pad = typeof rel.metPad === 'string' ? rel.metPad : (sp.params?.metPad ? 'med' : false);
      if (rel.heelSpur || sp.params?.heelCutout) out.heel_spur_offload = typeof rel.heelSpur === 'string' ? rel.heelSpur : (sp.params?.heelCutout ? 'med' : false);
      if (rel.woundOffload || sp.params?.offloadPockets) out.wound_offload = typeof rel.woundOffload === 'string' ? rel.woundOffload : (sp.params?.offloadPockets ? 'med' : false);
      out.length_mode = p.model?.length === '3/4' ? 'three_quarter' : 'full';
      return out;
    })(),
    want: { insole: 'stl', heatmap: 'per-vertex', contact: true, measurements: true, suggestedRx: true } };
}
// shape check of an engine result (see ENGINE_INTEGRATION.md); returns a list of problems (empty = ok)
export function checkEngineResult(r) {
  const e = []; if (!r || typeof r !== 'object') return ['not a JSON object'];
  if (r.version && !String(r.version).startsWith('fixifoot-engine/')) e.push('unknown version ' + r.version);
  if (r.status && r.status !== 'ok') e.push('engine status: ' + r.status + (r.error ? ' – ' + r.error : ''));
  if (r.contact && typeof r.contact.percent !== 'number') e.push('contact.percent must be a number');
  if (r.insole && !(r.insole.data || r.insole.url || r.aligned?.insole_stl_b64)) e.push('insole needs data (base64) or url');
  if (r.contact?.heatmap && !['per-vertex', 'grid'].includes(r.contact.heatmap.kind)) e.push('heatmap.kind must be per-vertex or grid');
  return e;
}
export async function callEngine(req, { timeoutMs = 120000 } = {}) {
  const url = engineUrl(); if (!url) throw new Error('No engine URL set');
  const ac = new AbortController(); let t = setTimeout(() => ac.abort(), timeoutMs);
  // v17.0: compact=1 (aligned pair once, heatmap only as *_b64) + X-API-Key header (never in the query string)
  const body = { ...req, compact: true };
  try {
    const r = await fetchEngineWithRetry(url + '/v1/insole?compact=1', { method: 'POST', headers: { 'Content-Type': 'application/json', ...engineKeyHeaders() }, body: JSON.stringify(body), signal: ac.signal }, {
      onWait: () => clearTimeout(t),
      onResume: () => { clearTimeout(t); t = setTimeout(() => ac.abort(), timeoutMs); }
    });
    if (!r.ok) { const e = new Error('engine HTTP ' + r.status); e.status = r.status; try { const j = await r.json(); e.detail = typeof j?.detail === 'string' ? j.detail : (j?.error || null); } catch {} throw e; }
    const j = await r.json();
    if (j && typeof j === 'object' && j.status === 'error') { const e = new Error('engine status error'); e.status = 422; e.detail = j.error ? String(j.error).replace(/\S*\/\S*/g, '') : null; throw e; }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') { const x = new Error('engine timeout'); x.status = 0; x.timeout = true; throw x; }
    if (e.status === 429) { e.message = 'Please wait a moment and try again.'; throw e; }
    if (e.status == null) { const x = new Error('engine not reachable'); x.status = 0; x.network = true; throw x; }
    throw e;
  }
  finally { clearTimeout(t); }
}
export function decodeInsole(A, r) { // -> three geometry in the app frame (Y-up), or null
  const ins = r?.insole; let data = ins?.data || null;
  if (!data && typeof r?.aligned?.insole_stl_b64 === 'string') data = r.aligned.insole_stl_b64; // v17.0 compact=1: STL only in aligned
  if (!data || (ins?.format || 'stl') !== 'stl') return null;
  const s = atob(data.replace(/^data:[^,]*,/, '')), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  const g = new A.STLLoader().parse(u.buffer); g.userData.buf = u.buffer; return g;
}
// compact record stored on the order (no mesh payloads)
export function engineSummary(r, req) {
  return { at: new Date().toISOString(), requestId: r.requestId || req?.requestId || null, engineVersion: r.engineVersion || r.version || null, percent: r.contact?.percent ?? null, regions: r.contact?.regions || null,
    measurements: r.measurements || null, suggestedRx: r.suggestedRx || null, text: r.text || null, warnings: r.warnings || [], insole: r.insole ? { format: r.insole.format || 'stl', url: r.insole.url || null, bytes: r.insole.data ? Math.round(r.insole.data.length * .75) : null, file: r.insole.file || null } : null };
}

// colours: green = contact band [-soft tissue, +1 mm], yellow 1-3 mm, red > 3 mm, purple = insole pushes in further (planned arch lift /
// posting / pad – the engine v1 does not send per-vertex classes yet, so unplanned pressure looks the same; see its region warnings)
// engine per-vertex heatmap: one signed distance (mm; + gap, - insole into the foot) per STL triangle corner of the scan we sent,
// i.e. three.js STLLoader / toNonIndexed() order of state.rawScans[side].geo
export function engineDistances(r) {
  const h = r?.contact?.heatmap; if (!h || h.kind !== 'per-vertex') return null;
  if (Array.isArray(h.distancesMm)) return Float32Array.from(h.distancesMm);
  const b = h.data_b64 || r.contact?.per_vertex_distance_b64; if (!b) return null;
  const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Float32Array(u.buffer);
}
const HEX = c => new THREE.Color(c);
export function engineFootGeometry(A, side, dist, colors, tol = 0.5) {
  const raw = A.state.rawScans?.[side]?.geo, M = A.state.feet[side]?.align?.toApp; if (!raw || !dist || !M) return null;
  const g = raw.index ? raw.toNonIndexed() : raw.clone(); const n = g.attributes.position.count;
  if (n !== dist.length) { console.warn('engine heatmap length', dist.length, 'vs scan corners', n); return { error: 'heatmap has ' + dist.length + ' values, the scan has ' + n + ' corners' }; }
  g.applyMatrix4(new THREE.Matrix4().fromArray(M));
  const C = { contact: HEX(colors.contact), gap: HEX(colors.gap), far: HEX(colors.far), press: HEX(colors.intended), none: HEX(colors.none) }, col = new Float32Array(n * 3), P = g.attributes.position;
  for (let i = 0; i < n; i++) { const d = dist[i], y = P.getY(i); const c = !isFinite(d) || y > 25 ? C.none : d < -tol ? C.press : d <= 1 ? C.contact : d <= 3 ? C.gap : C.far; col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return { geometry: g };
}

/* ================= v15.8 platform intake: shoe type, weight / support level, staff sliders ================= */
export const SHOE_TYPES = [['sport', 'Sport shoes', 16], ['casual', 'Casual', 13], ['dress', 'Dress/leather', 10], ['work', 'Work/safety', 18]];
export const shoeLabel = t => (SHOE_TYPES.find(x => x[0] === t) || SHOE_TYPES[1])[1];
export const SUPPORT_LEVELS = [['standard', 'Standard'], ['reinforced', 'Reinforced'], ['extra', 'Extra support']];
export const supportLabel = l => (SUPPORT_LEVELS.find(x => x[0] === l) || [l, l || '–'])[1];
export function supportFromWeight(kg) { const w = +kg; if (!isFinite(w) || w <= 0) return 'standard'; return w < 70 ? 'standard' : w <= 95 ? 'reinforced' : 'extra'; }
export const SIZE_SYSTEMS = [['eu', 'EU'], ['us_men', 'US men'], ['us_women', 'US women'], ['uk', 'UK']];
export const STAFF_PARAMS = [
  ['shell_thickness_mm', 'Shell thickness', 1.5, 6.0, 0.1, 'mm'],
  ['arch_support_mm', 'Arch support (added to auto arch lift)', -3.0, 6.0, 0.5, 'mm'],
  ['heel_thickness_mm', 'Heel thickness', 3.0, 10.0, 0.5, 'mm'],
  ['heel_cup_depth_mm', 'Heel cup depth', 6.0, 22.0, 0.5, 'mm']];
export const clampStaff = (k, v) => { const p = STAFF_PARAMS.find(x => x[0] === k); v = +v; if (!p || !isFinite(v)) return null; return Math.min(p[3], Math.max(p[2], v)); };
// intake stored on the order workflow (w.intake) – customer copy lives in customer.settings.intake
export function intakeOf(w, c) { return { shoe_type: 'casual', weight_kg: null, support_level: null, staff: {}, ...(c?.settings?.intake || {}), ...(w?.intake || {}) }; }
export function intakeFields(w, c) {
  const it = intakeOf(w, c), out = { shoe_type: SHOE_TYPES.some(x => x[0] === it.shoe_type) ? it.shoe_type : 'casual' };
  if (it.weight_kg != null && isFinite(+it.weight_kg) && +it.weight_kg > 0) out.weight_kg = +it.weight_kg;
  if (it.support_level && SUPPORT_LEVELS.some(x => x[0] === it.support_level)) out.support_level = it.support_level;
  if (it.shoe_size != null && it.shoe_size !== '' && isFinite(+it.shoe_size) && +it.shoe_size > 0) { out.shoe_size = +it.shoe_size; out.size_system = SIZE_SYSTEMS.some(x => x[0] === it.size_system) ? it.size_system : 'eu'; } // v15.9 optional shoe size
  for (const [k] of STAFF_PARAMS) { const v = it.staff?.[k]; if (v != null && v !== '' && isFinite(+v)) out[k] = clampStaff(k, v); }
  return out;
}
// resolved engine metadata, read defensively: metadata / meta / top level / support / effective_params
export function engineMeta(r) {
  if (!r || typeof r !== 'object') return null;
  const boxes = [r.metadata, r.meta, r, r.support, r.resolved, r.effective].filter(x => x && typeof x === 'object');
  const pick = (...keys) => { for (const b of boxes) for (const k of keys) if (b[k] != null && typeof b[k] !== 'object') return b[k]; return null; };
  const pickObj = (...keys) => { for (const b of boxes) for (const k of keys) if (b[k] && typeof b[k] === 'object') return b[k]; return null; };
  const eff = pickObj('effective_params', 'effectiveParams', 'effective', 'resolved_params') || {};
  const ps = pickObj('print_settings', 'printSettings', 'print') || {};
  const shoe = pick('shoe_type', 'shoeType'), lvl = pick('support_level', 'supportLevel');
  const out = { shoe_type: shoe, support_level: lvl, weight_kg: pick('weight_kg', 'weightKg'),
    effective: Object.fromEntries(Object.entries(eff).filter(([, v]) => v != null && typeof v !== 'object')),
    print: { infill_pct: ps.infill_pct ?? ps.infillPct ?? ps.infill ?? pick('infill_pct', 'infillPct'), walls: ps.wall_count ?? ps.walls ?? ps.wallCount ?? pick('wall_count', 'walls'), pattern: ps.infill_pattern ?? ps.pattern ?? null },
    engineVersion: r.engineVersion || null };
  // v15.9 exact keys first (top level), then the fallbacks
  if (r.shoe_type != null && typeof r.shoe_type !== 'object') out.shoe_type = r.shoe_type;
  if (r.support_level != null && typeof r.support_level !== 'object') out.support_level = r.support_level;
  const rs = [r.recommended_size, r.recommendedSize, ...boxes.map(b => b.recommended_size)].find(x => x && typeof x === 'object');
  if (rs) out.recommended_size = Object.fromEntries(['eu', 'us_men', 'us_women', 'uk', 'mondopoint_mm'].filter(k => rs[k] != null).map(k => [k, rs[k]]));
  const pr = [r.shoe_type_preset, r.shoeTypePreset, ...boxes.map(b => b.shoe_type_preset)].find(x => x && typeof x === 'object');
  if (pr) out.shoe_type_preset = Object.fromEntries(Object.entries(pr).filter(([, v]) => v != null && typeof v !== 'object'));
  const su = [r.size_used, r.effective_params?.size_used, ...boxes.map(b => b.size_used)].find(x => x && typeof x === 'object');
  if (su) out.size_used = Object.fromEntries(Object.entries(su).filter(([, v]) => v != null && typeof v !== 'object'));
  const cup = r.effective_params?.heel_cup_depth_mm ?? out.effective.heel_cup_depth_mm; if (cup != null && isFinite(+cup)) out.heel_cup_depth_mm = +cup; // heel cup actually used (not rxUsed.heel_cup)
  const any = out.recommended_size || out.shoe_type || out.support_level || Object.keys(out.effective).length || out.print.infill_pct != null || out.print.walls != null;
  return any ? out : null;
}
const EFF_LABEL = { heel_cup_depth_mm: 'Heel cup depth', shell_thickness_mm: 'Shell thickness', heel_thickness_mm: 'Heel thickness', arch_support_mm: 'Arch support add', arch_lift_mm: 'Arch lift', toe_thickness_mm: 'Toe thickness' };
export function engineMetaRows(m, intake) {
  const rows = [];
  const shoe = m?.shoe_type || intake?.shoe_type; if (shoe) rows.push(['Shoe type', shoeLabel(shoe)]);
  if (intake?.weight_kg) rows.push(['Weight', intake.weight_kg + ' kg']);
  const lvl = m?.support_level || intake?.support_level || (intake?.weight_kg ? supportFromWeight(intake.weight_kg) : null); if (lvl) rows.push(['Support level', supportLabel(lvl) + (m?.support_level ? '' : ' (from weight)')]);
  const rs = m?.recommended_size; if (rs && rs.eu != null) rows.push(['Recommended size', 'EU ' + rs.eu + (rs.us_men != null ? ' · US men ' + rs.us_men : '') + (rs.us_women != null ? ' · US women ' + rs.us_women : '') + (rs.uk != null ? ' · UK ' + rs.uk : '') + (rs.mondopoint_mm != null ? ' · Mondopoint ' + rs.mondopoint_mm : '')]);
  if (intake?.shoe_size) rows.push(['Shoe size entered', (SIZE_SYSTEMS.find(x => x[0] === (intake.size_system || 'eu')) || SIZE_SYSTEMS[0])[1] + ' ' + intake.shoe_size]);
  const su = m?.size_used; if (su?.insole_length_mm != null) rows.push(['Insole length (engine)', (+su.insole_length_mm.toFixed(1)) + ' mm' + (su.mode === 'shoe_size' ? ' · scaled to shoe size' : ' · scaled to foot length')]);
  if (m?.heel_cup_depth_mm != null) rows.push(['Heel cup depth (engine)', (+m.heel_cup_depth_mm.toFixed(2)) + ' mm']);
  for (const [k, v] of Object.entries(m?.effective || {})) { if (k === 'heel_cup_depth_mm' || k === 'insole_length_mm') continue; rows.push([(EFF_LABEL[k] || k.replace(/_/g, ' ')) + ' (engine)', typeof v === 'number' ? (+v.toFixed(2)) + (k.endsWith('_mm') ? ' mm' : '') : String(v)]); }
  if (m?.print?.infill_pct != null) rows.push(['Infill', m.print.infill_pct + ' %' + (m.print.pattern ? ' · ' + m.print.pattern : '')]);
  if (m?.print?.walls != null) rows.push(['Walls', String(m.print.walls)]);
  for (const [k] of STAFF_PARAMS) if (intake?.staff?.[k] != null) rows.push([(EFF_LABEL[k] || k) + ' (staff set)', intake.staff[k] + ' mm']);
  return rows;
}
