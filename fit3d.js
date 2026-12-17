// Fixifoot v15.7 – 3D fit view: the foot scan sitting on the generated insole, same coordinates, orbit + zoom.
//  Insole source: engine POST /v1/insole (frame "scan" -> app frame via align.toApp); fallback = in-app insole preview.
//  Future engine: optional aligned pair foot_stl_b64 + insole_stl_b64 (mm, one shared frame) – used as-is when present.
//  Insole top coloured by contact distance: engine heatmap when present, else the in-app contact.js result.
import * as THREE from 'three';
import { contactCheck, rasterTop, placeImported, CONTACT_COLORS } from './contact.js';
import { buildEngineRequest, callEngine, decodeInsole, engineDistances, engineUrl, engineMeta, intakeFields } from './engine.js';

const SIDES = ['R', 'L'];
const sideName = s => (s === 'R' ? 'Right' : 'Left');
const S = { side: null, alpha: 'semi', src: new Map(), viewers: new Map(), pending: new Map(), token: 0 };
const ALPHA = { opaque: 1, semi: 0.38, hidden: 0 };

function parseStlB64(A, b64) {
  if (!b64 || typeof b64 !== 'string') return null;
  try { const s = atob(b64.replace(/^data:[^,]*,/, '')), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); const g = new A.STLLoader().parse(u.buffer); g.userData.buf = u.buffer; return g; } catch (e) { console.warn('fit3d stl', e); return null; }
}
// optional aligned pair from a future engine version (top level, or nested under aligned / alignedPair / meshes)
export function alignedPair(r) {
  if (!r || typeof r !== 'object') return null;
  for (const box of [r, r.aligned, r.alignedPair, r.aligned_pair, r.meshes]) {
    if (!box || typeof box !== 'object') continue;
    const f = box.foot_stl_b64 || box.footStlB64, i = box.insole_stl_b64 || box.insoleStlB64;
    if (typeof f === 'string' && typeof i === 'string') return { foot: f, insole: i, frame: box.frame || box.aligned_frame || r.aligned_frame || 'shared' };
  }
  return null;
}
const srcKey = (A, side, o, c) => side + '|' + (A.state.rawScans?.[side]?.name || '') + '|' + (A.state.feet[side]?.mapId || '') + '|' + JSON.stringify(intakeFields(o?.wf, c)) + '|' + (A.state.product?.id || '');
export function clearFit3DCache() { S.src.clear(); }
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
    } catch (e) { out = { kind: 'app', error: e.message }; }
    S.src.set(key, out); S.pending.delete(key); return out;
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
// mode 'pair': scan -> engine frame (insole.transformScanToEngine) -> Y-up view turn; otherwise scan -> app frame (toApp)
function cornerPoints(A, side, src) {
  const raw = A.state.rawScans?.[side]?.geo; if (!raw) return null;
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (src.kind === 'pair' && src.frame !== 'scan' && src.frame !== 'app') {
    const T = src.res?.insole?.transformScanToEngine; if (!T) return null;
    const M = new THREE.Matrix4(); const a = Array.isArray(T[0]) ? T.flat() : T; // row-major 4x4 from numpy
    if (a.length !== 16) return null;
    M.set(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12], a[13], a[14], a[15]);
    g.applyMatrix4(M); if (src.frame !== 'app') g.applyMatrix4(ZUP_TO_YUP);
  } else { const M = A.state.feet[side]?.align?.toApp; if (!M) return null; g.applyMatrix4(new THREE.Matrix4().fromArray(M)); }
  return g;
}
function gridSpec(ins) { ins.computeBoundingBox(); const b = ins.boundingBox, res = 2; const x0 = b.min.x - 4, z0 = b.min.z - 4; return { x0, z0, res, nx: Math.ceil((b.max.x + 4 - x0) / res) + 1, nz: Math.ceil((b.max.z + 4 - z0) / res) + 1 }; }
// values: Float array of distances or Uint8 classes. Classes -> majority vote per cell.
function cornerGrid(pts, vals, G, isClass) {
  const n = pts.attributes.position.count; if (!vals || n !== vals.length) return null;
  const P = pts.attributes.position, N = G.nx * G.nz;
  const sum = new Float32Array(N), cnt = new Uint16Array(N), votes = isClass ? new Uint16Array(N * 7) : null;
  for (let i = 0; i < n; i++) {
    const ii = Math.floor((P.getX(i) - G.x0) / G.res), jj = Math.floor((P.getZ(i) - G.z0) / G.res); if (ii < 0 || jj < 0 || ii >= G.nx || jj >= G.nz) continue; const k = jj * G.nx + ii;
    if (isClass) { const c = vals[i]; if (c < 7) { votes[k * 7 + c]++; cnt[k]++; } }
    else { const d = vals[i]; if (!isFinite(d)) continue; sum[k] += d; cnt[k]++; }
  }
  if (isClass) { const out = new Int8Array(N).fill(-1); for (let k = 0; k < N; k++) { if (!cnt[k]) continue; let best = 0; for (let c = 1; c < 7; c++) if (votes[k * 7 + c] > votes[k * 7 + best]) best = c; if (votes[k * 7 + 0] > cnt[k] * 0.6) best = 0; out[k] = best; } return out; }
  const out = new Float32Array(N).fill(NaN); for (let k = 0; k < N; k++) if (cnt[k]) out[k] = sum[k] / cnt[k]; return out;
}
// neighbour averaging (skips empty cells) for a smooth contact map
function smoothGrid(g, G, passes = 3) {
  if (!g) return g; let cur = Float32Array.from(g);
  for (let p = 0; p < passes; p++) { const nx = Float32Array.from(cur);
    for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i; if (!isFinite(cur[k])) continue; let s = cur[k] * 2, w = 2;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= G.nx || b >= G.nz) continue; const v = cur[b * G.nx + a]; if (isFinite(v)) { s += v; w++; } }
      nx[k] = s / w; }
    cur = nx; }
  return cur;
}
// classes: smooth by re-voting with neighbours (keeps categories crisp but removes speckles)
function smoothClasses(g, G, passes = 2) {
  if (!g) return g; let cur = Int8Array.from(g);
  for (let p = 0; p < passes; p++) { const nx = Int8Array.from(cur);
    for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i; if (cur[k] < 0) continue; const v = new Uint8Array(7); v[cur[k]] += 2;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= G.nx || b >= G.nz) continue; const c = cur[b * G.nx + a]; if (c >= 0) v[c]++; }
      let best = cur[k]; for (let c = 0; c < 7; c++) if (v[c] > v[best]) best = c; nx[k] = best; }
    cur = nx; }
  return cur;
}
const colOf = d => new THREE.Color(!isFinite(d) ? '#1b1d21' : d < -1 ? CONTACT_COLORS.press : d <= 1 ? CONTACT_COLORS.contact : d <= 3 ? CONTACT_COLORS.gap : CONTACT_COLORS.far);
const classCol = c => new THREE.Color((CLASS_INFO[c] && CLASS_INFO[c].color) || '#1b1d21');
// colour the upward-facing top of the insole; everything else stays matte black
function colourInsole(ins, G, grid, isClass) {
  const g = ins.index ? ins.toNonIndexed() : ins.clone(); g.deleteAttribute('color');
  const P = g.attributes.position, N = g.attributes.normal || (g.computeVertexNormals(), g.attributes.normal), col = new Float32Array(P.count * 3), base = new THREE.Color('#1b1d21');
  const top = rasterTop(g, G);
  for (let t = 0; t < P.count; t += 3) {
    const ny = (N.getY(t) + N.getY(t + 1) + N.getY(t + 2)) / 3;
    let c = base;
    if (ny > 0.35) {
      const cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, cy = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, cz = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3;
      const ii = Math.floor((cx - G.x0) / G.res), jj = Math.floor((cz - G.z0) / G.res);
      if (ii >= 0 && jj >= 0 && ii < G.nx && jj < G.nz) { const k = jj * G.nx + ii;
        if (isFinite(top[k]) && Math.abs(cy - top[k]) < 1.5) { if (isClass) { if (grid[k] > 0) c = classCol(grid[k]); } else if (isFinite(grid[k])) c = colOf(grid[k]); } }
    }
    for (let q = 0; q < 3; q++) { col[3 * (t + q)] = c.r; col[3 * (t + q) + 1] = c.g; col[3 * (t + q) + 2] = c.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}

export function legendHtml(isClass) {
  return isClass ? [[CLASS_INFO[1].color, 'Touching 0–1 mm'], [CLASS_INFO[2].color, 'Planned support'], [CLASS_INFO[3].color, 'Small gap 1–3 mm'], [CLASS_INFO[4].color, 'Gap > 3 mm'], [CLASS_INFO[5].color, 'Pressing beyond plan'], [CLASS_INFO[6].color, 'Relief']].map(([c, t]) => '<span><i style="background:' + c + '"></i>' + t + '</span>').join('')
    : '<span><i style="background:' + CONTACT_COLORS.contact + '"></i>Touching 0–1 mm</span><span><i style="background:' + CONTACT_COLORS.gap + '"></i>Gap 1–3 mm</span><span><i style="background:' + CONTACT_COLORS.far + '"></i>Gap &gt; 3 mm</span><span><i style="background:' + CONTACT_COLORS.press + '"></i>Presses &gt; 1 mm</span>';
}
export function panelHtml(sides, id = 'f3d') {
  return '<div class="card f3d" id="' + id + '"><div class="f3d-head"><b>3D fit view</b><span class="f3d-src" data-src>Loading…</span></div>' +
    (sides.length > 1 ? '<div class="seg small f3d-sides" data-sides>' + sides.map(s => '<button class="seg-btn" data-f3s="' + s + '">' + sideName(s) + ' foot</button>').join('') + '</div>' : '') +
    '<div class="viewer f3d-view" data-view><div class="viewer-hint">Drag to rotate · pinch to zoom</div></div>' +
    '<div class="f3d-tools f3d-views"><span>View:</span><div class="seg small" data-views>' + [['iso', '3D'], ['side', 'Side'], ['front', 'Front']].map(([k, t]) => '<button class="seg-btn" data-f3v="' + k + '">' + t + '</button>').join('') + '</div></div>' +
    '<div class="f3d-tools"><span>Foot scan:</span><div class="seg small" data-alpha>' + [['opaque', 'Solid'], ['semi', 'See-through'], ['hidden', 'Hide']].map(([k, t]) => '<button class="seg-btn" data-f3a="' + k + '">' + t + '</button>').join('') + '</div></div>' +
    '<div class="f3d-legend" data-legend>' + legendHtml(false) + '</div><div class="f3d-meta" data-meta></div></div>';
}

function metaLine(m) {
  const bits = []; if (m.shoe_type) bits.push('Shoe: ' + m.shoe_type); if (m.support_level) bits.push('Support: ' + m.support_level);
  for (const [k, v] of Object.entries(m.effective || {})) if (typeof v === 'number') bits.push(k.replace(/_mm$/, '').replace(/_/g, ' ') + ' ' + (+v.toFixed(1)) + (k.endsWith('_mm') ? ' mm' : ''));
  if (m.print?.infill_pct != null) bits.push('infill ' + m.print.infill_pct + '%'); if (m.print?.walls != null) bits.push('walls ' + m.print.walls);
  return bits.join(' · ');
}
// mount/refresh the panel. opts: { A, sides, contact: {R: res, L: res}, customer, order, rx }
export function mountFit3D(host, opts) {
  if (!host) return; const A = opts.A, sides = opts.sides.filter(s => A.state.feet[s]); if (!sides.length) return;
  if (!S.side || !sides.includes(S.side)) S.side = sides[0];
  const side = S.side, viewEl = host.querySelector('[data-view]');
  host.querySelectorAll('[data-f3s]').forEach(b => { b.classList.toggle('active', b.dataset.f3s === side); b.onclick = () => { S.side = b.dataset.f3s; mountFit3D(host, opts); }; });
  host.querySelectorAll('[data-f3a]').forEach(b => { b.classList.toggle('active', b.dataset.f3a === S.alpha); b.onclick = () => { S.alpha = b.dataset.f3a; applyAlpha(viewEl); host.querySelectorAll('[data-f3a]').forEach(x => x.classList.toggle('active', x.dataset.f3a === S.alpha)); }; });
  host.querySelectorAll('[data-f3v]').forEach(b => { b.onclick = () => { const vw = S.viewers.get(viewEl); if (vw) angleView(vw, b.dataset.f3v, A.footModel(S.side)?.medialX ?? -1); }; });
  let vw = S.viewers.get(viewEl);
  if (!vw) { vw = new A.Viewer(viewEl, { free: true }); S.viewers.set(viewEl, vw); if (vw.shadow) vw.shadow.visible = false; }
  vw.resize();
  const srcEl = host.querySelector('[data-src]'); srcEl.textContent = 'Loading the insole from the engine…';
  const my = ++S.token;
  // show the in-app preview at once, then swap in the engine insole
  try { draw(A, vw, side, { kind: 'app' }, opts); } catch (e) { console.warn('fit3d preview', e); }
  engineFor(A, side, opts.customer, opts.order, opts).then(src => {
    if (my !== S.token || !viewEl.isConnected) return; let d = null;
    try { d = draw(A, vw, side, src, opts); } catch (e) { console.warn('fit3d', e); srcEl.textContent = 'Could not draw the 3D view'; return; }
    srcEl.textContent = src.kind === 'pair' ? 'Engine: foot + insole aligned by the engine' : src.kind === 'engine' ? 'Insole from the print engine' + (d?.isClass ? ' · colours by class' : src.dist ? ' · engine contact colours' : '') : 'In-app insole preview (engine not reachable)';
    const lg = host.querySelector('[data-legend]'); if (lg) lg.innerHTML = legendHtml(!!d?.isClass);
    const me = host.querySelector('[data-meta]'); if (me) { const m = src.res ? engineMeta(src.res) : null; me.textContent = m ? metaLine(m) : ''; }
  });
}
// 3/4 views from above: iso (from the outside, behind), side (outside), front (toes)
function angleView(vw, name, medialX = -1) {
  if (!vw.obj) return; vw.autoSpin = false; vw.tween = null;
  const out = -medialX, D = { iso: [out * 0.75, 0.62, 0.85], side: [out * 1, 0.38, 0.05], front: [out * 0.25, 0.45, -1] }[name] || [out * 0.75, 0.62, 0.85];
  const dir = new THREE.Vector3(...D).normalize();
  const fit = vw.radius / Math.sin(THREE.MathUtils.degToRad(vw.camera.fov / 2)) * (vw.camera.aspect < 1 ? 1.0 / Math.max(.62, vw.camera.aspect) * 0.8 : 0.95);
  vw.controls.target.copy(vw.home); vw.camera.up.set(0, 1, 0); vw.camera.position.copy(vw.home).addScaledVector(dir, fit); vw.camera.lookAt(vw.home); vw.controls.update?.();
}
function applyAlpha(viewEl) {
  const vw = S.viewers.get(viewEl); const foot = vw?.obj?.getObjectByName('f3dFoot'); if (!foot) return;
  foot.material.dispose?.(); foot.material = footMaterial(S.alpha); foot.visible = ALPHA[S.alpha] > 0; foot.castShadow = S.alpha === 'opaque';
}
// frosted glass foot: MeshPhysicalMaterial transmission where it is cheap enough; otherwise a translucent glossy fallback
const LOW = (() => { try { return (navigator.hardwareConcurrency || 4) <= 4 || /Android/i.test(navigator.userAgent) && (navigator.deviceMemory || 4) <= 3; } catch { return false; } })();
function footMaterial(alphaKey) {
  const a = ALPHA[alphaKey];
  if (alphaKey === 'opaque') return new THREE.MeshPhysicalMaterial({ color: 0xd6ecfb, roughness: 0.32, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
  if (!LOW && THREE.MeshPhysicalMaterial) return new THREE.MeshPhysicalMaterial({ color: 0xe3f3ff, roughness: 0.18, transmission: 0.82, thickness: 6, ior: 1.35, transparent: true, opacity: 1, attenuationColor: new THREE.Color(0xbfe3ff), attenuationDistance: 40, clearcoat: 0.4, side: THREE.DoubleSide, depthWrite: false });
  return new THREE.MeshStandardMaterial({ color: 0xd9efff, roughness: 0.22, metalness: 0.05, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
}
let logoTex = null;
function logoTexture() { if (!logoTex) { logoTex = new THREE.TextureLoader().load('assets/logo.png'); logoTex.colorSpace = THREE.SRGBColorSpace; logoTex.anisotropy = 4; } return logoTex; }
// blue FIXIFOOT logo on the insole top, heel area
function logoDecal(ins, md) {
  ins.computeBoundingBox(); const b = ins.boundingBox;
  const L = b.max.z - b.min.z, W = b.max.x - b.min.x; if (!(L > 50)) return null;
  const zc = b.max.z - L * 0.2, xc = (b.min.x + b.max.x) / 2; // heel is at +z in the app/view frame
  const G = { x0: b.min.x - 2, z0: b.min.z - 2, res: 2 }; G.nx = Math.ceil((b.max.x + 2 - G.x0) / 2) + 1; G.nz = Math.ceil((b.max.z + 2 - G.z0) / 2) + 1;
  const T = rasterTop(ins, G); const ii = Math.floor((xc - G.x0) / 2), jj = Math.floor((zc - G.z0) / 2); let y = T[jj * G.nx + ii]; if (!isFinite(y)) y = b.min.y + 3;
  const w = Math.min(W * 0.55, 48), h = w / 3.5;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: logoTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI; // read from the heel side? keep readable from above with toes away
  m.rotation.z = 0;
  m.position.set(xc, y + 0.25, zc); m.renderOrder = 3; m.name = 'f3dLogo'; return m;
}
function studio(vw, grp) {
  const v = vw; if (v._f3studio) return;
  v._f3studio = true;
  v.renderer.shadowMap.enabled = true; v.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  v.renderer.toneMapping = THREE.ACESFilmicToneMapping; v.renderer.toneMappingExposure = 1.05;
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(120, 320, 180); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 6; key.shadow.bias = -0.0008;
  Object.assign(key.shadow.camera, { left: -220, right: 220, top: 260, bottom: -260, near: 10, far: 900 });
  key.name = 'f3dKey'; v.scene.add(key); v.scene.add(key.target);
  const rim = new THREE.DirectionalLight(0xdfefff, 0.6); rim.position.set(-200, 160, -220); v.scene.add(rim);
  v.scene.add(new THREE.HemisphereLight(0xffffff, 0xd6dde6, 0.9));
}
function shadowPlane(grp) {
  const box = new THREE.Box3().setFromObject(grp), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(size.x * 2.2, size.z * 1.6), new THREE.ShadowMaterial({ opacity: 0.16 }));
  plane.rotation.x = -Math.PI / 2; plane.position.set(c.x, box.min.y - 0.3, c.z); plane.receiveShadow = true; plane.name = 'f3dShadow'; grp.add(plane);
  // soft blob under the shadow, visible even without shadow maps
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d'); const g = x.createRadialGradient(64, 64, 6, 64, 64, 64); g.addColorStop(0, 'rgba(20,30,45,.22)'); g.addColorStop(1, 'rgba(20,30,45,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(size.x * 2.0, size.z * 1.4), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.position.set(c.x, box.min.y - 0.35, c.z); grp.add(blob);
}
function draw(A, vw, side, src, opts) {
  const md = A.footModel(side); if (!md) throw new Error('no foot model');
  let foot = src.kind === 'pair' ? src.foot.clone() : footApp(A, side); if (!foot) throw new Error('no scan mesh');
  let ins = src.kind === 'app' ? A.fitFor(side)?.geo?.clone() : src.insole.clone(); if (!ins) throw new Error('no insole');
  if (foot.index) foot = foot.toNonIndexed(); if (ins.index) ins = ins.toNonIndexed();
  foot.deleteAttribute('color'); ins.deleteAttribute('color');
  let res = null;
  if (src.kind !== 'pair') {
    const rx = opts.rx?.[side] || A.state.rx?.[side] || {};
    try { res = contactCheck(md, ins, { params: A.currentSpec(side)?.params, rx, scanMethod: rx.scanMethod || 'unknown', soft: true }); } catch (e) { console.warn('fit3d contact', e); }
    // seat the foot on the insole exactly as the contact check places it (vertical shift + small tilt)
    if (res) { const { a, b, cz, x0, z0 } = res.placement; foot.applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, b, 1, cz, a - b * x0 - cz * z0, 0, 0, 1, 0, 0, 0, 0, 1)); }
  }
  // colours: classes when present, else distances (engine heatmap, else app contact)
  const G = gridSpec(ins); let grid = null, isClass = false, colourSrc = '';
  const pts = src.kind !== 'app' ? cornerPoints(A, side, src) : null;
  if (pts && src.classes) { const cg = cornerGrid(pts, src.classes, G, true); if (cg) { grid = smoothClasses(cg, G); isClass = true; colourSrc = 'classes'; } }
  if (!grid && pts && src.dist) { const dg = cornerGrid(pts, src.dist, G, false); if (dg) { grid = smoothGrid(dg, G); colourSrc = 'engine distance'; } }
  if (!grid) {
    let r2 = res; if (!r2 && src.kind === 'pair') { try { r2 = contactCheck(md, ins, { soft: true }); } catch (e) { console.warn('fit3d pair contact', e); } }
    const src2 = r2 || opts.contact?.[side];
    if (src2?.gap) { grid = smoothGrid(sampleGap(src2, G), G); colourSrc = 'app distance'; }
  }
  const grp = new THREE.Group();
  const matte = { color: 0x1b1d21, roughness: 0.82, metalness: 0.02, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 };
  const insMesh = new THREE.Mesh(grid ? colourInsole(ins, G, grid, isClass) : ins, grid ? new THREE.MeshStandardMaterial({ ...matte, color: 0xffffff, vertexColors: true }) : new THREE.MeshStandardMaterial(matte));
  insMesh.name = 'f3dInsole'; insMesh.castShadow = true; insMesh.receiveShadow = true; grp.add(insMesh);
  const lg = logoDecal(ins, md); if (lg) grp.add(lg);
  const footMesh = new THREE.Mesh(foot, footMaterial(S.alpha));
  footMesh.name = 'f3dFoot'; footMesh.visible = ALPHA[S.alpha] > 0; footMesh.renderOrder = 2; footMesh.castShadow = S.alpha === 'opaque'; grp.add(footMesh);
  studio(vw, grp); shadowPlane(grp);
  // frame on the foot + insole only (the shadow planes would make it look small)
  const fb = new THREE.Box3(); for (const m of [insMesh, footMesh]) { m.geometry.computeBoundingBox(); fb.union(m.geometry.boundingBox); }
  // keep the user's view only when redrawing the same side in the same frame; a frame change (e.g. shared-frame pair,
  // whose heel is at z=0 instead of centred) moves the model, so the camera must be re-aimed
  const keep = !!vw.obj && vw._f3side === side && vw._f3kind === src.kind; vw.set(grp, keep);
  fb.getCenter(vw.home); vw.radius = fb.getBoundingSphere(new THREE.Sphere()).radius * 1.02; vw._f3side = side; vw._f3kind = src.kind; vw.medialX = md.medialX;
  if (vw.shadow) vw.shadow.visible = false;
  if (!keep) setTimeout(() => angleView(vw, 'iso', md.medialX), 30);
  return { isClass, colourSrc };
}
// app contact result gap (app frame grid) -> display grid (same frame for non-pair; for pair fallback it is approximate)
function sampleGap(res, G) {
  const g0 = res.grid, out = new Float32Array(G.nx * G.nz).fill(NaN);
  for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) {
    const x = G.x0 + (i + .5) * G.res, z = G.z0 + (j + .5) * G.res;
    const ii = Math.floor((x - g0.x0) / g0.res), jj = Math.floor((z - g0.z0) / g0.res);
    if (ii < 0 || jj < 0 || ii >= g0.nx || jj >= g0.nz) continue; out[j * G.nx + i] = res.gap[jj * g0.nx + ii];
  }
  return out;
}
