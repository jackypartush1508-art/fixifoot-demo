// Fixifoot v15 – Total-contact check (Podform-style, built for orthotists)
//  The foot scan (plantar surface, 2 mm grid from fit.js) is placed on the insole top surface the way the loaded foot stands on it,
//  then every foot point gets its vertical distance to the insole: green 0–1 mm contact, yellow 1–3 mm gap, red > 3 mm gap,
//  dark red = insole pushes into the foot (> 1 mm). Intentional reliefs from the prescription are excluded from the score.
//  Coordinates: app frame, mm, y-up, heel at +z (md.zHeel), md.medialX = +1/-1 points to the medial side.
import * as THREE from 'three';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const gauss = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));

export const CONTACT_COLORS = { contact: '#27ae60', gap: '#f2c94c', far: '#e74c3c', press: '#8e1b3a', relief: '#b9c4cf', intended: '#7b61ff', none: '#e8d2c2' };
export const CLASS_LABEL = { contact: 'Contact 0–1 mm', gap: 'Gap 1–3 mm', far: 'Gap > 3 mm', press: 'Insole into foot > 1 mm', relief: 'Intentional relief (excluded)', intended: 'Intended pressure (pad / post)' };

// scan method -> how much of the weight-bearing soft-tissue change still has to be simulated
export const SCAN_METHODS = [
  ['nonwb', 'Non-weight-bearing (NWB, suspended / prone)', 1],
  ['semiwb_foambox', 'Semi-weight-bearing – foam box', 0.5],
  ['semiwb_seated', 'Semi-weight-bearing – seated scan', 0.5],
  ['fullwb_glass', 'Full weight-bearing – glass / scanner plate', 0],
  ['fullwb_plate', 'Full weight-bearing – plate scanner (EZSTEP, sole-only)', 0],
  ['fullwb_standing', 'Full weight-bearing – standing phone scan', 0],
  ['unknown', 'Unknown (no correction)', 0]];
export const scanMethodFactor = id => (SCAN_METHODS.find(m => m[0] === id) || SCAN_METHODS[SCAN_METHODS.length - 1])[2];
// default soft-tissue compression under body weight (mm, full NWB → loaded). Heel fat pad ≈ 30–40 % of ~10 mm, met fat pad ≈ 2 mm,
// medial longitudinal arch drop ≈ 2–4 mm on loading in a flexible foot. Staff can edit every number.
export const SOFT_TISSUE_DEFAULT = { heel: 3, met: 2, lateral: 1, archDrop: 2.5 };

// rasterise the upward-facing top surface of a geometry onto the foot grid (max height per cell)
export function rasterTop(geo, G, matrix = null) {
  const P = geo.attributes.position, I = geo.index ? geo.index.array : null, nt = I ? I.length / 3 : P.count / 3;
  const T = new Float32Array(G.nx * G.nz).fill(-Infinity), v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < nt; t++) {
    for (let q = 0; q < 3; q++) { v[q].fromBufferAttribute(P, I ? I[3 * t + q] : 3 * t + q); if (matrix) v[q].applyMatrix4(matrix); }
    const [A, B, C] = v, ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, wx = C.x - A.x, wy = C.y - A.y, wz = C.z - A.z;
    const nX = uy * wz - uz * wy, nY = uz * wx - ux * wz, nZ = ux * wy - uy * wx, nl = Math.hypot(nX, nY, nZ) || 1;
    if (Math.abs(nY) / nl < 0.3) continue; // walls
    const xmn = Math.min(A.x, B.x, C.x), xmx = Math.max(A.x, B.x, C.x), zmn = Math.min(A.z, B.z, C.z), zmx = Math.max(A.z, B.z, C.z);
    const i0 = Math.max(0, Math.ceil((xmn - G.x0) / G.res - .5)), i1 = Math.min(G.nx - 1, Math.floor((xmx - G.x0) / G.res - .5));
    const j0 = Math.max(0, Math.ceil((zmn - G.z0) / G.res - .5)), j1 = Math.min(G.nz - 1, Math.floor((zmx - G.z0) / G.res - .5));
    const d = (B.x - A.x) * (C.z - A.z) - (C.x - A.x) * (B.z - A.z); if (Math.abs(d) < 1e-9) continue;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = G.x0 + (i + .5) * G.res, z = G.z0 + (j + .5) * G.res;
      const l1 = ((x - A.x) * (C.z - A.z) - (C.x - A.x) * (z - A.z)) / d, l2 = ((B.x - A.x) * (z - A.z) - (x - A.x) * (B.z - A.z)) / d;
      if (l1 < -1e-6 || l2 < -1e-6 || l1 + l2 > 1 + 1e-6) continue;
      const y = A.y + l1 * (B.y - A.y) + l2 * (C.y - A.y), k = j * G.nx + i; if (y > T[k]) T[k] = y;
    }
  }
  return T;
}

