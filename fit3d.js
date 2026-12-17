// Fixifoot v15.7 – 3D fit view: the foot scan sitting on the generated insole, same coordinates, orbit + zoom.
//  Insole source: engine POST /v1/insole (frame "scan" -> app frame via align.toApp); fallback = in-app insole preview.
//  Future engine: optional aligned pair foot_stl_b64 + insole_stl_b64 (mm, one shared frame) – used as-is when present.
//  Insole top coloured by contact distance: engine heatmap when present, else the in-app contact.js result.
import * as THREE from 'three';
import { contactCheck, rasterTop, placeImported, CONTACT_COLORS } from './contact.js';
import { buildEngineRequest, callEngine, decodeInsole, engineDistances, engineUrl } from './engine.js';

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
const srcKey = (A, side) => side + '|' + (A.state.rawScans?.[side]?.name || '') + '|' + (A.state.feet[side]?.mapId || '');

async function engineFor(A, side, c, o) {
  const key = srcKey(A, side); if (S.src.has(key)) return S.src.get(key);
  if (S.pending.has(key)) return S.pending.get(key);
  const p = (async () => {
    let out;
    try {
      if (!engineUrl()) throw new Error('no engine URL');
      const req = buildEngineRequest(A, c || {}, o || { id: 'PREVIEW' }, side);
      const r = await callEngine(req, { timeoutMs: 90000 });
      if (r.status && r.status !== 'ok') throw new Error('engine status ' + r.status);
      const md = A.footModel(side), toApp = A.state.feet[side]?.align?.toApp;
      const pair = alignedPair(r);
      if (pair) {
        const foot = parseStlB64(A, pair.foot), ins = parseStlB64(A, pair.insole);
        if (foot && ins) {
          // both meshes share one frame: apply the same transform to both so they stay aligned
          const fr = String(pair.frame || '').split(/[ ,]/)[0];
          if (fr === 'scan' && toApp) { const M = new THREE.Matrix4().fromArray(toApp); foot.applyMatrix4(M); ins.applyMatrix4(M); }
          out = { kind: 'pair', foot, insole: ins, res: r, dist: null };
        }
      }
      if (!out) {
        const g = decodeInsole(A, r); if (!g) throw new Error('engine returned no insole STL');
        const reg = placeImported(g, md, { buf: g.userData?.buf, side, frame: r.insole?.frame?.split(/[ ,]/)[0], toApp });
        out = { kind: 'engine', insole: reg.geometry, res: r, dist: engineDistances(r), place: reg.info?.method };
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
// engine heatmap (per scan corner, STLLoader order) -> grid of distances on the foot grid
function engineGrid(A, side, dist, md) {
  const raw = A.state.rawScans?.[side]?.geo, M = A.state.feet[side]?.align?.toApp; if (!raw || !M || !dist) return null;
  const g = raw.index ? raw.toNonIndexed() : raw.clone(); if (g.attributes.position.count !== dist.length) return null;
  g.applyMatrix4(new THREE.Matrix4().fromArray(M));
  const G = md.grid, sum = new Float32Array(G.nx * G.nz), cnt = new Uint16Array(G.nx * G.nz), P = g.attributes.position;
  for (let i = 0; i < P.count; i++) { const d = dist[i]; if (!isFinite(d)) continue; const y = P.getY(i); if (y > 14) continue;
    const ii = Math.floor((P.getX(i) - G.x0) / G.res), jj = Math.floor((P.getZ(i) - G.z0) / G.res); if (ii < 0 || jj < 0 || ii >= G.nx || jj >= G.nz) continue; const k = jj * G.nx + ii; sum[k] += d; cnt[k]++; }
  const out = new Float32Array(G.nx * G.nz).fill(NaN); for (let k = 0; k < out.length; k++) if (cnt[k]) out[k] = sum[k] / cnt[k];
  return out;
}
const colOf = d => { const C = CONTACT_COLORS; return new THREE.Color(!isFinite(d) ? '#3aa0ff' : d < -1 ? C.press : d <= 1 ? C.contact : d <= 3 ? C.gap : C.far); };
function colourInsole(ins, md, T, grid) {
  const g = ins.index ? ins.toNonIndexed() : ins.clone(); g.deleteAttribute('color');
  const G = md.grid, P = g.attributes.position, N = g.attributes.normal || (g.computeVertexNormals(), g.attributes.normal), col = new Float32Array(P.count * 3), base = new THREE.Color('#dfe6ec');
  for (let t = 0; t < P.count; t += 3) {
    const ny = (N.getY(t) + N.getY(t + 1) + N.getY(t + 2)) / 3;
    for (let q = 0; q < 3; q++) {
      const i = t + q, x = P.getX(i), y = P.getY(i), z = P.getZ(i), ii = Math.floor((x - G.x0) / G.res), jj = Math.floor((z - G.z0) / G.res);
      let c = base;
      if (ny > 0.35 && ii >= 0 && jj >= 0 && ii < G.nx && jj < G.nz) { const k = jj * G.nx + ii; if (isFinite(T[k]) && Math.abs(y - T[k]) < 1.2 && isFinite(grid[k])) c = colOf(grid[k]); }
      col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}

export function panelHtml(sides, id = 'f3d') {
  return '<div class="card f3d" id="' + id + '"><div class="f3d-head"><b>3D fit view</b><span class="f3d-src" data-src>Loading…</span></div>' +
    (sides.length > 1 ? '<div class="seg small f3d-sides" data-sides>' + sides.map(s => '<button class="seg-btn" data-f3s="' + s + '">' + sideName(s) + ' foot</button>').join('') + '</div>' : '') +
    '<div class="viewer f3d-view" data-view><div class="viewer-hint">Drag to rotate · pinch to zoom</div></div>' +
    '<div class="f3d-tools f3d-views"><span>View:</span><div class="seg small" data-views>' + [['iso', '3D'], ['side', 'Side'], ['front', 'Front']].map(([k, t]) => '<button class="seg-btn" data-f3v="' + k + '">' + t + '</button>').join('') + '</div></div>' +
    '<div class="f3d-tools"><span>Foot scan:</span><div class="seg small" data-alpha>' + [['opaque', 'Solid'], ['semi', 'See-through'], ['hidden', 'Hide']].map(([k, t]) => '<button class="seg-btn" data-f3a="' + k + '">' + t + '</button>').join('') + '</div></div>' +
    '<div class="f3d-legend"><span><i style="background:' + CONTACT_COLORS.contact + '"></i>Touching 0–1 mm</span><span><i style="background:' + CONTACT_COLORS.gap + '"></i>Gap 1–3 mm</span><span><i style="background:' + CONTACT_COLORS.far + '"></i>Gap &gt; 3 mm</span><span><i style="background:' + CONTACT_COLORS.press + '"></i>Presses &gt; 1 mm</span></div></div>';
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
  engineFor(A, side, opts.customer, opts.order).then(src => {
    if (my !== S.token || !viewEl.isConnected) return;
    try { draw(A, vw, side, src, opts); } catch (e) { console.warn('fit3d', e); srcEl.textContent = 'Could not draw the 3D view'; return; }
    srcEl.textContent = src.kind === 'pair' ? 'Engine: foot + insole aligned by the engine' : src.kind === 'engine' ? 'Insole from the print engine' + (src.dist ? ' · engine contact colours' : '') : 'In-app insole preview (engine not reachable)';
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
  const a = ALPHA[S.alpha]; foot.visible = a > 0; foot.material.opacity = a; foot.material.transparent = a < 1; foot.material.depthWrite = a >= 1; foot.material.needsUpdate = true;
}
function draw(A, vw, side, src, opts) {
  const md = A.footModel(side); if (!md) throw new Error('no foot model');
  let foot = src.kind === 'pair' ? src.foot.clone() : footApp(A, side); if (!foot) throw new Error('no scan mesh');
  let ins = src.kind === 'app' ? A.fitFor(side)?.geo?.clone() : src.insole.clone(); if (!ins) throw new Error('no insole');
  if (foot.index) foot = foot.toNonIndexed(); if (ins.index) ins = ins.toNonIndexed();
  // contact distances on the insole top
  const T = rasterTop(ins, md.grid);
  let grid = null, res = null;
  if (src.kind === 'engine' && src.dist) grid = engineGrid(A, side, src.dist, md);
  const rx = opts.rx?.[side] || A.state.rx?.[side] || {};
  try { res = contactCheck(md, ins, { params: A.currentSpec(side)?.params, rx, scanMethod: rx.scanMethod || 'unknown', soft: true }); } catch (e) { console.warn('fit3d contact', e); }
  if (!grid && res) grid = res.gap;
  if (!grid && opts.contact?.[side]) grid = opts.contact[side].gap;
  // seat the foot on the insole exactly as the contact check places it (vertical shift + small tilt)
  if (res && src.kind !== 'pair') { const { a, b, cz, x0, z0 } = res.placement; foot.applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, b, 1, cz, a - b * x0 - cz * z0, 0, 0, 1, 0, 0, 0, 0, 1)); }
  const grp = new THREE.Group();
  const insMesh = new THREE.Mesh(grid ? colourInsole(ins, md, T, grid) : ins, grid ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }) : new THREE.MeshStandardMaterial({ color: 0x3aa0ff, roughness: .6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }));
  insMesh.name = 'f3dInsole'; grp.add(insMesh);
  foot.deleteAttribute('color');
  const a = ALPHA[S.alpha];
  const footMesh = new THREE.Mesh(foot, new THREE.MeshStandardMaterial({ color: 0xe3b69c, roughness: .7, side: THREE.DoubleSide, transparent: a < 1, opacity: a, depthWrite: a >= 1 }));
  footMesh.name = 'f3dFoot'; footMesh.visible = a > 0; footMesh.renderOrder = 2; grp.add(footMesh);
  const keep = !!vw.obj && vw._f3side === side; vw.set(grp, keep); vw._f3side = side; vw.medialX = md.medialX;
  if (!keep) setTimeout(() => angleView(vw, 'iso', md.medialX), 30);
}
