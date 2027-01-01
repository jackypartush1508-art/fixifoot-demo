import { currentDisplayFit, overlayFit, engineFitFields, gapText } from './engine-fit.js';
// Fixifoot v16.0 – 3D fit studio: the foot scan (X-ray style) on the generated insole, coloured by the REAL foot-to-insole gap.
//  Source: engine POST /v1/insole aligned pair (foot_stl_b64 + insole_stl_b64, shared frame) + classes_b64; fallback = in-app preview (labelled).
//  Gap per foot vertex = distance to the insole surface (gapfit.js, spatial hash, web worker) minus the engine's top cover.
import * as THREE from 'three';
import { contactCheck, rasterTop, placeImported } from './contact.js';
import { buildEngineRequest, callEngine, decodeInsole, engineDistances, engineUrl, engineMeta, intakeFields } from './engine.js';
import { BANDS, computeGap, fitMetrics, bandGrid, section, coverOf } from './gapfit.js';

const SIDES = ['R', 'L'];
const sideName = s => (s === 'R' ? 'Right' : 'Left');
const S = { layers: { foot: true, contact: true, insole: true }, skeleton: true, side: null, opacity: 0.66, zoom: 1, spin: false, explode: false, src: new Map(), viewers: new Map(), pending: new Map(), token: 0 };

function parseStlB64(A, b64) {
  if (!b64 || typeof b64 !== 'string') return null;
  try { const s = atob(b64.replace(/^data:[^,]*,/, '')), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); const g = new A.STLLoader().parse(u.buffer); g.userData.buf = u.buffer; return g; } catch (e) { console.warn('fit3d stl', e); return null; }
}
// optional aligned pair from a future engine version (top level, or nested under aligned / alignedPair / meshes)
export function alignedPair(r) {
  if (!r || typeof r !== 'object') return null;
  for (const box of [r.aligned, r.alignedPair, r.aligned_pair, r, r.meshes]) { // v17.0: canonical aligned.* first (compact=1)
    if (!box || typeof box !== 'object') continue;
    const f = box.foot_stl_b64 || box.footStlB64, i = box.insole_stl_b64 || box.insoleStlB64;
    if (typeof f === 'string' && typeof i === 'string') return { foot: f, insole: i, frame: box.frame || box.aligned_frame || r.aligned_frame || 'shared' };
  }
  return null;
}
// v17.0 H1: last engine failure per side (in memory only)
S.fail = new Map();
function emitEngineState() { try { window.dispatchEvent(new CustomEvent('fx-engine-state', { detail: engineFailures() })); } catch {} }
export function engineFailures() { return Object.fromEntries([...S.fail.entries()]); }
export function engineFailure(side) { return S.fail.get(side) || null; }
const srcKey = (A, side, o, c) => side + '|' + (A.state.rawScans?.[side]?.name || '') + '|' + (A.state.feet[side]?.mapId || '') + '|' + JSON.stringify(intakeFields(o?.wf, c)) + '|' + (A.state.product?.id || '') + '|' + JSON.stringify([A.state.sizeMode || 'scan', A.state.rx?.[side] || null, A.state.edit?.[side] || null, A.state.fitOver?.[side] || null]);
export function clearFit3DCache() { S.src.clear(); S.fail.clear(); emitEngineState(); }
// Z-up engine frame (+Y heel->toe) -> app Y-up (heel at +z): (x, y, z) -> (x, z, -y). A pure view rotation, applied to both meshes.
const ZUP_TO_YUP = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
// mock hook for tests: window.__fixi3dMock = response object
const mockRes = () => (typeof window !== 'undefined' && window.__fixi3dMock) || null;

export async function engineFor(A, side, c, o, opts = {}) {
  const key = srcKey(A, side, o, c); if (S.src.has(key)) return S.src.get(key);
  if (S.pending.has(key)) return S.pending.get(key);
  const p = (async () => {
    let out;
    try {
      if (!engineUrl()) throw new Error('no engine URL');
      const req = buildEngineRequest(A, c || {}, o || { id: 'PREVIEW' }, side);
      const r = mockRes() ? JSON.parse(JSON.stringify(mockRes())) : await callEngine(req, { timeoutMs: 90000 });
      try { opts.onEngine?.(side, r); } catch (e) { console.warn(e); }
      try { window.__fixiV20?.captureEngineDiagnostics(side, r); } catch (e) { console.warn('v20 diagnostics', e); } // v20: keep engine diagnostics (if the engine sends it)
      if (r.status && r.status !== 'ok') throw new Error('engine status ' + r.status);
      const md = A.footModel(side), toApp = A.state.feet[side]?.align?.toApp;
      const pair = alignedPair(r);
      if (pair) {
        const foot = parseStlB64(A, pair.foot), ins = parseStlB64(A, pair.insole);
        if (foot && ins) {
          // both meshes share one frame. "shared" = engine frame (Z-up, +Y heel->toe, mm), foot already resting on the insole:
          // drawn as they come, only turned Z-up -> Y-up for the viewer (same turn for both, no scan alignment).
          const fr = String(pair.frame || 'shared').split(/[ ,]/)[0].toLowerCase();
          if (fr === 'scan' && toApp) { const M = new THREE.Matrix4().fromArray(toApp); foot.applyMatrix4(M); ins.applyMatrix4(M); }
          else if (fr !== 'app') { foot.applyMatrix4(ZUP_TO_YUP); ins.applyMatrix4(ZUP_TO_YUP); }
          out = { kind: 'pair', foot, insole: ins, res: r, dist: engineDistances(r), classes: engineClasses(r), frame: fr };
        }
      }
      if (!out) {
        const g = decodeInsole(A, r); if (!g) throw new Error('engine returned no insole STL');
        const reg = placeImported(g, md, { buf: g.userData?.buf, side, frame: r.insole?.frame?.split(/[ ,]/)[0], toApp });
        out = { kind: 'engine', insole: reg.geometry, res: r, dist: engineDistances(r), classes: engineClasses(r), place: reg.info?.method };
      }
    } catch (e) { out = { kind: 'app', error: e.message, status: e.status ?? (e.name === 'AbortError' ? 0 : undefined), timeout: !!e.timeout, detail: e.detail || null }; }
    // v17.0 H1: never cache a failed engine call, so Retry (or a saved API key) really asks the engine again
    if (out.kind === 'app') { S.fail.set(side, { status: out.status ?? 0, error: out.error, timeout: out.timeout, detail: out.detail, at: Date.now() }); }
    else { S.src.set(key, out); S.fail.delete(side); }
    S.pending.delete(key); emitEngineState();
    return out;
  })();
  S.pending.set(key, p); return p;
}

// foot mesh in the app frame
function footApp(A, side) {
  const up = A.state.uploaded?.[side]?.geometry; if (up) { const g = up.index ? up.toNonIndexed() : up.clone(); g.deleteAttribute('color'); return g; }
  const raw = A.state.rawScans?.[side]?.geo, M = A.state.feet[side]?.align?.toApp; if (!raw || !M) return null;
  const g = raw.index ? raw.toNonIndexed() : raw.clone(); g.applyMatrix4(new THREE.Matrix4().fromArray(M)); return g;
}
// engine classes (uint8, one per scan corner, same order as the distances)
export function engineClasses(r) {
  const b = r?.contact?.heatmap?.classes_b64 || r?.classes_b64; if (!b || typeof b !== 'string') return null;
  try { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; } catch { return null; }
}
export const CLASS_INFO = {
  0: { key: 'none', label: 'Outside the foot', color: null },
  1: { key: 'contact', label: 'Touching 0–1 mm', color: '#27ae60' },
  2: { key: 'planned', label: 'Planned support', color: '#146c36' },
  3: { key: 'near', label: 'Small gap 1–3 mm', color: '#f2c94c' },
  4: { key: 'gap', label: 'Gap > 3 mm', color: '#e67e22' },
  5: { key: 'press', label: 'Pressing beyond plan', color: '#c2185b' },
  6: { key: 'relief', label: 'Relief (planned)', color: '#b9c4cf' } };
// scan-corner values -> grid in the display frame

function gridSpec(ins) { ins.computeBoundingBox(); const b = ins.boundingBox, res = 2; const x0 = b.min.x - 4, z0 = b.min.z - 4; return { x0, z0, res, nx: Math.ceil((b.max.x + 4 - x0) / res) + 1, nz: Math.ceil((b.max.z + 4 - z0) / res) + 1 }; }
function smoothClasses(g, G, passes = 2) {
  if (!g) return g; let cur = Int8Array.from(g);
  for (let p = 0; p < passes; p++) { const nx = Int8Array.from(cur);
    for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i; if (cur[k] < 0) continue; const v = new Uint8Array(7); v[cur[k]] += 2;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= G.nx || b >= G.nz) continue; const c = cur[b * G.nx + a]; if (c >= 0) v[c]++; }
      let best = cur[k]; for (let c = 0; c < 7; c++) if (v[c] > v[best]) best = c; nx[k] = best; }
    cur = nx; }
  return cur;
}