// prescription -> zones in (u = 0 heel … 1 toe, sn = -1 lateral … +1 medial)
export function reliefZones(md, rx = {}, p = {}) {
  const L = md.L, ball = md.ballU, z = [];
  const m = rx.mods || {}, pads = rx.pads || {};
  if (m.metCutout || p.offloadPockets || p.sesamoidCutout) z.push(['Met cut-out', (u, sn) => Math.abs(u - ball - .015) < .055 && (m.metCutoutSide === 'first' || p.sesamoidCutout ? sn > .3 : Math.abs(sn) < .85)]);
  if (m.fasciaGroove) z.push(['Plantar fascia groove', (u, sn) => u > .14 && u < ball - .06 && Math.abs(sn - .25) < .17]);
  if (p.heelCutout || pads.heel === 'pocket') z.push(['Heel spur / cushion pocket', (u, sn) => Math.hypot((u - .12) / .08, sn / .5) < 1]);
  if (p.firstMTPRelief) z.push(['Big-toe joint relief', (u, sn) => Math.abs(u - ball - .03) < .07 && sn > .35]);
  (p.customReliefs || []).forEach((r, i) => z.push(['Relief zone ' + (i + 1) + ' (' + r.depth + ' mm)', (u, sn) => Math.hypot((u - r.u) / r.ru, (sn - r.sn) / r.rs) < 1]));
  if (m.navicularAccommodation) z.push(['Navicular accommodation', (u, sn) => Math.hypot((u - (md.archU + .02)) / .07, (sn - .75) / .22) < 1]);
  return z;
}
export function intendedZones(md, rx = {}, p = {}) {
  const L = md.L, ball = md.ballU, padU = ball - (15 - (p.metPadShiftMm || 0)) / L, z = [], pads = rx.pads || {}, m = rx.mods || {};
  if (p.metPad || pads.metatarsal || pads.neuroma) z.push(['Metatarsal / neuroma pad', (u, sn) => Math.hypot((u - padU) / (16 / L), (sn - (p.metPad === 'neuroma' || pads.neuroma ? -.22 : .05)) / .45) < 1]);
  if (p.archBoost || pads.arch) z.push(['Arch support', (u, sn) => Math.abs(u - md.archU) < .16 && sn > 0]);
  if (p.medialPost || p.medialHeelSkive || m.heelSkive) z.push(['Medial heel post / skive', (u, sn) => u < .3 && sn > .1]);
  if (p.lateralWedge) z.push(['Lateral wedge', (u, sn) => u < .3 && sn < -.1]);
  if (pads.cuboid || p.cuboidPad) z.push(['Cuboid pad', (u, sn) => Math.hypot((u - .36) / .07, (sn + .62) / .25) < 1]);
  if (p.toeCrest || pads.toeCrest) z.push(['Toe crest', u => Math.abs(u - (md.sulcusU - .012)) < .05]);
  if (p.forefootWedge || m.forefootVarus || m.forefootValgus) z.push(['Forefoot wedge', u => Math.abs(u - ball) < .08]);
  return z;
}

// soft-tissue correction: lower the NWB plantar surface where it flattens under load
export function softTissueAt(md, u, sn, st, factor) {
  if (!factor) return 0;
  return factor * (st.heel * (1 - smooth(.17, .3, u)) + st.met * gauss(u, md.ballU, .06) * (1 - smooth(.75, 1, Math.abs(sn))) + st.lateral * gauss(u, .45, .12) * smooth(0, .6, -sn) + st.archDrop * gauss(u, md.archU, .11) * smooth(-.1, .6, sn));
}

/* main check
   md       – foot model (fit.js deriveModel) with md.grid.raw = scanned plantar heights
   insole   – BufferGeometry of the product (app frame, same grid frame) OR { T } already rasterised
   opts     – { rx, params, scanMethod, soft: true|false, st: {heel, met, lateral, archDrop}, includeToes: false, place: 'loaded' | 'lsq' } */
export function contactCheck(md, insole, opts = {}) {
  const G = md.grid, { res, x0, z0, nx, nz, raw } = G;
  const T = insole?.T || rasterTop(insole, G);
  const st = { ...SOFT_TISSUE_DEFAULT, ...(opts.st || {}) }, factor = opts.soft === false ? 0 : scanMethodFactor(opts.scanMethod || 'unknown') * (opts.softScale ?? 1);
  const rel = reliefZones(md, opts.rx, opts.params), ints = intendedZones(md, opts.rx, opts.params);
  const cells = [];
  for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i, h = raw[k]; if (isNaN(h) || h > 25 || !isFinite(T[k])) continue;
    const x = x0 + (i + .5) * res, z = z0 + (j + .5) * res, u = md.uOfZ(z); if (u < 0 || u > 1.02) continue;
    const r = md.rowAt(z), c = (r.lo + r.hi) / 2, sn = clamp(md.medialX * (x - c) / ((r.hi - r.lo) / 2 || 1), -1.2, 1.2);
    const toe = u > md.sulcusU - .01, fore = u > md.ballU + .02, edge = Math.abs(sn) > .92;
    const comp = softTissueAt(md, u, sn, st, factor);
    const relief = rel.find(([, f]) => f(u, sn)), intended = ints.find(([, f]) => f(u, sn));
    cells.push({ k, i, j, x, z, u, sn, h, hc: h - comp, comp, t: T[k], toe, fore, edge, relief: relief ? relief[0] : null, intended: intended ? intended[0] : null });
  }
  if (cells.length < 30) throw new Error('Not enough overlap between the foot scan and the insole top');
  // placement: the loaded foot rests on heel + met heads (the arch is NOT used, so an unsupported or over-high arch shows up).
  // Rigid foot, tilt searched within ±3° (heel-toe and side-to-side); for each tilt the foot is lowered until 97 % of the support
  // area is no more than 0.5 mm into the insole (soft tissue), and the tilt with the smallest mean air gap wins – it stands on the high points.
  const support = cells.filter(q => !q.relief && !q.intended && !q.edge && (opts.place === 'lsq' ? !q.fore : (q.u < .22 || Math.abs(q.u - md.ballU) < .06)));
  const sup = support.length >= 12 ? support : cells.filter(q => !q.edge);
  const D = Math.PI / 180, vals = new Float64Array(sup.length);
  const evalTilt = (b, cz) => { for (let n = 0; n < sup.length; n++) { const q = sup[n]; vals[n] = q.hc + b * (q.x - x0) + cz * (q.z - z0) - q.t; }
    const srt = Float64Array.from(vals).sort(), a = -0.5 - srt[Math.floor(srt.length * .03)]; let gsum = 0; for (let n = 0; n < vals.length; n++) gsum += Math.min(6, Math.max(0, vals[n] + a)); return { a, b, cz, cost: gsum / vals.length }; };
  let best = evalTilt(0, 0);
  for (let tb = -3; tb <= 3; tb += .5) for (let tz = -3; tz <= 3; tz += .5) { const r = evalTilt(Math.tan(tb * D), Math.tan(tz * D)); if (r.cost < best.cost - 1e-6) best = r; }
  for (let step = .25; step >= .06; step /= 2) { let moved = true; while (moved) { moved = false; const B = Math.atan(best.b) / D, Z = Math.atan(best.cz) / D;
    for (const [db, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) { if (Math.abs(B + db) > 3 || Math.abs(Z + dz) > 3) continue; const r = evalTilt(Math.tan((B + db) * D), Math.tan((Z + dz) * D)); if (r.cost < best.cost - 1e-6) { best = r; moved = true; } } } }
  let { a, b, cz } = best;
  const off = q => q.hc + a + b * (q.x - x0) + cz * (q.z - z0) - q.t;
  const gap = new Float32Array(nx * nz).fill(NaN), compA = new Float32Array(nx * nz), cls = new Array(nx * nz).fill(null);
  const classify = g => g < -1 ? 'press' : g <= 1 ? 'contact' : g <= 3 ? 'gap' : 'far';
  for (const q of cells) {
    q.g = off(q); gap[q.k] = q.g; compA[q.k] = q.comp;
    q.cls = q.relief ? 'relief' : q.intended && q.g < -1 ? 'intended' : classify(q.g); cls[q.k] = q.cls;
  }
  const scored = cells.filter(q => !q.relief && !(q.cls === 'intended') && !q.edge && (opts.includeToes || !q.fore));
  const pctOf = (list, c) => list.length ? Math.round(list.filter(q => q.cls === c).length / list.length * 1000) / 10 : 0;
  const region = (name, f) => { const l = scored.filter(f); const g = l.map(q => q.g); return { name, cells: l.length, areaCm2: +(l.length * res * res / 100).toFixed(1), contact: pctOf(l, 'contact'), gap: pctOf(l, 'gap'), far: pctOf(l, 'far'), press: pctOf(l, 'press'), meanGap: l.length ? +(g.reduce((s, v) => s + v, 0) / l.length).toFixed(2) : null, maxGap: l.length ? +Math.max(...g).toFixed(1) : null }; };
  const regionAll = (name, f) => { const l = cells.filter(q => !q.relief && q.cls !== 'intended' && !q.edge && f(q)); const g = l.map(q => q.g); return { name, cells: l.length, areaCm2: +(l.length * res * res / 100).toFixed(1), contact: pctOf(l, 'contact'), gap: pctOf(l, 'gap'), far: pctOf(l, 'far'), press: pctOf(l, 'press'), meanGap: l.length ? +(g.reduce((s, v) => s + v, 0) / l.length).toFixed(2) : null, maxGap: l.length ? +Math.max(...g).toFixed(1) : null, info: true }; };
  const regions = {
    heel: region('Heel', q => q.u < .22),
    arch: region('Medial arch', q => Math.abs(q.u - md.archU) < .12 && q.sn > .05),
    lateral: region('Lateral midfoot', q => q.u > .25 && q.u < md.ballU - .08 && q.sn < -.15),
    met: regionAll('Met heads', q => Math.abs(q.u - md.ballU) < .06),
    toes: regionAll('Forefoot & toes', q => q.fore)
  };
  const score = pctOf(scored, 'contact'), warnings = [];
  const H = regions.heel, A = regions.arch;
  if (H.cells && H.contact < 70) warnings.push({ level: H.contact < 50 ? 'bad' : 'warn', text: 'Heel not in full contact: ' + H.contact + '% within 1 mm (gap ' + (H.gap + H.far) + '%' + (H.press ? ', pressure ' + H.press + '%' : '') + '). Check the heel cup depth and the scan alignment.' });
  if (A.cells && A.contact < 60) warnings.push({ level: A.contact < 40 ? 'bad' : 'warn', text: 'Medial arch not in contact: ' + A.contact + '% within 1 mm, mean gap ' + A.meanGap + ' mm. ' + (A.meanGap > 1 ? 'Raise the arch / arch fill' : 'The arch pushes into the foot – lower the arch') + (factor ? '' : ' (no soft-tissue correction applied)') + '.' });
  if (A.press > 20) warnings.push({ level: 'warn', text: 'Arch pressure: ' + A.press + '% of the arch has the insole more than 1 mm into the foot.' });
  if (regions.met.press > 15) warnings.push({ level: 'warn', text: 'Met-head pressure: ' + regions.met.press + '% of the met-head area above the foot line – consider a met cut-out or lower forefoot.' });
  if (pctOf(scored, 'far') > 15) warnings.push({ level: 'warn', text: pctOf(scored, 'far') + '% of the sole has a gap over 3 mm.' });
  if (factor && pctOf(scored, 'press') > 15) warnings.push({ level: 'warn', text: 'Weight-bearing simulation (' + (opts.scanMethod || '') + '): under load the sole flattens and ' + pctOf(scored, 'press') + '% of it presses into the insole. An insole built straight from a non-weight-bearing scan is too high there – lower the arch / heel cup or re-scan semi-weight-bearing.' });
  const verdict = score >= 80 && !warnings.some(w => w.level === 'bad') ? 'PASS' : score >= 60 ? 'REVIEW' : 'FAIL';
  return { gap, cls, cells, scored: scored.length, score, regions, warnings, verdict, placement: { offsetMm: +a.toFixed(2), tiltX: +THREE.MathUtils.radToDeg(Math.atan(b)).toFixed(2), tiltZ: +THREE.MathUtils.radToDeg(Math.atan(cz)).toFixed(2), a, b, cz, x0, z0 },
    comp: compA, soft: { factor, st, scanMethod: opts.scanMethod || 'unknown' }, reliefs: rel.map(r => r[0]), intended: ints.map(r => r[0]), T, grid: G, md,
    breakdown: { contact: pctOf(scored, 'contact'), gap: pctOf(scored, 'gap'), far: pctOf(scored, 'far'), press: pctOf(scored, 'press') }, opts: { includeToes: !!opts.includeToes } };
}