/* ================= v16.0 studio: real foot-to-insole gap, X-ray foot, glowing platform ================= */
const RM = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
export const reducedMotion = () => RM;
const bandHex = b => BANDS[b]?.color || '#15181d';
// geometries for one side in the display frame (Y-up, heel at max z), foot already seated on the insole
function prepare(A, side, src, opts = {}) {
  const md = A.footModel(side); if (!md) throw new Error('no foot model');
  let foot = src.kind === 'pair' ? src.foot.clone() : footApp(A, side); if (!foot) throw new Error('no scan mesh');
  let ins = src.kind === 'app' ? A.fitFor(side)?.geo?.clone() : src.insole.clone(); if (!ins) throw new Error('no insole');
  if (foot.index) foot = foot.toNonIndexed(); if (ins.index) ins = ins.toNonIndexed();
  foot.deleteAttribute('color'); ins.deleteAttribute('color');
  if (src.kind !== 'pair') {
    const rx = opts.rx?.[side] || A.state.rx?.[side] || {};
    try { const res = contactCheck(md, ins, { params: A.currentSpec(side)?.params, rx, scanMethod: rx.scanMethod || 'unknown', soft: true });
      const { a, b, cz, x0, z0 } = res.placement; foot.applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, b, 1, cz, a - b * x0 - cz * z0, 0, 0, 1, 0, 0, 0, 0, 1)); } catch (e) { console.warn('fit3d contact', e); }
  }
  if (!foot.attributes.normal) foot.computeVertexNormals(); if (!ins.attributes.normal) ins.computeVertexNormals();
  const classes = src.kind === 'pair' && src.classes && src.classes.length === foot.attributes.position.count ? src.classes : null;
  return { md, foot, ins, classes, cover: src.kind === 'pair' ? coverOf(src.res) : 0 };
}
// gap computation: web worker when possible (keeps the phone UI smooth), else main thread. Cached per engine result.
let worker = null, wid = 0; const wcb = new Map();
function runGap(foot, ins, classes, cover) {
  const f = Float32Array.from(foot.attributes.position.array), i = Float32Array.from(ins.attributes.position.array), c = classes ? Uint8Array.from(classes) : null;
  const local = () => { const G = computeGap(f, i, c, { coverMm: cover }); return { G, m: fitMetrics(f, G, c), grid: bandGrid(f, G), foot: f }; };
  try {
    if (!worker) { worker = new Worker(new URL('./gapfit-worker.js', import.meta.url), { type: 'module' }); worker.onmessage = e => { const cb = wcb.get(e.data.id); if (cb) { wcb.delete(e.data.id); cb(e.data); } }; worker.onerror = () => { worker = null; for (const cb of wcb.values()) cb({ ok: false }); wcb.clear(); }; }
    const id = ++wid; return new Promise(res => { const t = setTimeout(() => { wcb.delete(id); res(local()); }, 20000);
      wcb.set(id, d => { clearTimeout(t); if (!d.ok) return res(local()); res({ G: { ...d.G, coverMm: cover }, m: d.m, grid: d.grid, foot: f }); });
      worker.postMessage({ id, foot: f, ins: i, classes: c, coverMm: cover }); });
  } catch (e) { console.warn('gap worker', e); return Promise.resolve(local()); }
}
const GAPS = new WeakMap();
function gapOf(src, prep) { if (src.kind === 'app' && !src.error && !src.preview) return Promise.resolve(null); let p = GAPS.get(src); if (!p) { p = runGap(prep.foot, prep.ins, prep.classes, prep.cover); GAPS.set(src, p); } return p; }
// fit summary for a side without drawing (order save, Advanced both-feet views)
// v16.1 phone carousel: cross-sections at heel / arch / midfoot / forefoot / toes (real gaps)
export const SECTION_STOPS = [['Heel', 0.12], ['Arch', 0.38], ['Midfoot', 0.52], ['Forefoot', 0.72], ['Toes', 0.9]];
function sectionsOf(g) { try { return SECTION_STOPS.map(([name, f]) => ({ name, f, sec: section(g.foot, g.G, f) })); } catch (e) { return null; } }
export { drawSection };
export async function fitSummary(A, side, customer, order) {
  const src = await engineFor(A, side, customer, order); const prep = prepare(A, side, src.kind === 'app' ? (src.preview = true, src) : src);
  const g = await gapOf(src, prep); return g ? { side, kind: src.kind, m: g.m, grid: g.grid, src, sections: sectionsOf(g) } : null;
}
export function sourceLabel(kind) { return kind === 'pair' ? 'Live fit from the Fixifoot engine' : kind === 'engine' ? 'Insole from the Fixifoot engine' : 'Preview only – engine offline, not for production'; }
function bandGridXZ(foot, band, G) {
  const P = foot.attributes.position, N = G.nx * G.nz, v = new Uint16Array(N * 4), out = new Int8Array(N).fill(-1);
  for (let i = 0; i < band.length; i++) { const b = band[i]; if (b < 0) continue; const ii = Math.floor((P.getX(i) - G.x0) / G.res), jj = Math.floor((P.getZ(i) - G.z0) / G.res); if (ii < 0 || jj < 0 || ii >= G.nx || jj >= G.nz) continue; v[(jj * G.nx + ii) * 4 + b]++; }
  for (let k = 0; k < N; k++) { let best = -1, bv = 0; for (let b = 0; b < 4; b++) if (v[k * 4 + b] > bv) { bv = v[k * 4 + b]; best = b; } out[k] = best; }
  return out;
}
// fill empty grid cells (foot mesh spacing > grid step) from their neighbours, so the coloured top has no black speckles
function fillGaps(g, G, passes) {
  let cur = g; for (let p = 0; p < passes; p++) { const nx = Int8Array.from(cur); let changed = 0;
    for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i; if (cur[k] >= 0) continue; const v = [0, 0, 0, 0]; let n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= G.nx || b >= G.nz) continue; const c = cur[b * G.nx + a]; if (c >= 0) { v[c]++; n++; } }
      if (n >= 3) { let best = 0; for (let c = 1; c < 4; c++) if (v[c] > v[best]) best = c; nx[k] = best; changed++; } }
    cur = nx; if (!changed) break; }
  return cur;
}
const MISSING = '#64748B'; // grey: insole area with no foot scan data above it
// v16.3 item 8: richer, more saturated heatmap colours on the insole (same classes/gaps, colour only)
function heatCol(c, hex) { c.set(hex); const h = {}; c.getHSL(h); c.setHSL(h.h, Math.min(1, h.s * 1.45), Math.min(h.l, 0.5)); return c; } // grey: insole area with no foot scan data above it
// v16.4 item 2: smooth, richer contact ramp built ONLY from the real band grid (classes/gaps):
// band values are blurred into a continuous field, then mapped cyan (closest contact) -> saturated green -> yellow-orange,
// with warm yellow-orange at the outer rim of the contact area and wherever the real band is a gap / needs a check.
function bandField(grid, G) {
  if (!grid) return null; const N = G.nx * G.nz, f = new Float32Array(N), m = new Float32Array(N);
  for (let k = 0; k < N; k++) { if (grid[k] >= 0) { f[k] = grid[k]; m[k] = 1; } }
  for (let p = 0; p < 3; p++) { const nf = new Float32Array(N), nm = new Float32Array(N);
    for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i; let sf = f[k] * 2, sm = m[k] * 2;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { if (!di && !dj) continue; const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= G.nx || b >= G.nz) continue; const q = b * G.nx + a; sf += f[q]; sm += m[q]; }
      nf[k] = sm > 0 ? sf / sm : 0; nm[k] = sm / 10; }
    f.set(nf); m.set(nm); }
  // distance (cells) from each contact cell to the outside of the contact area, for the warm rim strip
  const dist = new Float32Array(N).fill(0), R = 4;
  for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i; if (grid[k] < 0) continue; let best = R;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) { const a = i + di, b = j + dj; const out = a < 0 || b < 0 || a >= G.nx || b >= G.nz || grid[b * G.nx + a] < 0; if (out) best = Math.min(best, Math.hypot(di, dj)); }
    dist[k] = best; }
  return { f, dist, R };
}
const RAMP = [[0.00, '#16b8dc'], [0.22, '#1fcf9a'], [0.45, '#3fdc5a'], [0.68, '#b9e23a'], [0.86, '#f2c832'], [1.00, '#f59a2c']];
function rampCol(c, t) { t = Math.max(0, Math.min(1, t)); let a = RAMP[0], b = RAMP[RAMP.length - 1];
  for (let i = 1; i < RAMP.length; i++) if (t <= RAMP[i][0]) { a = RAMP[i - 1]; b = RAMP[i]; break; }
  const u = (t - a[0]) / Math.max(1e-6, b[0] - a[0]); return c.set(a[1]).lerp(new THREE.Color(b[1]), u); }
function glowCol(c, k, F, grid) {
  const v = F.f[k], rim = 1 - Math.min(1, F.dist[k] / F.R); // 1 at the rim, 0 inside
  let t = 0.10 + 0.30 * Math.min(1, v / 1.2);            // close contact: cyan -> green
  t = Math.max(t, Math.min(1, Math.max(0, v - 1.2) / 1.6) * 0.9 + (v > 1.2 ? 0.45 : 0)); // real gaps: yellow-orange
  t = Math.max(t, 0.55 * Math.pow(rim, 1.6) + 0.25 * rim * (v < 1.2 ? 1 : 0));   // soft warm rim strip
  if (grid[k] === 3) t = Math.max(t, 0.9);
  return rampCol(c, t);
}
function colourInsole(ins, G, grid, F) {
  const g = ins.clone(); const P = g.attributes.position, N = g.attributes.normal, col = new Float32Array(P.count * 3), base = new THREE.Color('#14171c'), cc = new THREE.Color();
  const top = rasterTop(g, G);
  for (let t = 0; t < P.count; t += 3) {
    let c = base; const ny = (N.getY(t) + N.getY(t + 1) + N.getY(t + 2)) / 3;
    if (grid && ny > 0.35) { const cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, cy = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, cz = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3;
      const ii = Math.floor((cx - G.x0) / G.res), jj = Math.floor((cz - G.z0) / G.res);
      if (ii >= 0 && jj >= 0 && ii < G.nx && jj < G.nz) { const k = jj * G.nx + ii; if (isFinite(top[k]) && Math.abs(cy - top[k]) < 1.5) c = grid[k] >= 0 ? (F ? glowCol(cc, k, F, grid) : heatCol(cc, bandHex(grid[k]))).multiplyScalar(1.0) : cc.set(MISSING).multiplyScalar(0.55); } }
    else if (grid && ny > -0.25) { const cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, cy = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, cz = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3;
      const ii = Math.floor((cx - G.x0) / G.res), jj = Math.floor((cz - G.z0) / G.res); let best = -1, bd = 1e9, ty = NaN;
      for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) { const a = ii + di, b2 = jj + dj; if (a < 0 || b2 < 0 || a >= G.nx || b2 >= G.nz) continue; const k = b2 * G.nx + a; if (!isFinite(top[k])) continue; const dd = di * di + dj * dj; if (dd < bd) { bd = dd; best = k; } }
      if (best >= 0 && top[best] - cy < 7) { const fade = Math.max(0.35, 1 - Math.max(0, top[best] - cy) / 9); c = grid[best] >= 0 ? (F ? glowCol(cc, best, F, grid) : heatCol(cc, bandHex(grid[best]))).multiplyScalar(1.0 * fade) : cc.set(MISSING).multiplyScalar(0.5); } }
    for (let q = 0; q < 3; q++) { col[3 * (t + q)] = c.r; col[3 * (t + q) + 1] = c.g; col[3 * (t + q) + 2] = c.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}
// glowing contact layer: the plantar foot surface coloured by gap band (additive, so un-banded parts vanish)
function contactLayer(foot, band) {
  const g = foot.clone(), n = g.attributes.position.count, col = new Float32Array(n * 3), cc = new THREE.Color();
  const bf = new Float32Array(n).fill(-1); for (let i = 0; i < n; i++) bf[i] = band[i];
  // v16.4: smooth the real per-vertex bands over mesh neighbours, then use the same cyan -> green -> yellow-orange ramp
  const adj = new Map(); const idx = g.index; const P = g.attributes.position;
  const key = i => Math.round(P.getX(i) * 10) + '_' + Math.round(P.getY(i) * 10) + '_' + Math.round(P.getZ(i) * 10);
  const rep = new Int32Array(n), first = new Map(); for (let i = 0; i < n; i++) { const k = key(i); if (!first.has(k)) first.set(k, i); rep[i] = first.get(k); }
  const link = (a, b) => { a = rep[a]; b = rep[b]; if (a === b) return; if (!adj.has(a)) adj.set(a, new Set()); if (!adj.has(b)) adj.set(b, new Set()); adj.get(a).add(b); adj.get(b).add(a); };
  const tri = idx ? idx.count : n; for (let t = 0; t < tri; t += 3) { const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2; link(a, b); link(b, c); link(c, a); }
  let cur = Float32Array.from(bf, (v, i) => bf[rep[i]]);
  for (let p = 0; p < 6; p++) { const nx = Float32Array.from(cur); for (const [a, ns] of adj) { if (cur[a] < 0) continue; let s2 = cur[a] * 2, w = 2; for (const q of ns) if (cur[q] >= 0) { s2 += cur[q]; w++; } nx[a] = s2 / w; } cur = nx; }
  const edge = new Float32Array(n); for (const [a, ns] of adj) { let o = 0; for (const q of ns) if (bf[q] < 0 && cur[q] < 0) o++; edge[a] = Math.min(1, o / 2); }
  for (let p = 0; p < 3; p++) { const ne = Float32Array.from(edge); for (const [a, ns] of adj) { let s2 = edge[a], w = 1; for (const q of ns) { s2 += edge[q]; w++; } ne[a] = s2 / w; } edge.set(ne); }
  for (let i = 0; i < n; i++) { const b = band[i]; if (b < 0) continue; const v = Math.max(0, cur[rep[i]]);
    let t = 0.10 + 0.30 * Math.min(1, v / 1.2);
    if (v > 1.2) t = Math.max(t, 0.45 + 0.9 * Math.min(1, (v - 1.2) / 1.6));
    const rim = Math.min(1, edge[rep[i]] * 1.8); t = Math.max(t, 0.8 * Math.pow(rim, 1.3));
    if (b === 3) t = Math.max(t, 0.88);
    rampCol(cc, t); col[3 * i] = cc.r; col[3 * i + 1] = cc.g; col[3 * i + 2] = cc.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6, blending: THREE.NormalBlending, depthWrite: false, side: THREE.DoubleSide })); m.toneMapped = false;
  m.name = 'f3dContact'; m.renderOrder = 3; return m;
}
// v16.1 decorative upper foot. Benjamin's scan (and most branch scans) is sole-only, so the upper foot is an illustration:
// a translucent skin + bone model (BodyParts3D, CC BY-SA 2.1 JP – assets/decor/LICENSE.txt) scaled to the scanned foot's
// length and width and seated on the scanned sole. No measurement is taken from it; all numbers come from the scan / engine gap.
let DECO = null;
const decoP = (typeof fetch === 'function' ? fetch(new URL('./assets/decor/foot_R.bin', import.meta.url)).then(r => (r.ok ? r.arrayBuffer() : null)) : Promise.resolve(null))
  .then(b => { if (!b) return null; const h = new DataView(b), ns = h.getUint32(0, true), fs = h.getUint32(4, true), nb = h.getUint32(8, true), fb = h.getUint32(12, true);
    let o = 24; const ps = new Int16Array(b, o, ns * 3); o += ns * 6; const pb = new Int16Array(b, o, nb * 3); o += nb * 6; const is = new Uint16Array(b, o, fs * 3); o += fs * 6; const ib = new Uint16Array(b, o, fb * 3);
    DECO = { ps, pb, is, ib, len: h.getFloat32(16, true), w: h.getFloat32(20, true) }; return DECO; }).catch(e => { console.warn('decor', e); return null; });