// foot-point distance for a 3D foot mesh (aligned raw scan) – vertical distance of each plantar vertex to the insole top
export function colorFootMesh(geoIn, res) {
  const geo = geoIn.index ? geoIn.toNonIndexed() : geoIn.clone(); const G = res.grid, P = geo.attributes.position, col = new Float32Array(P.count * 3);
  const { a, b, cz, x0, z0 } = res.placement, md = res.md, skin = new THREE.Color(CONTACT_COLORS.none), cc = new THREE.Color();
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), ii = Math.floor((x - G.x0) / G.res), jj = Math.floor((z - G.z0) / G.res);
    let c = skin;
    if (ii >= 0 && jj >= 0 && ii < G.nx && jj < G.nz) { const k = jj * G.nx + ii, h = G.raw[k], cl = res.cls[k];
      if (cl && !isNaN(h) && y - h < 4) { // plantar point
        const comp = res.comp[k] || 0; // soft-tissue compression of this cell
        const g = (y - comp) + a + b * (x - x0) + cz * (z - z0) - res.T[k];
        const k2 = cl === 'relief' || cl === 'intended' ? cl : g < -1 ? 'press' : g <= 1 ? 'contact' : g <= 3 ? 'gap' : 'far';
        c = cc.set(CONTACT_COLORS[k2]); if (k2 !== 'relief' && k2 !== 'intended') c = blend(cc, g);
      } }
    col.set([c.r, c.g, c.b], 3 * i);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals(); return geo;
}
const blend = (c, g) => { // continuous shade inside each class
  const out = c.clone(); if (g >= -1 && g <= 1) return out.lerp(new THREE.Color('#9be7b4'), Math.abs(g) * .5);
  if (g > 1 && g <= 3) return out.lerp(new THREE.Color('#f39c12'), (g - 1) / 2 * .6);
  if (g > 3) return out.lerp(new THREE.Color('#a81919'), clamp((g - 3) / 4, 0, 1));
  return out;
};
// plantar sheet from the grid (when the raw 3D scan is not loaded) – the foot's sole surface coloured by distance
export function plantarSheet(res) {
  const G = res.grid, { nx, nz, res: r, x0, z0, raw } = G, pos = [], col = [], idx = [], map = new Int32Array(nx * nz).fill(-1);
  const { a, b, cz } = res.placement, c = new THREE.Color();
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i, h = raw[k]; if (isNaN(h) || h > 30) continue;
    const x = x0 + (i + .5) * r, z = z0 + (j + .5) * r; map[k] = pos.length / 3;
    const cl = res.cls[k], g = res.gap[k]; pos.push(x, (isNaN(g) ? h : res.T[k] + g), z); // drawn where the foot sits after placement
    if (!cl) c.set(CONTACT_COLORS.none); else { c.set(CONTACT_COLORS[cl]); if (cl !== 'relief' && cl !== 'intended') c.copy(blend(c, g)); }
    col.push(c.r, c.g, c.b); }
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const A = map[j * nx + i], B = map[j * nx + i + 1], C = map[(j + 1) * nx + i], D = map[(j + 1) * nx + i + 1]; if (A < 0 || B < 0 || C < 0 || D < 0) continue; idx.push(A, C, B, B, C, D); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

// 2D map (top view, heel at the bottom)
export function drawContactMap(canvas, res, { hatch = true } = {}) {
  const ctx = canvas.getContext('2d'), G = res.grid, W = canvas.width, H = canvas.height; ctx.clearRect(0, 0, W, H);
  const s = Math.min((W - 16) / (G.nx * G.res), (H - 16) / (G.nz * G.res)), ox = (W - G.nx * G.res * s) / 2, oy = (H - G.nz * G.res * s) / 2;
  const c = new THREE.Color();
  for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i, cl = res.cls[k]; if (!cl) { if (!isNaN(G.raw[k]) && G.raw[k] <= 25) { ctx.fillStyle = '#eef2f6'; ctx.fillRect(ox + i * G.res * s, oy + (G.nz - 1 - j) * G.res * s, G.res * s + .6, G.res * s + .6); } continue; }
    c.set(CONTACT_COLORS[cl]); if (cl !== 'relief' && cl !== 'intended') c.copy(blend(c, res.gap[k]));
    ctx.fillStyle = '#' + c.getHexString(); const X = ox + i * G.res * s, Y = oy + (G.nz - 1 - j) * G.res * s; ctx.fillRect(X, Y, G.res * s + .6, G.res * s + .6);
    if (hatch && (cl === 'relief' || cl === 'intended') && (i + j) % 3 === 0) { ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(X, Y, G.res * s + .6, G.res * s + .6); } }
  // section lines
  const md = res.md, Zc = z => oy + (G.nz - 1 - (z - G.z0) / G.res + .5) * G.res * s;
  ctx.font = 'bold 11px sans-serif'; ctx.lineWidth = 1.2; ctx.setLineDash([5, 3]); ctx.strokeStyle = '#162327'; ctx.fillStyle = '#162327';
  for (const sec of sectionDefs(md)) { const y = Zc(md.zOfU(sec.u)); ctx.beginPath(); ctx.moveTo(4, y); ctx.lineTo(W - 4, y); ctx.stroke(); ctx.fillText(sec.short, 6, y - 3); }
  ctx.setLineDash([]);
  return { scale: s, ox, oy, toGrid: (px, py) => ({ x: G.x0 + (px - ox) / s, z: G.z0 + (G.nz * G.res) - (py - oy) / s }) };
}
export const sectionDefs = md => [{ id: 'heel', name: 'Heel section', short: 'HEEL', u: .12 }, { id: 'arch', name: 'Arch section', short: 'ARCH', u: md.archU }, { id: 'met', name: 'Met section', short: 'MET', u: md.ballU - .03 }];
export function sectionData(res, u) {
  const G = res.grid, md = res.md, z = md.zOfU(u), j = clamp(Math.round((z - G.z0) / G.res - .5), 0, G.nz - 1), pts = [];
  const { a, b, cz, x0, z0 } = res.placement;
  for (let i = 0; i < G.nx; i++) { const k = j * G.nx + i, h = G.raw[k], t = res.T[k], x = G.x0 + (i + .5) * G.res;
    const foot = isNaN(h) || h > 45 ? null : (isNaN(res.gap[k]) ? h + a + b * (x - x0) + cz * (z - z0) : res.gap[k] + t);
    pts.push({ x, foot, insole: isFinite(t) ? t : null, cls: res.cls[k], g: res.gap[k] }); }
  return { j, z, pts };
}
// cross-section: foot line (after soft-tissue + placement) against the insole line, medial side labelled
export function drawSection(canvas, res, sec) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, d = sectionData(res, sec.u), md = res.md; ctx.clearRect(0, 0, W, H);
  const pts = d.pts.filter(p => p.foot != null || p.insole != null); if (!pts.length) return;
  const xs = pts.map(p => p.x), ys = pts.flatMap(p => [p.foot, p.insole].filter(v => v != null));
  const xmn = Math.min(...xs) - 3, xmx = Math.max(...xs) + 3, ymn = Math.min(0, ...ys) - 1, ymx = Math.max(...ys, ymn + 20) + 3;
  const sx = (W - 40) / (xmx - xmn), sy = Math.min(sx * 2.2, (H - 34) / (ymx - ymn)), X = x => 20 + (md.medialX > 0 ? (xmx - x) : (x - xmn)) * sx, Y = y => H - 18 - (y - ymn) * sy;
  ctx.fillStyle = '#f7fafc'; ctx.fillRect(0, 0, W, H);
  // insole body
  ctx.beginPath(); let first = true; for (const p of pts) if (p.insole != null) { if (first) { ctx.moveTo(X(p.x), Y(0)); first = false; } ctx.lineTo(X(p.x), Y(p.insole)); }
  for (let q = pts.length - 1; q >= 0; q--) if (pts[q].insole != null) { ctx.lineTo(X(pts[q].x), Y(0)); break; }
  ctx.closePath(); ctx.fillStyle = 'rgba(0,153,255,.18)'; ctx.fill();
  // gap / pressure fill between the lines
  for (let q = 0; q < pts.length - 1; q++) { const p = pts[q], n = pts[q + 1]; if (p.foot == null || p.insole == null || n.foot == null || n.insole == null || !p.cls) continue;
    ctx.fillStyle = CONTACT_COLORS[p.cls] + '99'; ctx.beginPath(); ctx.moveTo(X(p.x), Y(p.foot)); ctx.lineTo(X(n.x), Y(n.foot)); ctx.lineTo(X(n.x), Y(n.insole)); ctx.lineTo(X(p.x), Y(p.insole)); ctx.closePath(); ctx.fill(); }
  const line = (key, col, w) => { ctx.beginPath(); let f = true; for (const p of pts) { if (p[key] == null) { f = true; continue; } if (f) { ctx.moveTo(X(p.x), Y(p[key])); f = false; } else ctx.lineTo(X(p.x), Y(p[key])); } ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); };
  line('insole', '#015ad8', 2.2); line('foot', '#c0392b', 2);
  ctx.font = 'bold 11px sans-serif'; ctx.fillStyle = '#162327'; ctx.fillText(sec.name, 8, 14); ctx.font = '10px sans-serif'; ctx.fillStyle = '#5b6b78';
  ctx.fillText('medial', 8, H - 4); ctx.fillText('lateral', W - 44, H - 4);
  ctx.fillStyle = '#c0392b'; ctx.fillText('— foot', W - 112, 14); ctx.fillStyle = '#015ad8'; ctx.fillText('— insole', W - 62, 14);
  // stats for the section
  const sc = pts.filter(p => p.cls && p.cls !== 'relief' && p.cls !== 'intended'); const ct = sc.filter(p => p.cls === 'contact').length;
  return { contactPct: sc.length ? Math.round(ct / sc.length * 100) : null, maxGap: sc.length ? +Math.max(...sc.map(p => p.g)).toFixed(1) : null };
}