export const decorReady = () => decoP;
function decorativeFoot(foot, medialX = -1) {
  if (!DECO) return null;
  const P = foot.attributes.position, n = P.count;
  const b = new THREE.Box3().setFromBufferAttribute(P), L = b.max.z - b.min.z, W = b.max.x - b.min.x, cx = (b.min.x + b.max.x) / 2;
  // which end is the heel (narrower end quarter) and which side is medial (midfoot sits higher on the medial side)
  let wH = [Infinity, -Infinity], wT = [Infinity, -Infinity], yl = 0, nl = 0, yr = 0, nr = 0;
  for (let i = 0; i < n; i++) { const x = P.getX(i), z = P.getZ(i), t = (z - b.min.z) / L;
    if (t > 0.06 && t < 0.2) { wH[0] = Math.min(wH[0], x); wH[1] = Math.max(wH[1], x); } else if (t > 0.66 && t < 0.8) { wT[0] = Math.min(wT[0], x); wT[1] = Math.max(wT[1], x); } }
  const heelAtZ0 = wH[1] - wH[0] < wT[1] - wT[0];
  for (let i = 0; i < n; i++) { const t = (P.getZ(i) - b.min.z) / L, tt = heelAtZ0 ? t : 1 - t; if (tt < 0.35 || tt > 0.6) continue; const y = P.getY(i); if (P.getX(i) < cx) { yl += y; nl++; } else { yr += y; nr++; } }
  const med = nl > 20 && nr > 20 ? (yl / nl > yr / nr ? -1 : 1) : (medialX < 0 ? -1 : 1);
  const sz = L / DECO.len, sx = W / DECO.w, sy = sz, q = 1 / 20;
  // canonical model: engine frame (x, y heel->toe from 0, z up from 0), right foot. To display (Y-up, heel at max z): (x, z, -y)
  const build = (ps, is) => { const nv = ps.length / 3, pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) { pos[3 * i] = ps[3 * i] * q * sx; pos[3 * i + 1] = ps[3 * i + 2] * q * sy; pos[3 * i + 2] = -ps[3 * i + 1] * q * sz; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(Uint32Array.from(is), 1)); return g; };
  const sk = build(DECO.ps, DECO.is), bo = build(DECO.pb, DECO.pb && DECO.ib);
  // medial side of the canonical model: the toe tip (hallux) side
  let tipX = 0, tipZ = Infinity; { const p = sk.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 30 * sy && p.getZ(i) < tipZ) { tipZ = p.getZ(i); tipX = p.getX(i); } }
  const M = new THREE.Matrix4();
  if (heelAtZ0) M.multiply(new THREE.Matrix4().makeRotationY(Math.PI)); // heel at min z: turn round
  const mSide = heelAtZ0 ? -Math.sign(tipX) : Math.sign(tipX);
  if (mSide && mSide !== med) M.premultiply(new THREE.Matrix4().makeScale(-1, 1, 1));
  for (const g of [sk, bo]) { g.applyMatrix4(M); g.computeBoundingBox(); }
  const kb = sk.boundingBox, T = new THREE.Vector3(cx - (kb.min.x + kb.max.x) / 2, b.min.y - kb.min.y + 0.4, heelAtZ0 ? b.min.z - kb.min.z : b.max.z - kb.max.z);
  for (const g of [sk, bo]) { g.translate(T.x, T.y, T.z); g.computeVertexNormals(); g.computeBoundingBox(); }
  const grp = new THREE.Group(); grp.name = 'f3dDeco'; grp.userData.heelAtZ0 = heelAtZ0; grp.userData.soleY = b.min.y; grp.userData.len = L;
  const shell = new THREE.Mesh(sk, decoMaterial(0.9)); shell.renderOrder = 2; shell.name = 'f3dDecoShell'; grp.add(shell);
  const bones = new THREE.Mesh(bo, boneMaterial(0.9)); bones.renderOrder = 1; bones.name = 'f3dBones'; grp.add(bones);
  return grp;
}
// v19: lightweight procedural anatomical foot skeleton fallback (tibia/fibula distal, talus, calcaneus, tarsals, 5 metatarsals, phalanges)
// Auto-scaled to scanned foot length/width/height & mirrored cleanly on X for Left vs Right foot.
function buildProceduralSkeleton(foot, medialX = -1) {
  const P = foot.attributes.position;
  const b = new THREE.Box3().setFromBufferAttribute(P);
  const L = Math.max(120, b.max.z - b.min.z), W = Math.max(50, b.max.x - b.min.x);
  const cx = (b.min.x + b.max.x) / 2, y0 = b.min.y, zHeel = b.max.z;
  const med = medialX < 0 ? -1 : 1; // medial side X direction in display frame
  const grp = new THREE.Group(); grp.name = 'f3dBones';
  const mat = boneMaterial(0.52);
  const addBone = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(cx + med * x * W, y0 + y * L, zHeel - z * L);
    m.rotation.set(rx, ry, rz); m.renderOrder = 1; grp.add(m);
  };
  // Calcaneus (heel bone)
  const calc = new THREE.SphereGeometry(1, 14, 10); calc.scale(W * 0.19, L * 0.085, L * 0.13);
  addBone(calc, -0.02, 0.11, 0.13);
  // Talus + ankle mortise
  const talus = new THREE.SphereGeometry(1, 12, 10); talus.scale(W * 0.17, L * 0.075, L * 0.09);
  addBone(talus, 0.02, 0.21, 0.22);
  // Distal tibia & fibula shafts rising into ankle
  const tib = new THREE.CylinderGeometry(W * 0.13, W * 0.16, L * 0.24, 12);
  addBone(tib, 0.05, 0.36, 0.20, 0.08, 0, -med * 0.04);
  const fib = new THREE.CylinderGeometry(W * 0.055, W * 0.07, L * 0.22, 10);
  addBone(fib, -0.17, 0.34, 0.17, 0.06, 0, med * 0.05);
  // Navicular, cuboid & cuneiforms (midfoot arch)
  const nav = new THREE.SphereGeometry(1, 10, 8); nav.scale(W * 0.24, L * 0.065, L * 0.085);
  addBone(nav, 0.06, 0.18, 0.36, 0.22, 0, 0);
  // 5 Metatarsals (medial hallux ray -> lateral 5th ray) + phalanges
  const rays = [
    { x0: 0.24, x1: 0.28, z0: 0.43, z1: 0.72, y0: 0.15, y1: 0.065, r: 0.058, toe: 0.18 },
    { x0: 0.11, x1: 0.11, z0: 0.44, z1: 0.75, y0: 0.145, y1: 0.06, r: 0.042, toe: 0.16 },
    { x0: -0.02, x1: -0.05, z0: 0.43, z1: 0.73, y0: 0.135, y1: 0.055, r: 0.040, toe: 0.145 },
    { x0: -0.14, x1: -0.19, z0: 0.41, z1: 0.70, y0: 0.12, y1: 0.052, r: 0.038, toe: 0.13 },
    { x0: -0.26, x1: -0.32, z0: 0.38, z1: 0.66, y0: 0.105, y1: 0.05, r: 0.038, toe: 0.11 },
  ];
  for (const r of rays) {
    const p0 = new THREE.Vector3(cx + med * r.x0 * W, y0 + r.y0 * L, zHeel - r.z0 * L);
    const p1 = new THREE.Vector3(cx + med * r.x1 * W, y0 + r.y1 * L, zHeel - r.z1 * L);
    const d = p1.clone().sub(p0), len = d.length();
    const shaft = new THREE.CylinderGeometry(W * r.r * 0.82, W * r.r, len, 8);
    const m = new THREE.Mesh(shaft, mat);
    m.position.copy(p0).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    m.renderOrder = 1; grp.add(m);
    // Met head joint sphere
    const hd = new THREE.SphereGeometry(W * r.r * 1.15, 8, 8);
    const hm = new THREE.Mesh(hd, mat); hm.position.copy(p1); hm.renderOrder = 1; grp.add(hm);
    // Phalanx segment
    const p2 = new THREE.Vector3(cx + med * r.x1 * W, y0 + (r.y1 - 0.012) * L, zHeel - (r.z1 + r.toe) * L);
    const td = p2.clone().sub(p1), tlen = td.length();
    const ph = new THREE.CylinderGeometry(W * r.r * 0.62, W * r.r * 0.85, tlen, 8);
    const pm = new THREE.Mesh(ph, mat);
    pm.position.copy(p1).addScaledVector(td, 0.5);
    pm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), td.clone().normalize());
    pm.renderOrder = 1; grp.add(pm);
  }
  return grp;
}
function boneMaterial(op) {
  return new THREE.ShaderMaterial({ uniforms: { op: { value: op }, c1: { value: new THREE.Color('#a6dcff') }, c2: { value: new THREE.Color('#ffffff') } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform float op; uniform vec3 c1; uniform vec3 c2; varying vec3 vN; varying vec3 vV; void main(){ float d = abs(dot(normalize(vN), normalize(vV))); float f = pow(1.0 - d, 1.4); vec3 col = mix(c1 * (0.95 + 0.45 * d), c2, min(1.0, f * 1.25)); gl_FragColor = vec4(col, (0.42 + 0.55 * f) * min(1.0, op + 0.25)); }',
    transparent: true, depthWrite: false, side: THREE.FrontSide, blending: THREE.AdditiveBlending });
}
// decorative foot material: translucent blue with a soft rim, normal blending so the shape reads on the dark background
function decoMaterial(op) {
  return new THREE.ShaderMaterial({ uniforms: { op: { value: op }, c1: { value: new THREE.Color('#2f9fdc') }, c2: { value: new THREE.Color('#c8f4ff') } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform float op; uniform vec3 c1; uniform vec3 c2; varying vec3 vN; varying vec3 vV; void main(){ vec3 N = normalize(vN); float d = abs(dot(N, normalize(vV))); float f = pow(1.0 - d, 1.6); float li = 0.45 + 0.55 * max(0.0, dot(N, normalize(vec3(-0.45, 0.75, 0.5)))); vec3 col = mix(c1 * (0.35 + 0.75 * li) * (0.6 + 0.4 * d), c2, f); vec3 lit = normalize(vec3(-0.45, 0.75, 0.5)); float sp = pow(max(0.0, dot(reflect(-lit, N), normalize(vV))), 24.0); col += vec3(0.35) * sp; col += c2 * 0.35 * f; gl_FragColor = vec4(col, (0.16 + 0.74 * f + 0.18 * (1.0 - li) + 0.2 * sp) * op); }',
    transparent: true, depthWrite: false, side: THREE.DoubleSide });
}
// X-ray foot: fresnel rim glow, additive, opacity uniform (0..1)
function xrayMaterial(op) {
  return new THREE.ShaderMaterial({ uniforms: { op: { value: op }, c1: { value: new THREE.Color('#1a86d0') }, c2: { value: new THREE.Color('#b6ecff') } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform float op; uniform vec3 c1; uniform vec3 c2; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0); vec3 col = mix(c1, c2, f); gl_FragColor = vec4(col * (0.28 + 1.05 * f), (0.32 + 0.6 * f) * op); }',
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
}
let logoTex = null;
function logoTexture() { if (!logoTex) { logoTex = new THREE.TextureLoader().load('assets/logo.png'); logoTex.colorSpace = THREE.SRGBColorSpace; logoTex.anisotropy = 4; } return logoTex; }
function logoDecal(ins) { // blue FIXIFOOT logo on the insole top, heel area
  ins.computeBoundingBox(); const b = ins.boundingBox, L = b.max.z - b.min.z, W = b.max.x - b.min.x; if (!(L > 50)) return null;
  const zc = b.max.z - L * 0.2, xc = (b.min.x + b.max.x) / 2;
  const G = { x0: b.min.x - 2, z0: b.min.z - 2, res: 2 }; G.nx = Math.ceil((b.max.x + 2 - G.x0) / 2) + 1; G.nz = Math.ceil((b.max.z + 2 - G.z0) / 2) + 1;
  const T = rasterTop(ins, G); let y = T[Math.floor((zc - G.z0) / 2) * G.nx + Math.floor((xc - G.x0) / 2)]; if (!isFinite(y)) y = b.min.y + 3;
  const w = Math.min(W * 0.55, 48), h = w / 3.5;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: logoTexture(), transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.x = -Math.PI / 2; m.position.set(xc, y + 0.25, zc); m.renderOrder = 4; m.name = 'f3dLogo'; return m;
}
function glowTex(stops) { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'), g = x.createRadialGradient(128, 128, 0, 128, 128, 128); for (const [o, col] of stops) g.addColorStop(o, col); x.fillStyle = g; x.fillRect(0, 0, 256, 256); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
// glowing ring platform under the insole
function platform(grp, box) {
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), R = Math.max(size.x, size.z) * 0.56, y = box.min.y - 0.6;
  const disc = new THREE.Mesh(new THREE.CircleGeometry(R * 1.15, 96), new THREE.MeshBasicMaterial({ map: glowTex([[0, 'rgba(60,120,190,.14)'], [0.6, 'rgba(30,70,130,.05)'], [1, 'rgba(0,30,80,0)']]), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  disc.rotation.x = -Math.PI / 2; disc.position.set(c.x, y - 0.2, c.z); disc.renderOrder = -2; grp.add(disc);
  for (const [r0, r1, op] of [[R * 0.985, R, 0.42], [R * 1.07, R * 1.073, 0.16], [R * 0.6, R * 0.603, 0.07]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 160), new THREE.MeshBasicMaterial({ color: 0x6fb6e0, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(c.x, y, c.z); ring.renderOrder = -1; ring.name = 'f3dRing'; grp.add(ring);
  }
  const ticks = new THREE.Group(); for (let a = 0; a < 72; a++) { const t = new THREE.Mesh(new THREE.PlaneGeometry(a % 6 ? 0.5 : 0.9, a % 6 ? 3 : 6), new THREE.MeshBasicMaterial({ color: 0x6fb6e0, transparent: true, opacity: a % 6 ? 0.12 : 0.3, depthWrite: false, side: THREE.DoubleSide })); t.rotation.x = -Math.PI / 2; const ang = a / 72 * Math.PI * 2; t.position.set(c.x + Math.cos(ang) * R * 1.035, y, c.z + Math.sin(ang) * R * 1.035); t.rotation.z = -ang + Math.PI / 2; ticks.add(t); }
  grp.add(ticks);
}
function studio(vw) {
  if (vw._f3studio) return; vw._f3studio = true;
  vw.renderer.toneMapping = THREE.ACESFilmicToneMapping; vw.renderer.toneMappingExposure = 0.98;
  try {
    const pmrem = new THREE.PMREMGenerator(vw.renderer);
    const env = new THREE.Scene(); env.background = new THREE.Color(0x162436);
    const k1 = new THREE.Mesh(new THREE.PlaneGeometry(14, 7), new THREE.MeshBasicMaterial({ color: 0xe6f4ff, side: THREE.DoubleSide })); k1.position.set(0, 6, 4); k1.lookAt(0, 0, 0); env.add(k1);
    const k2 = new THREE.Mesh(new THREE.PlaneGeometry(10, 6), new THREE.MeshBasicMaterial({ color: 0x7bc8f6, side: THREE.DoubleSide })); k2.position.set(-6, 3, -4); k2.lookAt(0, 0, 0); env.add(k2);
    vw.scene.environment = pmrem.fromScene(env, 0.04).texture;
    pmrem.dispose();
  } catch {}
  const key = new THREE.DirectionalLight(0xfff6ee, 1.1); key.position.set(120, 320, 180); vw.scene.add(key);
  const rim = new THREE.DirectionalLight(0x7ac7ff, 1.0); rim.position.set(-220, 120, -240); vw.scene.add(rim);
  vw.scene.add(new THREE.HemisphereLight(0xcde4ff, 0x0e2233, 0.65));
}
function sectionPlane(box) {
  const s = box.getSize(new THREE.Vector3()); const m = new THREE.Mesh(new THREE.PlaneGeometry(s.x * 1.3, s.y * 3 + 30), new THREE.MeshBasicMaterial({ color: 0x38d6ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x7fe7ff, transparent: true, opacity: 0.8 })); m.add(e);
  m.name = 'f3dSection'; m.visible = false; return m;
}
// v16.1 exploded view (ref3): the foot (scan + decorative shell) lifted well above a glowing contact-interface layer, insole below
function applyExplode(g, instant = false) {
  if (!g) return; const on = !!S.explode;
  const targetFootY = on ? 68 : 0;
  const targetContactY = on ? -34 : -1.0;
  const c = g.getObjectByName('f3dContact');
  if (c) { c.visible = S.layers.contact; c.material.opacity = on ? 0.88 : 0.84; }
  if (instant || RM) {
    g.position.y = targetFootY;
    if (c) c.position.y = targetContactY;
    return;
  }
  const y0 = g.position.y, cy0 = c ? c.position.y : targetContactY, t0 = performance.now(), dur = 600;
  const id = (g.userData._expId = (g.userData._expId || 0) + 1);
  const step = now => {
    if (g.userData._expId !== id) return;
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    g.position.y = y0 + (targetFootY - y0) * e;
    if (c) c.position.y = cy0 + (targetContactY - cy0) * e;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// v18.1 procedural 3D-print texture: fine horizontal FDM layer-line micro-texture only (solid shell, no lattice)
let F3_PRINT = null;
function f3PrintTextures() {
  if (F3_PRINT) return F3_PRINT;
  const N = 512, mk = () => { const c = document.createElement('canvas'); c.width = c.height = N; return [c, c.getContext('2d')]; };
  const [bc, bx] = mk(), [rc, rx] = mk();
  // solid matte surface: flat base, no lattice / gyroid / Voronoi pattern
  bx.fillStyle = '#808080'; bx.fillRect(0, 0, N, N);
  rx.fillStyle = '#c8c8c8'; rx.fillRect(0, 0, N, N);
  // fine horizontal FDM layer-line micro-texture only (v follows print height)
  for (let y = 0; y < N; y += 4) {
    const g = bx.createLinearGradient(0, y, 0, y + 4);
    g.addColorStop(0, '#6a6a6a'); g.addColorStop(0.35, '#8c8c8c'); g.addColorStop(0.7, '#7a7a7a'); g.addColorStop(1, '#6a6a6a');
    bx.fillStyle = g; bx.fillRect(0, y, N, 4);
    rx.fillStyle = 'rgba(255,255,255,.10)'; rx.fillRect(0, y, N, 1);
  }
  const t = c => { const tx = new THREE.CanvasTexture(c); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.anisotropy = 4; return tx; };
  F3_PRINT = { bump: t(bc), rough: t(rc) };
  return F3_PRINT;
}
function f3EnsureUv(geo) {
  if (geo.attributes.uv || !geo.attributes.position) return;
  geo.computeBoundingBox(); const b = geo.boundingBox, P = geo.attributes.position, uv = new Float32Array(P.count * 2);
  const sx = Math.max(1, b.max.x - b.min.x), sz = Math.max(1, b.max.z - b.min.z);
  // v = vertical axis so layer lines stay horizontal on the side walls
  for (let i = 0; i < P.count; i++) { uv[i * 2] = ((P.getX(i) - b.min.x) / sx + (P.getZ(i) - b.min.z) / sz) * 2; uv[i * 2 + 1] = P.getY(i) / 0.8; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
function draw(A, vw, side, src, prep, gap, opts) {
  const { foot, ins } = prep, grp = new THREE.Group(), root = new THREE.Group(); // grp = content in geometry coords, centred inside root so the auto-rotate spins in place
  const G = gridSpec(ins); let grid = null;
  if (gap) grid = smoothClasses(fillGaps(bandGridXZ(foot, gap.G.band, G), G, 3), G, 1);
  const BF = bandField(grid, G);
  const isMob = typeof window !== 'undefined' && window.innerWidth <= 600;
  // v18: physical matte/semi-satin TPU insole body + unlit clinical heatmap decal offset +0.15 mm
  // v18.1: matte-black 3D-printed TPU body (Jacky) - solid matte charcoal #1A1D21 + fine FDM layer lines only
  const fxTex = f3PrintTextures();
  const tpuMat = new THREE.MeshPhysicalMaterial({ color: 0x1a1d21, roughness: 0.78, metalness: 0.04, clearcoat: isMob ? 0 : 0.04, clearcoatRoughness: 0.8,
    sheen: 0.18, sheenRoughness: 0.85, sheenColor: new THREE.Color(0x9aa3ad), envMapIntensity: 0.55, bumpMap: fxTex.bump, bumpScale: isMob ? 0.18 : 0.28, roughnessMap: fxTex.rough, side: THREE.DoubleSide });
  const tpuGeo = ins.clone(); f3EnsureUv(tpuGeo);
  const tpuBody = new THREE.Mesh(tpuGeo, tpuMat);
  tpuBody.name = 'f3dInsoleBody'; tpuBody.visible = S.layers.insole; grp.add(tpuBody);
  const insMesh = new THREE.Mesh(colourInsole(ins, G, grid, BF), (() => { const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, transparent: true, opacity: 0.94 }); m.toneMapped = false; return m; })());
  insMesh.position.y = 0.15;
  insMesh.name = 'f3dInsole'; insMesh.visible = S.layers.insole && S.layers.contact; grp.add(insMesh); // v18.1: heatmap follows Contact Layer toggle; default view = matte-black printed body
  { const rg = colourInsole(ins, G, grid, BF); const P0 = rg.attributes.position, N0 = rg.attributes.normal; for (let i = 0; i < P0.count; i++) { const nx = N0.getX(i), nz = N0.getZ(i), l = Math.hypot(nx, nz) || 1; if (Math.abs(N0.getY(i)) < 0.8) { P0.setX(i, P0.getX(i) + nx / l * 0.6); P0.setZ(i, P0.getZ(i) + nz / l * 0.6); } }
    const rim = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    const C0 = rg.attributes.color; for (let t = 0; t < P0.count; t += 3) { const ny = (N0.getY(t) + N0.getY(t + 1) + N0.getY(t + 2)) / 3; if (ny > 0.55 || ny < -0.3) for (let q = 0; q < 3; q++) { C0.setXYZ(t + q, 0, 0, 0); } }
    rim.name = 'f3dRimGlow'; rim.scale.set(1.03, 1, 1.03); { const halo = rim.clone(); halo.material = rim.material.clone(); halo.material.opacity = 0.42; halo.scale.set(1.075, 1, 1.075); halo.name = 'f3dRimHalo'; halo.renderOrder = 0; grp.add(halo); } rim.visible = S.layers.insole; rim.renderOrder = 1; grp.add(rim); }
  const lg = logoDecal(ins); if (lg) { lg.visible = S.layers.insole; grp.add(lg); }
  const footGrp = new THREE.Group(); footGrp.name = 'f3dFootGrp';
  const footMesh = new THREE.Mesh(foot, xrayMaterial(S.opacity)); footMesh.name = 'f3dFoot'; footMesh.renderOrder = 2; footMesh.visible = S.opacity > 0.01 && S.layers.foot; footGrp.add(footMesh);
  if (gap) { const cl = contactLayer(foot, gap.G.band); cl.visible = S.layers.contact; if (!S.explode) { cl.material.opacity = 0.88; cl.scale.set(1.012, 1, 1.012); cl.position.y = -1.2; } footGrp.add(cl); } // the glowing contact layer shows on the lifted foot in the exploded view
  let deco = null;
  try {
    deco = decorativeFoot(foot, prep.md.medialX);
    if (deco) {
      deco.visible = S.layers.foot;
      const bMesh = deco.getObjectByName('f3dBones');
      if (bMesh) bMesh.visible = S.skeleton && S.layers.foot;
      footGrp.add(deco);
    } else {
      const skel = buildProceduralSkeleton(foot, prep.md.medialX);
      skel.visible = S.skeleton && S.layers.foot;
      footGrp.add(skel);
    }
  } catch (e) {
    console.warn('deco foot', e);
    try { const skel = buildProceduralSkeleton(foot, prep.md.medialX); skel.visible = S.skeleton && S.layers.foot; footGrp.add(skel); } catch {}
  }
  grp.add(footGrp);
  const fb = new THREE.Box3(); for (const m of [insMesh, footMesh]) { m.geometry.computeBoundingBox(); fb.union(m.geometry.boundingBox); }
  const fbAll = fb.clone(); if (deco) { footGrp.updateMatrixWorld(true); fbAll.union(new THREE.Box3().setFromObject(deco)); }
  platform(grp, fb); const sp = sectionPlane(fb); grp.add(sp);
  { const sz = fb.getSize(new THREE.Vector3()), R = Math.max(sz.x, sz.z) * 1.9, gf = new THREE.GridHelper(R * 2, 28, 0x3f6f9c, 0x2a4d73); gf.position.set(0, fb.min.y - 1.2, 0); gf.material.transparent = true; gf.material.opacity = 0.22; gf.material.depthWrite = false; gf.name = 'f3dFloor'; grp.add(gf); }
  studio(vw);
  const ctr = fb.getCenter(new THREE.Vector3()); grp.position.copy(ctr).multiplyScalar(-1); root.add(grp); vw._f3c = ctr;
  const keep = !!vw.obj && vw._f3side === side && vw._f3kind === src.kind; vw.set(root, keep);
  if (vw.shadow) vw.shadow.visible = false;
  vw.home.set(0, 0, 0); vw.radius = fb.getBoundingSphere(new THREE.Sphere()).radius * 1.02; vw._f3side = side; vw._f3kind = src.kind; vw.medialX = prep.md.medialX; vw._f3box = fb;
  applyExplode(footGrp);
  vw._f3frame = () => { if (vw.obj && !vw.el.classList.contains('interacted')) angleView(vw, vw._f3view || 'iso', vw.medialX ?? -1, false); };
  if (!keep) { vw.autoSpin = false; vw._f3view = 'iso'; angleView(vw, 'iso', prep.md.medialX, true); } else vw._f3frame();
  // callouts at heel / arch / ball / toes from the real gap
  vw._fitLabels = () => {
    if (vw._labelObject && vw.obj && vw._labelObject !== vw.obj) return;
    const stored = opts.order?.engineJob?.jobs?.[side];
    const local = gap?.m || null;
    const liveJob=stored?.job_id ? Object.values(window.__fixiV21Print?.feet || {}).find(x=>x?.job_id===stored.job_id) : null;
    const m = liveJob ? overlayFit(local,engineFitFields(liveJob) || stored?.fit?.engine || null) : stored ? overlayFit(local,stored.fit?.engine || null) : currentDisplayFit(side,local);
    const labels = m ? m.callouts.filter(c=>c.pos).map(c => ({ key:c.key, text: c.name.replace('Ball of foot', 'Ball') + ' ' + gapText(c.mm), pos: new THREE.Vector3(c.pos[0], c.pos[1] - 1, c.pos[2]).sub(ctr), band: c.band })) : [];
    vw._zoneLabels=labels;
    const sig=JSON.stringify(labels.map(l=>[l.key,l.text]));
    if (vw._fitLabelSig===sig && vw._fitLabelOwner===labelsOwner) return;
    vw._fitLabelSig=sig; vw._fitLabelOwner=labelsOwner;
    vw.setLabels(labels.map(({ text, pos, key }) => ({ text, pos, key })));
    vw.labels.forEach((L, i) => { L.el.classList.add('f3d-call', 'b' + labels[i].band); L.el.dataset.raw = labels[i].text; L.el.dataset.zone=labels[i].key; L.dx = 0; L.dy = 0; });
    spreadLabels(vw);
  };
  const labelsOwner={};
  vw._labelObject=null;
  vw._fitLabels();
  return { grid: !!grid };
}
// camera presets; animate = ease in from further away, then a gentle auto-rotate (unless reduced motion)
// v16.1: keep the mm callouts from overlapping (Lateral / Medial Arch sit close together). Each label is moved up/down in
// screen space, and a thin leader line joins it back to its point when it moved.
function spreadLabels(vw) {
  if (vw._f3spread) return; vw._f3spread = true;
  let svg = vw.el.querySelector('.f3d-leaders'); if (!svg) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'f3d-leaders'); vw.el.appendChild(svg); }
  const tick = () => {
    requestAnimationFrame(tick);
    if (!vw.el.isConnected || vw.el.offsetParent === null) return;
    const compactDot = vw.el.closest('#dHero') && (window.__fixiApp?.state?.staff || matchMedia('(max-width: 899px)').matches);
    if (compactDot) {
      let dot=vw.el.querySelector('.fit-zone-dot');
      if(!dot){dot=document.createElement('span');dot.className='fit-zone-dot';dot.setAttribute('aria-hidden','true');dot.hidden=true;vw.el.appendChild(dot);}
      const selected=window.FixiWizard?.state?.selectedZone;
      const z=selected&&vw.obj?(vw._zoneLabels||[]).find(l=>l.key===selected):null;
      if(!z){dot.hidden=true;if(svg.innerHTML)svg.innerHTML='';return;}
      vw.obj.updateMatrixWorld(true);
      const anchor=vw.labels.find(l=>l.el.dataset.zone===selected);
      const p=(anchor?.pos||z.pos).clone().applyMatrix4(vw.obj.matrixWorld).project(vw.camera);
      const canvas=vw.renderer.domElement;
      const cr=canvas.getBoundingClientRect(),vr=vw.el.getBoundingClientRect();
      const x=cr.left-vr.left-vw.el.clientLeft+(p.x*.5+.5)*cr.width;
      const y=cr.top-vr.top-vw.el.clientTop+(-p.y*.5+.5)*cr.height;
      dot.hidden=!(p.z<1&&x>=0&&y>=0&&x<=vw.el.clientWidth&&y<=vw.el.clientHeight);
      dot.dataset.zone=selected;
      dot.style.left=x+'px';dot.style.top=y+'px';
      if(svg.innerHTML)svg.innerHTML='';
      return;
    }
    const oldDot=vw.el.querySelector('.fit-zone-dot');if(oldDot)oldDot.hidden=true;
    if(!vw.labels.length)return;
    const W = vw.el.clientWidth, Hh = vw.el.clientHeight, L = vw.labels.filter(l => l.el.classList.contains('f3d-call') && l.el.style.opacity !== '0');
    if (!L.length) return;
    const vr = vw.el.getBoundingClientRect();
    // anchor = where the viewer loop puts the label (style.transform); the spread offset lives in the CSS translate property so the
    // viewer loop rewriting transform every frame can never undo it (v16.3 fix for exploded-view overlaps).
    const box = L.map(l => { const w = l.el.offsetWidth, h = l.el.offsetHeight; const m = /translate\(\s*([-\d.]+)px,\s*([-\d.]+)px\s*\)\s*$/.exec(l.el.style.transform); const x = m ? +m[1] : 0, y = m ? +m[2] : 0;
      const r = l.el.getBoundingClientRect(); const t = (l.el.style.translate || '').split(/\s+/).map(parseFloat); const tx = t[0] || 0, ty = t[1] || 0;
      return { l, w, h, ax: x, ay: y - 34 + h / 2, vx: r.left - vr.left + r.width / 2 - tx, vy: r.top - vr.top + r.height / 2 - ty }; });
    const bar = vw.el.querySelector('.f3d-bar'), barH = bar && bar.offsetParent !== null ? bar.offsetHeight + 14 : 8;
    const top = 8, bot = Hh - barH;
    const narrow = W < 420;
    const gapY = 6;
    const place = (list, side) => {
      list.sort((a, b) => a.vy - b.vy || a.vx - b.vx);
      for (const b of list) { b.cx = side < 0 ? 8 + b.w / 2 : W - 8 - b.w / 2; b.cy = Math.max(top + b.h / 2, Math.min(bot - b.h / 2, b.vy)); }
      for (let i = 1; i < list.length; i++) { const p = list[i - 1], c = list[i]; const need = (p.h + c.h) / 2 + gapY; if (c.cy < p.cy + need) c.cy = p.cy + need; }
      const last = list[list.length - 1]; if (last && last.cy + last.h / 2 > bot) { last.cy = bot - last.h / 2; for (let i = list.length - 2; i >= 0; i--) { const n = list[i + 1], c = list[i]; const need = (n.h + c.h) / 2 + gapY; if (c.cy > n.cy - need) c.cy = n.cy - need; } }
    };
    // projected screen box of the insole (+ foot in the normal view), so label columns never sit on the insole
    const pbox = (() => { try { const names = S.explode ? ['f3dInsole', 'f3dFootGrp'] : ['f3dInsole', 'f3dFoot']; const bb = new THREE.Box3(); vw.obj.updateMatrixWorld(true);
      for (const n of names) { const o = vw.obj.getObjectByName(n); if (o && o.visible !== false) bb.union(new THREE.Box3().setFromObject(o)); } if (bb.isEmpty()) return null;
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const v = new THREE.Vector3();
      for (let i = 0; i < 8; i++) { v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).project(vw.camera); const sx = (v.x * .5 + .5) * W, sy = (-v.y * .5 + .5) * Hh; x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy); }
      return { x0, x1, y0, y1 }; } catch (e) { return null; } })();
    if (S.explode) {
      // exploded view: side columns (v16.3 item 3), pushed outward past the insole if the column would cover it
      let Lx = null, Rx = null;
      if (narrow && box.length > 2) { /* v16.3: phone exploded view - split labels into left/right columns instead of bunching on one side */ const left = box.filter(b => b.vx < W * 0.42), right = box.filter(b => !left.includes(b)); if (!left.length && right.length > 3) { right.sort((a, b) => a.vx - b.vx); left.push(...right.splice(0, Math.floor(right.length / 2))); } if (right.length > left.length + 1) { right.sort((a, b) => a.vx - b.vx); left.push(...right.splice(0, Math.floor((right.length - left.length) / 2))); } place(left, -1); place(right, 1); if (pbox) { for (const b of left) if (b.cx + b.w / 2 > pbox.x0 - 4 && pbox.x0 - 4 - b.w >= 2) b.cx = pbox.x0 - 4 - b.w / 2; for (const b of right) if (b.cx - b.w / 2 < pbox.x1 + 4 && pbox.x1 + 4 + b.w <= W - 2) b.cx = pbox.x1 + 4 + b.w / 2; } }
      else if (narrow) { const side = box.filter(b => b.vx < W / 2).length >= box.length / 2 ? 1 : -1; place(box, side); if (pbox) for (const b of box) { if (side < 0 && b.cx + b.w / 2 > pbox.x0 - 6 && pbox.x0 - 6 - b.w >= 4) b.cx = pbox.x0 - 6 - b.w / 2; if (side > 0 && b.cx - b.w / 2 < pbox.x1 + 6 && pbox.x1 + 6 + b.w <= W - 4) b.cx = pbox.x1 + 6 + b.w / 2; } }
      else {
        const left = box.filter(b => b.vx < W * 0.42), right = box.filter(b => !left.includes(b));
        if (!left.length && right.length > 3) { right.sort((a, b) => a.vx - b.vx); left.push(...right.splice(0, Math.floor(right.length / 2))); }
        place(left, -1); place(right, 1);
        if (pbox) { for (const b of left) if (b.cx + b.w / 2 > pbox.x0 - 6 && pbox.x0 - 6 - b.w >= 4) b.cx = pbox.x0 - 6 - b.w / 2;
          for (const b of right) if (b.cx - b.w / 2 < pbox.x1 + 6 && pbox.x1 + 6 + b.w <= W - 4) b.cx = pbox.x1 + 6 + b.w / 2; }
      }
    } else {
      // normal view: labels stay near their anchor points (ref5), pushed a little away from the centre of the anchors, with collision avoidance
      const mx = box.reduce((s, b) => s + b.vx, 0) / box.length, my = box.reduce((s, b) => s + b.vy, 0) / box.length;
      for (const b of box) {
        const dxa = b.vx - mx, dya = b.vy - my, len = Math.hypot(dxa, dya) || 1;
        const ux = Math.abs(dxa) < 6 ? 0 : dxa / len, uy = dya / len;
        b.cx = b.vx + ux * (b.w / 2 + 18); b.cy = b.vy + (uy >= 0 ? 1 : -1) * (b.h / 2 + 16) * (Math.abs(uy) < 0.25 ? 0.6 : 1) + uy * 10;
      }
      const hit = (a, b, pad = 5) => Math.abs(a.cx - b.cx) < (a.w + b.w) / 2 + pad && Math.abs(a.cy - b.cy) < (a.h + b.h) / 2 + pad;
      for (let it = 0; it < 60; it++) {
        let moved = false;
        for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) {
          const a = box[i], b = box[j]; if (!hit(a, b)) continue; moved = true;
          const oy = (a.h + b.h) / 2 + 7 - Math.abs(a.cy - b.cy), ox = (a.w + b.w) / 2 + 7 - Math.abs(a.cx - b.cx);
          if (oy <= ox) { const s = a.cy <= b.cy ? -1 : 1; a.cy += s * oy / 2; b.cy -= s * oy / 2; }
          else { const s = a.cx <= b.cx ? -1 : 1; a.cx += s * ox / 2; b.cx -= s * ox / 2; }
        }
        for (const b of box) { b.cx = Math.max(6 + b.w / 2, Math.min(W - 6 - b.w / 2, b.cx)); b.cy = Math.max(top + b.h / 2, Math.min(bot - b.h / 2, b.cy)); }
        if (!moved) break;
      }
    }
    let lines = '';
    for (const b of box) {
      const dx = b.cx - b.vx, dy = b.cy - b.vy;
      const tv = dx.toFixed(1) + 'px ' + dy.toFixed(1) + 'px'; if (b.l.el.style.translate !== tv) b.l.el.style.translate = tv;
      b.l.el.classList.add('moved');
      const ddx = b.vx - b.cx, ddy = b.vy - b.cy, k = Math.min(Math.abs(ddx) > 0.1 ? (b.w / 2 + 3) / Math.abs(ddx) : 9, Math.abs(ddy) > 0.1 ? (b.h / 2 + 3) / Math.abs(ddy) : 9);
      const sx = b.cx + ddx * Math.min(1, k), sy = b.cy + ddy * Math.min(1, k);
      if (Math.hypot(ddx, ddy) > 6) lines += '<line x1="' + sx.toFixed(1) + '" y1="' + sy.toFixed(1) + '" x2="' + b.vx.toFixed(1) + '" y2="' + b.vy.toFixed(1) + '"/><circle cx="' + b.vx.toFixed(1) + '" cy="' + b.vy.toFixed(1) + '" r="2.5"/>';
    }
    if (svg.innerHTML !== lines) svg.innerHTML = lines;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + Hh);
  };
  requestAnimationFrame(tick);
}
// v16.1 framing (standard): world-space Box3 of the insole mesh after all transforms, distance from its bounding sphere, target = box centre.
function frameInsole(vw, dir, zoom) {
  const ins = vw.obj.getObjectByName('f3dInsole'); if (!ins) return null;
  vw.obj.rotation.y = 0; vw.obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(ins); const deco = vw.obj.getObjectByName('f3dDecoShell'), dg = vw.obj.getObjectByName('f3dDeco');
  // frame the insole + the foot up to the ankle (the decorative lower leg may run out of the top of the view, as in the mockup)
  if (deco && deco.visible && dg) { const db = new THREE.Box3().setFromObject(deco); if (!S.explode) db.max.y = Math.min(db.max.y, box.min.y + (dg.userData.len || 250) * 0.24); box.union(db); }
  const fg = vw.obj.getObjectByName('f3dFootGrp'); if (S.explode && fg) box.max.y += fg.position.y;
  const sph = box.getBoundingSphere(new THREE.Sphere()), c = box.getCenter(new THREE.Vector3());
  const aspect = vw.camera.aspect || 1;
  const dist = sph.radius / Math.sin(THREE.MathUtils.degToRad(vw.camera.fov / 2)) * 0.8 * Math.max(1, 1 / aspect) * (zoom || 1);
  vw.controls.target.copy(c);
  vw.camera.up.set(0, 1, 0);
  // v16.1: fit by projection so the foot + insole fill ~72% of the view width (and stay clear of the toolbar)
  let d = dist; const corners = []; for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
  const fx = (S.explode ? Math.max(0.4, Math.min(0.66, 1 - 2 * 160 / Math.max(1, vw.el.clientWidth))) : 0.84) * (zoom ? 1 / zoom : 1), fy = (S.explode ? 0.76 : 0.9) * (zoom ? 1 / zoom : 1);
  for (let it = 0; it < 3; it++) { vw.camera.position.copy(c).addScaledVector(dir, d); vw.camera.lookAt(c); vw.camera.updateMatrixWorld(); vw.camera.updateProjectionMatrix?.();
    let ex = 0, ey = 0, cy = 0, y0 = Infinity, y1 = -Infinity; const v = new THREE.Vector3();
    for (const p of corners) { v.copy(p).project(vw.camera); ex = Math.max(ex, Math.abs(v.x)); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    ey = (y1 - y0) / 2;  d *= Math.max(ex / fx, ey / fy); }
  vw.camera.position.copy(c).addScaledVector(dir, d); vw.camera.lookAt(c); vw.camera.updateMatrixWorld();
  { // keep the insole above the toolbar: lowest projected corner at NDC y = -0.5
    let y0 = Infinity; const v = new THREE.Vector3(); for (const p of corners) { v.copy(p).project(vw.camera); y0 = Math.min(y0, v.y); }
    const k = d * Math.tan(THREE.MathUtils.degToRad(vw.camera.fov / 2)); c.y -= ((S.explode ? -0.3 : -0.56) - y0) * k; vw.camera.position.copy(c).addScaledVector(dir, d); vw.camera.lookAt(c); }
  vw.controls.target.copy(c); vw.controls.update?.();
  return { c, dist: d };
}
function angleView(vw, name, medialX = -1, intro = false) {
  if (!vw.obj) return; vw.autoSpin = false; vw.tween = null; vw.obj.rotation.y = 0; if (name) vw._f3view = name;
  const out = -medialX, D = { iso: [out * 1, 0.34, -0.22], explode: [out * 0.9, 0.34, 0.7], side: [out * 1, 0.38, 0.05], front: [out * 0.25, 0.45, -1], rear: [out * 0.2, 0.42, 1], top: [0.001, 1, 0.12], sole: [0.001, -1, 0.12] }[name] || [out * 0.75, 0.62, 0.85];
  const dir = new THREE.Vector3(...D).normalize();
  const fr = frameInsole(vw, dir, S.zoom);
  const aim = fr ? fr.c : vw.home.clone();
  const fit = fr ? fr.dist : vw.radius / Math.sin(THREE.MathUtils.degToRad(vw.camera.fov / 2)) * Math.max(1, 1 / Math.max(.5, vw.camera.aspect)) * S.zoom;
  const p1 = aim.clone().addScaledVector(dir, fit);
  if (!RM) {
    const p0 = intro ? aim.clone().addScaledVector(dir.clone().add(new THREE.Vector3(0, 0.35, 0)).normalize(), fit * 1.55) : vw.camera.position.clone();
    if (intro) { vw.camera.position.copy(p0); vw.camera.lookAt(aim); }
    vw.tween = { t0: performance.now(), p0, p1, u0: vw.camera.up.clone(), u1: new THREE.Vector3(0, 1, 0), r0: 0 };
  } else {
    vw.camera.position.copy(p1); vw.camera.up.set(0, 1, 0); vw.camera.lookAt(aim);
  }
}
function setOpacity(vw) { const d = vw?.obj?.getObjectByName('f3dDeco'); if (d) d.traverse(o => { if (o.material?.uniforms?.op) o.material.uniforms.op.value = Math.max(0.15, S.opacity); }); const f = vw?.obj?.getObjectByName('f3dFoot'); if (f) { f.material.uniforms.op.value = S.opacity; f.visible = S.opacity > 0.01; } }
// cross-section canvas: foot points over the insole top profile, gap colour
function drawSection(cv, sec) {
  const ctx = cv.getContext('2d'), w = cv.width, h = cv.height; ctx.clearRect(0, 0, w, h);
  if (!sec.prof.length) return;
  const xs = sec.prof.map(p => p[0]), ys = sec.prof.map(p => p[1]).concat(sec.pts.map(p => p[1]));
  const x0 = Math.min(...xs) - 4, x1 = Math.max(...xs) + 4, y0 = Math.min(...ys) - 3, y1 = Math.min(Math.max(...ys), y0 + 45) + 3;
  const k = Math.min(w / (x1 - x0), h / (y1 - y0)), X = x => (x - x0) * k + (w - (x1 - x0) * k) / 2, Y = y => h - (y - y0) * k - 4;
  ctx.fillStyle = 'rgba(10,14,20,.95)'; ctx.strokeStyle = 'rgba(120,170,220,.55)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(X(sec.prof[0][0]), h); for (const [x, y] of sec.prof) ctx.lineTo(X(x), Y(y)); ctx.lineTo(X(sec.prof[sec.prof.length - 1][0]), h); ctx.closePath(); ctx.fill(); ctx.stroke();
  for (const [x, y, b] of sec.pts) { if (y > y1) continue; ctx.fillStyle = b >= 0 ? bandHex(b) : 'rgba(127,231,255,.55)'; ctx.globalAlpha = b >= 0 ? 0.95 : 0.5; ctx.fillRect(X(x) - 1.2, Y(y) - 1.2, 2.4, 2.4); }
  ctx.globalAlpha = 1;
}
export function legendHtml(missing = true) { return BANDS.map(b => '<span class="lg-row"><i style="background:' + b.color + '"></i><b>' + b.label + '</b><small>' + b.range + '</small></span>').join('') + (missing ? '<span class="lg-row lg-miss"><i style="background:' + MISSING + '"></i><b>Missing Scan Data</b><small>(No Data)</small></span>' : ''); }
// generic panel (used by Orders → Validation); the wizard builds its own studio layout with the same data- hooks
export function panelHtml(sides, id = 'f3d') {
  return '<div class="card f3d fx-dark" id="' + id + '"><div class="f3d-head"><b>3D fit view</b><span class="f3d-src" data-src>Loading…</span></div>' +
    (sides.length > 1 ? '<div class="seg small f3d-sides" data-sides>' + ['L', 'R'].filter(s => sides.includes(s)).map(s => '<button class="seg-btn" data-f3s="' + s + '">' + sideName(s) + ' foot</button>').join('') + '</div>' : '') +
    viewerHtml() + '<div class="f3d-legend" data-legend>' + legendHtml() + '</div><div class="f3d-meta" data-meta></div></div>';
}
export function viewerHtml() {
  return '<div class="viewer f3d-view" data-view data-ff-stage>' +
    '<div class="f3d-badge">360°</div>' +
    '<div class="xr-skel-cap" data-skel-cap ' + (S.skeleton ? '' : 'hidden') + '>Anatomical skeleton · Visual overlay</div>' +
    '<div class="xr-exp-tags" data-exp-tags ' + (S.explode ? '' : 'hidden') + '><span class="xr-exp-tag">Foot Scan<small>Transparent</small></span><span class="xr-exp-tag">Contact Interface<small>Fit Map</small></span><span class="xr-exp-tag">Custom Insole<small>Orthotic TPU</small></span></div>' +
    '<div class="f3d-busy" data-busy><div class="fx-eng-loader"><div class="t-matrix" data-variant="scan"><i style="--d:0ms"></i><i style="--d:120ms"></i><i style="--d:240ms"></i><i style="--d:360ms"></i><i style="--d:0ms"></i><i style="--d:120ms"></i><i style="--d:240ms"></i><i style="--d:360ms"></i><i style="--d:0ms"></i><i style="--d:120ms"></i><i style="--d:240ms"></i><i style="--d:360ms"></i><i style="--d:0ms"></i><i style="--d:120ms"></i><i style="--d:240ms"></i><i style="--d:360ms"></i></div><span data-think>Aligning foot scan…</span><div class="fx-eng-bar"><i data-prog></i></div></div></div>' +
    '<div class="f3d-bar">' +
      '<button type="button" data-f3act="spin" class="' + (S.spin ? 'on' : '') + '" aria-label="Rotate" aria-pressed="' + (S.spin ? 'true' : 'false') + '"><i>⟳</i><small>Rotate</small></button>' +
      '<button type="button" data-f3act="pan" aria-label="Pan" aria-pressed="false"><i>✥</i><small>Pan</small></button>' +
      '<button type="button" data-f3act="in" aria-label="Zoom in"><i>⊕</i><small>Zoom</small></button>' +
      '<button type="button" data-f3act="out" aria-label="Zoom out"><i>⊖</i><small>Out</small></button>' +
      '<button type="button" data-f3act="layers" aria-label="Layers" aria-expanded="false"><i>◫</i><small>Layers</small></button>' +
      '<button type="button" data-f3act="explode" class="' + (S.explode ? 'on' : '') + '" aria-label="Explode Layers" aria-pressed="' + (S.explode ? 'true' : 'false') + '"><i>⇕</i><small>Explode</small></button>' +
      '<button type="button" data-f3act="skeleton" class="' + (S.skeleton ? 'on' : '') + '" aria-label="Skeleton visual overlay" aria-pressed="' + (S.skeleton ? 'true' : 'false') + '"><i>🦴</i><small>Skeleton</small></button>' +
      '<button type="button" data-f3act="reset" aria-label="Reset view"><i>⌖</i><small>Reset</small></button>' +
      '<label class="f3d-op" data-ff-range><span>Opacity</span><input type="range" min="0" max="100" step="5" data-opacity value="' + Math.round(S.opacity * 100) + '"><b data-opv>' + Math.round(S.opacity * 100) + '%</b></label>' +
    '</div>' +
    '<div class="xr-layers-pop" data-layers-pop hidden>' +
      '<label><input type="checkbox" data-layer="foot" ' + (S.layers.foot ? 'checked' : '') + '> Foot Scan (Transparent)</label>' +
      '<label><input type="checkbox" data-layer="contact" ' + (S.layers.contact ? 'checked' : '') + '> Contact Interface (Fit Map)</label>' +
      '<label><input type="checkbox" data-layer="insole" ' + (S.layers.insole ? 'checked' : '') + '> Custom Insole (Orthotic)</label>' +
    '</div>' +
  '</div>';
}
// mount/refresh. opts: { A, sides, customer, order, rx, onEngine(side, r), onFit(side, {m, grid, kind}) }
if (typeof window !== 'undefined') window.addEventListener('fixi-analysis', () => {
  for (const vw of S.viewers.values()) { try { vw._fitLabels?.(); } catch (e) { console.warn('fit labels',e); } }
});
export function mountFit3D(host, opts) {
  if (!host) return; const A = opts.A, sides = opts.sides.filter(s => A.state.feet[s]); if (!sides.length) return;
  if (opts.side && sides.includes(opts.side) && !opts._sideUsed) { S.side = opts.side; opts._sideUsed = true; }
  if (!S.side || !sides.includes(S.side)) S.side = sides[0];
  const side = S.side, viewEl = host.querySelector('[data-view]'), q = s => host.querySelector(s), qa = s => host.querySelectorAll(s);
  qa('[data-f3s]').forEach(b => { b.classList.toggle('active', b.dataset.f3s === side); b.onclick = () => { if (S.side === b.dataset.f3s) return; S.side = b.dataset.f3s; opts.onSide?.(S.side); mountFit3D(host, opts); }; });
  let vw = S.viewers.get(viewEl);
  if (!vw) { vw = new A.Viewer(viewEl, { free: true }); S.viewers.set(viewEl, vw); if (vw.shadow) vw.shadow.visible = false; vw.renderer.setClearColor(0x000000, 0); }
  vw.resize();
  if (!vw._f3ro && typeof ResizeObserver !== 'undefined') { let t = 0, lw = viewEl.clientWidth, lh = viewEl.clientHeight; vw._f3ro = new ResizeObserver(() => { if (Math.abs(viewEl.clientWidth - lw) < 2 && Math.abs(viewEl.clientHeight - lh) < 2) return; lw = viewEl.clientWidth; lh = viewEl.clientHeight; clearTimeout(t); t = setTimeout(() => vw._f3frame?.(), 120); }); vw._f3ro.observe(viewEl); }
  qa('[data-opacity]').forEach(op => op.oninput = () => { S.opacity = +op.value / 100; qa('[data-opacity]').forEach(x => { if (x !== op) x.value = op.value; }); qa('[data-opv]').forEach(ov => ov.textContent = op.value + '%'); setOpacity(vw); });
  qa('[data-f3act]').forEach(b => b.onclick = () => { const a = b.dataset.f3act; if (a === 'spin') { S.spin = !vw.autoSpin; vw.autoSpin = S.spin; b.classList.toggle('on', S.spin); }
    else if (a === 'reset') { S.zoom = 1; angleView(vw, 'iso', vw.medialX ?? -1, false); }
    else if (a === 'pan') { const on = !b.classList.contains('on'); b.classList.toggle('on', on); vw.controls.noPan = !on; if (vw.controls.mouseButtons) vw.controls.mouseButtons.LEFT = on ? 2 : 0; vw.autoSpin = false; }
    else if (a === 'explode') { setExplode(!S.explode); b.classList.toggle('on', S.explode); b.setAttribute('aria-pressed', S.explode ? 'true' : 'false'); opts.onExplode?.(S.explode); }
    else if (a === 'skeleton') { setSkeleton(!S.skeleton); b.classList.toggle('on', S.skeleton); b.setAttribute('aria-pressed', S.skeleton ? 'true' : 'false'); }
    else if (a === 'layers') { const pop = q('[data-layers-pop]'); if (pop) { const open = pop.hidden; pop.hidden = !open; b.classList.toggle('on', open); b.setAttribute('aria-expanded', open ? 'true' : 'false'); } }
    else { const f = a === 'in' ? 0.82 : 1.22; S.zoom = Math.min(2.2, Math.max(0.45, S.zoom * f)); const d = vw.camera.position.clone().sub(vw.controls.target); vw.camera.position.copy(vw.controls.target).addScaledVector(d, f); } });
  qa('[data-f3v]').forEach(b => { b.onclick = () => angleView(vw, b.dataset.f3v, vw.medialX ?? -1, false); });
  const ex = q('[data-explode]'); if (ex) { ex.checked = !!S.explode; ex.onchange = () => { S.explode = ex.checked; const g = vw.obj?.getObjectByName('f3dFootGrp'); if (g) applyExplode(g); }; }
  const srcEl = q('[data-src]'), busy = q('[data-busy]'); if (srcEl) srcEl.textContent = 'Preparing custom fit…'; busy?.classList.add('on'); viewEl.classList.remove('f3d-in');
  // v18: staged ~16s engine loading UX (28-thinking-states + eased progress bar + shader pre-warm)
  const thinkEl = busy?.querySelector('[data-think]'), progEl = busy?.querySelector('[data-prog]');
  const stages = ['Aligning 3D foot scan…', 'Measuring arch & heel profile…', 'Shaping Fixifoot template…', 'Checking surface contact…', 'Finalising 3D preview…'];
  let stIdx = 0, stTimer = null;
  if (thinkEl || progEl) {
    if (progEl) progEl.style.transform = 'scaleX(0.14)';
    stTimer = setInterval(() => {
      stIdx = Math.min(stages.length - 1, stIdx + 1);
      if (thinkEl) thinkEl.textContent = stages[stIdx];
      if (progEl) progEl.style.transform = `scaleX(${Math.min(0.9, 0.18 + stIdx * 0.18)})`;
    }, 3200);
  }
  try { vw.renderer.compile(vw.scene, vw.camera); } catch {}
  const my = ++S.token;
  const displayedFitKey = window.__fixiApp?.fitGateKey?.(side);
  engineFor(A, side, opts.customer, opts.order, opts).then(async src => {
    if (my !== S.token || !viewEl.isConnected) return;
    if (src.kind === 'app') src.preview = true;
    let prep; try { prep = prepare(A, side, src, opts); } catch (e) { console.warn('fit3d', e); if (srcEl) srcEl.textContent = 'Could not draw the 3D view'; busy?.classList.remove('on'); return; }
    await decoP; let gap = null; try { gap = await gapOf(src, prep); } catch (e) { console.warn('gap', e); }
    if (my !== S.token || !viewEl.isConnected) return;
    try { draw(A, vw, side, src, prep, gap, opts); } catch (e) { console.warn('fit3d draw', e); if (srcEl) srcEl.textContent = 'Could not draw the 3D view'; return; }
    if (stTimer) clearInterval(stTimer); if (progEl) progEl.style.transform = 'scaleX(1)';
    busy?.classList.remove('on'); requestAnimationFrame(() => viewEl.classList.add('f3d-in'));
    if (srcEl) { srcEl.textContent = sourceLabel(src.kind); srcEl.dataset.kind = src.kind; }
    const lg = q('[data-legend]'); if (lg && !lg.dataset.keep) lg.innerHTML = legendHtml();
    const me = q('[data-meta]'); if (me) { const m = src.res ? engineMeta(src.res) : null; me.textContent = m ? metaLine(m) : ''; }
    // cross-section slider + live Three.js clippingPlane
    const sl = q('[data-section]'), cv = q('[data-sec-canvas]'), mmEl = q('[data-sec-mm]');
    if (sl && cv && gap) {
      vw.renderer.localClippingEnabled = true;
      const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 9999);
      const applyClip = active => {
        if (!vw.obj) return;
        vw.obj.traverse(o => {
          if (!o.isMesh || !o.material || o.name === 'f3dSection' || o.name === 'f3dRing') return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) { m.clippingPlanes = active ? [clipPlane] : []; m.needsUpdate = false; }
        });
      };
      let clipTimer = null;
      const upd = (show = true) => {
        const f = +sl.value / 100, sec = section(gap.foot, gap.G, f); drawSection(cv, sec);
        if (mmEl) { mmEl.textContent = sec.mm == null ? '–' : sec.mm.toFixed(1) + ' mm'; mmEl.className = 'b' + sec.band; }
        const pl = vw.obj?.getObjectByName('f3dSection');
        if (pl) { pl.position.set(vw._f3c.x, vw._f3c.y, sec.z); pl.visible = show; }
        if (show && vw._f3c) {
          clipPlane.constant = (sec.z - vw._f3c.z);
          applyClip(true);
        } else {
          applyClip(false);
        }
      };
      sl.oninput = () => { clearTimeout(clipTimer); upd(true); };
      sl.onchange = () => { clearTimeout(clipTimer); clipTimer = setTimeout(() => upd(false), 1800); };
      upd(false);
    }
    try { if (opts.gateFit) window.__fixiApp?.recordDisplayedFit?.(side, displayedFitKey, gap, src.kind); } catch (e) { console.warn('fit gate', e); }
    try { opts.onFit?.(side, gap ? { m: gap.m, grid: gap.grid, kind: src.kind, sections: sectionsOf(gap) } : { kind: src.kind, m: null }); } catch (e) { console.warn(e); }
  });
}
if (typeof window !== 'undefined') window.__fx3d = S; // debug/test hook
export function setExplode(on) {
  S.explode = !!on;
  for (const vw of S.viewers.values()) {
    const g = vw.obj?.getObjectByName('f3dFootGrp'); if (g) applyExplode(g);
    const c = vw.obj?.getObjectByName('f3dContact'); if (c) c.visible = S.layers.contact;
  }
  document.querySelectorAll('[data-f3act=explode]').forEach(b => { b.classList.toggle('on', S.explode); b.setAttribute('aria-pressed', S.explode ? 'true' : 'false'); });
  document.querySelectorAll('[data-exp-tags]').forEach(el => { el.hidden = !S.explode; });
  for (const vw of S.viewers.values()) { if (vw.obj && vw.el.offsetParent !== null) vw._f3frame?.(); }
}
export const isExploded = () => S.explode;
export function setSkeleton(on) {
  S.skeleton = !!on;
  for (const vw of S.viewers.values()) {
    const b = vw.obj?.getObjectByName('f3dBones');
    if (b) b.visible = S.skeleton && S.layers.foot;
  }
  document.querySelectorAll('[data-f3act=skeleton]').forEach(el => { el.classList.toggle('on', S.skeleton); el.setAttribute('aria-pressed', S.skeleton ? 'true' : 'false'); });
  document.querySelectorAll('[data-skel-cap]').forEach(el => { el.hidden = !S.skeleton; });
}
export const isSkeletonOn = () => S.skeleton;
export function setLayer(name, on) { S.layers[name] = !!on; for (const vw of S.viewers.values()) { const o = vw.obj; if (!o) continue; if (name === 'foot') { const f = o.getObjectByName('f3dFoot'); if (f) f.visible = on && S.opacity > 0.01; const d = o.getObjectByName('f3dDeco'); if (d) d.visible = on; } if (name === 'contact') { const c = o.getObjectByName('f3dContact'); if (c) c.visible = on; } if (name === 'contact') { const h = o.getObjectByName('f3dInsole'); if (h) h.visible = on && S.layers.insole; } if (name === 'insole') { for (const n of ['f3dInsole', 'f3dLogo', 'f3dInsoleBody']) { const m = o.getObjectByName(n); if (m) m.visible = n === 'f3dInsole' ? on && S.layers.contact : on; } } } }
export const layersOf = () => ({ ...S.layers });
// still pictures for the customer report: side / rear / front / sole + a 3/4 view with the callout positions
export function snapViews(names = ['iso', 'side', 'rear', 'front', 'top']) {
  const vw = [...S.viewers.entries()].find(([el, v]) => el.isConnected && v.obj)?.[1]; if (!vw) return null;
  const keep = { p: (vw.tween?.p1 || vw.camera.position).clone(), t: vw.controls.target.clone(), spin: vw.autoSpin, ry: vw.obj.rotation.y, up: vw.camera.up.clone() }, out = {}, v = new THREE.Vector3();
  try { for (const n of names) { angleView(vw, n, vw.medialX ?? -1, false); vw.camera.updateMatrixWorld(); vw.obj.updateMatrixWorld(true); vw.renderer.render(vw.scene, vw.camera); out[n] = vw.renderer.domElement.toDataURL('image/jpeg', 0.86);
      if (n === 'iso') out.labels = vw.labels.map(L => { v.copy(L.pos).applyMatrix4(vw.obj.matrixWorld).project(vw.camera); return { key:L.el.dataset.zone, text: L.el.dataset.raw || L.el.textContent, x: (v.x * 0.5 + 0.5) * 100, y: (-v.y * 0.5 + 0.5) * 100, band: +((L.el.className.match(/\bb(\d)\b/) || [])[1] ?? 0) }; }); } }
  finally { vw.obj.rotation.y = keep.ry; vw.camera.up.copy(keep.up); vw.camera.position.copy(keep.p); vw.controls.target.copy(keep.t); vw.camera.lookAt(keep.t); vw.autoSpin = keep.spin; }
  return out;
}
// v16.1 exploded-view thumbnail for the Exploded View card: a real 3D render of the three separated layers
export function snapExploded() {
  const vw = [...S.viewers.entries()].find(([el, v]) => el.isConnected && v.obj)?.[1]; if (!vw) return null;
  const g = vw.obj.getObjectByName('f3dFootGrp'); if (!g) return null;
  const keep = { p: (vw.tween?.p1 || vw.camera.position).clone(), t: vw.controls.target.clone(), spin: vw.autoSpin, ex: S.explode, view: vw._f3view, labels: vw.labels.map(l => l.el.style.visibility) };
  let url = null;
  try { S.explode = true; applyExplode(g, true); angleView(vw, 'explode', vw.medialX ?? -1, false); vw.labels.forEach(l => l.el.style.visibility = 'hidden'); vw.renderer.render(vw.scene, vw.camera); url = vw.renderer.domElement.toDataURL('image/jpeg', 0.85); }
  finally { S.explode = keep.ex; applyExplode(g, true); vw.labels.forEach((l, i) => l.el.style.visibility = keep.labels[i] || ''); vw.camera.position.copy(keep.p); vw.controls.target.copy(keep.t); vw.camera.lookAt(keep.t); vw.autoSpin = keep.spin; vw._f3view = keep.view; vw.renderer.render(vw.scene, vw.camera); }
  return url;
}
export function setView(name) { for (const [el, vw] of S.viewers) if (el.isConnected) angleView(vw, name, vw.medialX ?? -1, false); }
function metaLine(m) {
  const bits = []; if (m.shoe_type) bits.push('Shoe: ' + m.shoe_type); if (m.support_level) bits.push('Support: ' + m.support_level);
  if (m.heel_cup_depth_mm != null) bits.push('heel cup ' + (+(+m.heel_cup_depth_mm).toFixed(1)) + ' mm');
  return bits.join(' · ');
}