// place an externally edited / imported insole STL (Z-up print frame) on the foot grid: rotate to y-up, then search dx, dz, yaw (and mirror)
export function registerImported(geoIn, md, { mirror = 'auto' } = {}) {
  const base = geoIn.clone(); base.rotateX(-Math.PI / 2); base.computeBoundingBox();
  const G = md.grid; let best = null;
  const footC = { x: (() => { const r = md.rowAt(md.zOfU(.5)); return (r.lo + r.hi) / 2; })(), z: (md.zHeel + md.zToe) / 2 };
  const tryOne = (geo, mir) => {
    geo.computeBoundingBox(); const bb = geo.boundingBox, cx = (bb.min.x + bb.max.x) / 2, czz = (bb.min.z + bb.max.z) / 2;
    // long axis along z; heel end = the end with the higher rim (heel cup)
    for (const flip of [0, 1]) for (const yaw of [-6, -3, 0, 3, 6]) for (const dz of [-8, -4, 0, 4, 8]) for (const dx of [-4, 0, 4]) {
      const M = new THREE.Matrix4().makeTranslation(footC.x + dx, -bb.min.y, footC.z + dz).multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(yaw) + flip * Math.PI)).multiply(new THREE.Matrix4().makeTranslation(-cx, 0, -czz));
      const sc = quickScore(geo, M, G); if (!best || sc.err < best.err) best = { err: sc.err, M, mir, flip, yaw, dx, dz, n: sc.n };
    }
  };
  if (mirror !== true) tryOne(base, false);
  if (mirror !== false) { const m = base.clone(); m.scale(-1, 1, 1); const I = m.index?.array; if (I) for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; } tryOne(m, true); }
  // local refinement: 1 mm / 0.5° hill-climb, then 0.5 mm / 0.25°
  const geoB = best.mir ? (() => { const m = base.clone(); m.scale(-1, 1, 1); return m; })() : base; geoB.computeBoundingBox();
  const bbB = geoB.boundingBox, cxB = (bbB.min.x + bbB.max.x) / 2, czB = (bbB.min.z + bbB.max.z) / 2;
  const mat = (dx, dz, yaw) => new THREE.Matrix4().makeTranslation(footC.x + dx, -bbB.min.y, footC.z + dz).multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(yaw) + best.flip * Math.PI)).multiply(new THREE.Matrix4().makeTranslation(-cxB, 0, -czB));
  for (const [sp, sy] of [[1, .5], [.5, .25]]) { let moved = true, guard = 0; while (moved && guard++ < 40) { moved = false;
    for (const [ddx, ddz, dy] of [[sp, 0, 0], [-sp, 0, 0], [0, sp, 0], [0, -sp, 0], [0, 0, sy], [0, 0, -sy]]) { const M = mat(best.dx + ddx, best.dz + ddz, best.yaw + dy), sc = quickScore(geoB, M, G); if (sc.err < best.err - 1e-4) { best = { ...best, err: sc.err, M, dx: best.dx + ddx, dz: best.dz + ddz, yaw: best.yaw + dy, n: sc.n }; moved = true; } } } }
  const out = (best.mir ? (() => { const m = base.clone(); m.scale(-1, 1, 1); return m; })() : base.clone()); out.applyMatrix4(best.M);
  return { geometry: out, info: { mirrored: best.mir, yawDeg: best.yaw + (best.flip ? 180 : 0), dx: best.dx, dz: best.dz, meanAbsMm: +best.err.toFixed(2), cells: best.n } };
}
function quickScore(geo, M, G) {
  const T = rasterTop(geo, { ...G, res: G.res }, M); let s = 0, n = 0, miss = 0;
  // v15.1: only the plantar surface below 12 mm (no scanner rim / side walls) and a small miss penalty – the old
  // 8x miss weight dragged imported insoles toward covering the rim and mis-registered them by ~2 mm
  const off = []; for (let k = 0; k < T.length; k++) { const h = G.raw[k]; if (isNaN(h) || h > 12) continue; if (!isFinite(T[k])) { miss++; continue; } off.push(T[k] - h); }
  if (off.length < 20) return { err: 1e9, n: 0 }; off.sort((p, q) => p - q); const med = off[off.length >> 1];
  for (const o of off) { s += Math.min(6, Math.abs(o - med)); n++; }
  return { err: s / n + miss / (n + miss) * 2, n };
}

// v15.1 exact placement of print-frame STLs: header tag written by app.js buildStl ("FIXIFOOT-FRAME1 side cx cz y0")
export function readStlFrame(buf) {
  try { const u = new Uint8Array(buf, 0, 80); let s = ''; for (const b of u) { if (!b) break; s += String.fromCharCode(b); }
    const m = s.match(/FIXIFOOT-FRAME1 ([LR]) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)/); return m ? { side: m[1], cx: +m[2], cz: +m[3], y0: +m[4] } : null; } catch { return null; }
}
export function placeByFrame(geoIn, f) {
  const g = geoIn.clone(); g.rotateX(-Math.PI / 2); g.computeBoundingBox(); const bb = g.boundingBox;
  g.translate(f.cx - (bb.min.x + bb.max.x) / 2, f.y0 - bb.min.y, f.cz - (bb.min.z + bb.max.z) / 2);
  return { geometry: g, info: { method: f.method || 'frame tag', mirrored: false, yawDeg: 0, dx: 0, dz: 0, meanAbsMm: 0 } };
}
// placement of an imported / engine insole: frame tag -> last exported frame of this order (same size ±2.5 mm) -> shape search
export function placeImported(geo, md, { buf = null, side = null, lastFrame = null, toApp = null, frame = null } = {}) {
  if (frame === 'scan' && toApp) { const g = geo.clone(); g.applyMatrix4(new THREE.Matrix4().fromArray(toApp)); return { geometry: g, info: { method: 'scan frame (exact)', mirrored: false, meanAbsMm: 0 } }; }
  if (frame === 'app') return { geometry: geo.clone(), info: { method: 'app frame (exact)', mirrored: false, meanAbsMm: 0 } };
  const tag = buf ? readStlFrame(buf) : null; if (tag && (!side || tag.side === side)) return placeByFrame(geo, { ...tag, method: 'STL frame tag (exact)' });
  if (lastFrame?.sizeMm) { geo.computeBoundingBox(); const s = geo.boundingBox.getSize(new THREE.Vector3()), ok = [s.x, s.y, s.z].every((v, i) => Math.abs(v - lastFrame.sizeMm[i]) < 2.5);
    if (ok) return placeByFrame(geo, { ...lastFrame, method: 'same frame as the exported STL (size match)' }); }
  const r = registerImported(geo, md); r.info.method = 'shape search (approximate – check the alignment)'; return r;
}

// v15.2 plain-language result for branch staff (numbers stay under Advanced)
export const plainVerdict = s => s >= 85 ? { cls: 'good', text: 'Good fit' } : s >= 70 ? { cls: 'check', text: 'Check the fit' } : { cls: 'bad', text: 'Poor fit – check the scan' };
export function plainWarnings(res) {
  const R = res.regions || {}, out = [], h = R.heel, a = R.arch, m = R.met;
  if (h?.cells && h.contact < 70) out.push({ level: 'bad', text: (h.press || 0) > 15 ? 'Heel pressing – check the scan' : 'Heel not touching – check the scan' });
  if (a?.cells) { if ((a.press || 0) > 20) out.push({ level: 'warn', text: 'Arch too high – may press' }); else if (a.contact < 60) out.push({ level: (a.far || 0) > 25 ? 'bad' : 'warn', text: 'Arch gap – check the scan' }); }
  if (m?.cells && m.contact < 60) out.push({ level: 'warn', text: (m.press || 0) > 20 ? 'Ball of foot pressing' : 'Gap under the ball of the foot' });
  return out;
}
