// Fixifoot v16.0 – real foot-to-insole gap (mm) for the Fit & Validate studio.
// Pure functions (no three.js), so they run in a web worker or on the main thread.
// Frame: display frame, Y-up (insole top faces +y), heel at max z, toes at min z, mm.
// gap = distance from every foot-scan vertex to the nearest point of the insole surface (spatial-hash of insole triangles),
// negative when the foot point is below the insole top (pressing in). Engine classes (2 planned support, 5 pressing) refine the colour.
export const BANDS = [
  { key: 'perfect', label: 'Target Fit / Support', range: '(0.0 – 0.5 mm)', color: '#22C55E', pdf: [34, 197, 94] },
  { key: 'close', label: 'Gap / Clearance', range: '(0.5 – 1.0 mm)', color: '#0EA5E9', pdf: [14, 165, 233] },
  { key: 'small', label: 'Deviation / Review', range: '(1.0 – 1.5 mm)', color: '#FACC15', pdf: [250, 204, 21] },
  { key: 'check', label: 'Surface Intersection', range: '(> 1.5 mm)', color: '#EF4444', pdf: [239, 68, 68] }];
export const bandOfGap = d => { const a = Math.abs(d); return a <= 0.5 ? 0 : a <= 1.0 ? 1 : a <= 1.5 ? 2 : 3; };
// band per foot vertex: class 2 (planned support) -> perfect contact, class 5 (pressing beyond plan) -> needs a check
export function bandOf(d, cls) { if (cls === 5) return 3; if (cls === 2) return 0; if (!isFinite(d)) return -1; return d < 0 ? 0 : bandOfGap(d); } // below the insole top but not "pressing beyond plan" = the planned soft-tissue squeeze -> contact
export const ZONES = [['heel', 'Heel', 0, 0.2], ['arch', 'Arch', 0.2, 0.42], ['midfoot', 'Midfoot', 0.42, 0.6], ['forefoot', 'Forefoot', 0.6, 0.82], ['toes', 'Toes', 0.82, 1.01]];

function closestSq(px, py, pz, T, o) { // squared distance point -> triangle (Ericson, Real-Time Collision Detection 5.1.5)
  const ax = T[o], ay = T[o + 1], az = T[o + 2], bx = T[o + 3], by = T[o + 4], bz = T[o + 5], cx = T[o + 6], cy = T[o + 7], cz = T[o + 8];
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz; let qx, qy, qz;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; }
  else { const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; }
    else { const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + v * abx; qy = ay + v * aby; qz = az + v * abz; }
      else { const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; }
        else { const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + w * acx; qy = ay + w * acy; qz = az + w * acz; }
          else { const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); qx = bx + w * (cx - bx); qy = by + w * (cy - by); qz = bz + w * (cz - bz); }
            else { const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w; } } } } } }
  const dx = px - qx, dy = py - qy, dz = pz - qz; return dx * dx + dy * dy + dz * dz;
}
// top surface height field of the insole (max y of up-facing triangles) on a res-mm grid in x/z
export function heightField(T, res = 1) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < T.length; i += 3) { const x = T[i], z = T[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  x0 -= 1; z0 -= 1; const nx = Math.ceil((x1 + 1 - x0) / res) + 1, nz = Math.ceil((z1 + 1 - z0) / res) + 1, H = new Float32Array(nx * nz).fill(-Infinity);
  for (let o = 0; o < T.length; o += 9) {
    const ax = T[o], ay = T[o + 1], az = T[o + 2], bx = T[o + 3], by = T[o + 4], bz = T[o + 5], cx = T[o + 6], cy = T[o + 7], cz = T[o + 8];
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az); // y of (b-a)x(c-a), sign-agnostic below
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(den) < 1e-9) continue;
    const nl = Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), ny, (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)); if (nl < 1e-9) continue;
    // keep only triangles that face up (normal y > 0.25 of length) with either winding: test against the steepness only
    if (Math.abs(ny) / nl < 0.25) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / res)), i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / res));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / res)), j1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz, cz) - z0) / res));
    for (let j = j0; j <= j1; j++) { const z = z0 + j * res; for (let i = i0; i <= i1; i++) { const x = x0 + i * res;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den, l3 = 1 - l1 - l2;
      if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue; const y = l1 * ay + l2 * by + l3 * cy, k = j * nx + i; if (y > H[k]) H[k] = y; } }
  }
  return { x0, z0, res, nx, nz, H };
}
export const hAt = (HF, x, z) => { const i = Math.round((x - HF.x0) / HF.res), j = Math.round((z - HF.z0) / HF.res); if (i < 0 || j < 0 || i >= HF.nx || j >= HF.nz) return -Infinity; return HF.H[j * HF.nx + i]; };

// foot: Float32Array xyz per triangle corner (non-indexed); ins: same for the insole. classes: optional Uint8Array per foot corner.
export function computeGap(foot, ins, classes = null, { cell = 3, maxD = 8, coverMm = 0 } = {}) {
  // coverMm: top cover the engine adds on the printed insole (the shared-frame foot rests that much above the STL top). The foot touches the cover, so it is subtracted.
  const t0 = Date.now(), nT = ins.length / 9;
  // spatial hash of insole triangles
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < ins.length; i += 3) { const x = ins[i], y = ins[i + 1], z = ins[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  x0 -= maxD; y0 -= maxD; z0 -= maxD;
  const NX = Math.ceil((x1 + maxD - x0) / cell) + 1, NY = Math.ceil((y1 + maxD - y0) / cell) + 1, NZ = Math.ceil((z1 + maxD - z0) / cell) + 1, NC = NX * NY * NZ;
  const cnt = new Uint32Array(NC + 1);
  const range = (o, fn) => { const T = ins; const ia = Math.floor((Math.min(T[o], T[o + 3], T[o + 6]) - x0) / cell), ib = Math.floor((Math.max(T[o], T[o + 3], T[o + 6]) - x0) / cell);
    const ja = Math.floor((Math.min(T[o + 1], T[o + 4], T[o + 7]) - y0) / cell), jb = Math.floor((Math.max(T[o + 1], T[o + 4], T[o + 7]) - y0) / cell);
    const ka = Math.floor((Math.min(T[o + 2], T[o + 5], T[o + 8]) - z0) / cell), kb = Math.floor((Math.max(T[o + 2], T[o + 5], T[o + 8]) - z0) / cell);
    for (let k = ka; k <= kb; k++) for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) fn((k * NY + j) * NX + i); };
  for (let t = 0; t < nT; t++) range(t * 9, c => cnt[c + 1]++);
  for (let c = 0; c < NC; c++) cnt[c + 1] += cnt[c];
  const fillAt = cnt.slice(0, NC), list = new Uint32Array(cnt[NC]);
  for (let t = 0; t < nT; t++) range(t * 9, c => { list[fillAt[c]++] = t; });
  const HF = heightField(ins, 1);
  // unique foot vertices
  const nC = foot.length / 3, uidx = new Int32Array(nC), map = new Map(), U = [];
  for (let i = 0; i < nC; i++) { const k = Math.round(foot[3 * i] * 200) + ',' + Math.round(foot[3 * i + 1] * 200) + ',' + Math.round(foot[3 * i + 2] * 200); let u = map.get(k); if (u === undefined) { u = U.length / 3; map.set(k, u); U.push(foot[3 * i], foot[3 * i + 1], foot[3 * i + 2]); } uidx[i] = u; }
  const nU = U.length / 3, gapU = new Float32Array(nU), stamp = new Uint32Array(nT); let tag = 0;
  for (let u = 0; u < nU; u++) {
    const px = U[3 * u], py = U[3 * u + 1], pz = U[3 * u + 2]; let best = Infinity;
    const ci = Math.floor((px - x0) / cell), cj = Math.floor((py - y0) / cell), ck = Math.floor((pz - z0) / cell);
    for (let r = 0; r <= Math.ceil(maxD / cell); r++) {
      if (r > 0 && Math.sqrt(best) <= (r - 1) * cell) break; tag++;
      for (let k = ck - r; k <= ck + r; k++) { if (k < 0 || k >= NZ) continue; for (let j = cj - r; j <= cj + r; j++) { if (j < 0 || j >= NY) continue; for (let i = ci - r; i <= ci + r; i++) { if (i < 0 || i >= NX) continue;
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj), Math.abs(k - ck)) !== r) continue; // shell only
        const c = (k * NY + j) * NX + i; for (let q = cnt[c]; q < cnt[c + 1]; q++) { const t = list[q]; if (stamp[t] === tag) continue; stamp[t] = tag; const d = closestSq(px, py, pz, ins, t * 9); if (d < best) best = d; } } } }
    }
    let d = Math.sqrt(best); if (!isFinite(d) || d > maxD) d = maxD; // capped: "more than maxD"
    const top = hAt(HF, px, pz); if (isFinite(top) && py < top - 0.05) d = -d; gapU[u] = d - coverMm;
  }
  let touchU = 0; for (let u = 0; u < nU; u++) if (gapU[u] <= 0.5 && isFinite(hAt(HF, U[3 * u], U[3 * u + 2]))) touchU++; // touching scan points
  // per corner: gap, mask (over the insole footprint, not engine class 0), band
  const gap = new Float32Array(nC), band = new Int8Array(nC); let zmin = Infinity, zmax = -Infinity;
  const inside = new Uint8Array(nC);
  for (let i = 0; i < nC; i++) { gap[i] = gapU[uidx[i]]; const x = foot[3 * i], z = foot[3 * i + 2]; const top = hAt(HF, x, z);
    const ok = isFinite(top) && (!classes || classes[i] !== 0); inside[i] = ok ? 1 : 0; band[i] = ok ? bandOf(gap[i], classes ? classes[i] : -1) : -1;
    if (ok) { if (z < zmin) zmin = z; if (z > zmax) zmax = z; } }
  return { gap, band, inside, zmin, zmax, HF, ms: Date.now() - t0, nUnique: nU, hasClasses: !!classes, coverMm, touchU };
}
// area-weighted metrics + callouts + recommendations from a computeGap result
// medial side of the foot in the display frame: the arch (midfoot) of the plantar scan sits higher on the medial side
export function medialSign(foot, G) {
  const L = Math.max(1, G.zmax - G.zmin); let x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < G.inside.length; i++) if (G.inside[i]) { const x = foot[3 * i]; if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const cx = (x0 + x1) / 2; let yl = 0, nl = 0, yr = 0, nr = 0;
  for (let i = 0; i < G.inside.length; i++) { if (!G.inside[i]) continue; const f = (G.zmax - foot[3 * i + 2]) / L; if (f < 0.3 || f > 0.6) continue; const x = foot[3 * i], y = foot[3 * i + 1]; if (x < cx) { yl += y; nl++; } else { yr += y; nr++; } }
  return { sign: (nr ? yr / nr : 0) > (nl ? yl / nl : 0) ? 1 : -1, cx }; // +1 = medial is +x
}
// key measurements straight from the plantar scan (mm): length, forefoot / midfoot / heel width, medial arch height
export function measure(foot, G, med) {
  const L = Math.max(1, G.zmax - G.zmin), band = (a, b) => { let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < G.inside.length; i++) { const f = (G.zmax - foot[3 * i + 2]) / L; if (f < a || f > b) continue; const x = foot[3 * i]; if (x < x0) x0 = x; if (x > x1) x1 = x; } return isFinite(x1 - x0) ? Math.round((x1 - x0) * 10) / 10 : null; };
  let y0 = Infinity, ya = -Infinity; for (let i = 0; i < G.inside.length; i++) { const y = foot[3 * i + 1]; if (y < y0) y0 = y; }
  for (let i = 0; i < G.inside.length; i++) { const f = (G.zmax - foot[3 * i + 2]) / L; if (f < 0.3 || f > 0.6) continue; if (Math.sign((foot[3 * i] - med.cx) * med.sign) !== 1) continue; const y = foot[3 * i + 1]; if (y > ya) ya = y; }
  return { length: Math.round(L * 10) / 10, forefoot: band(0.66, 0.76), midfoot: band(0.42, 0.52), heel: band(0.08, 0.18), arch: isFinite(ya - y0) ? Math.round((ya - y0) * 10) / 10 : null };
}
// support zones along the foot (fraction of length from the heel) and the four callout spots of the 3D view
export const SUPPORT_ZONES = [['heel', 'Heel', 0, 0.2], ['arch', 'Arch', 0.2, 0.42], ['midfoot', 'Midfoot', 0.42, 0.6], ['forefoot', 'Forefoot', 0.6, 0.82], ['toes', 'Toes', 0.82, 1.01]];
export const CALL_ZONES = [['heel', 'Heel', 0, 0.2, 0], ['latArch', 'Lateral Arch', 0.3, 0.6, -1], ['medArch', 'Medial Arch', 0.3, 0.6, 1], ['met', 'Metatarsal', 0.62, 0.8, 0], ['toes', 'Toes', 0.84, 1.01, 0]];
// area-weighted metrics + callouts + recommendations from a computeGap result
export function fitMetrics(foot, G, classes = null) {
  const nC = foot.length / 3, L = Math.max(1, G.zmax - G.zmin), bandA = [0, 0, 0, 0], med = medialSign(foot, G);
  const mk = () => ({ a: 0, ok1: 0, red: 0, gs: 0, gn: 0, sx: 0, sy: 0, sz: 0 });
  const zone = Object.fromEntries(SUPPORT_ZONES.map(z => [z[0], mk()])), call = Object.fromEntries(CALL_ZONES.map(z => [z[0], mk()]));
  let tot = 0, planned = 0, press = 0, touchPts = 0; const gl = [];
  for (let i = 0; i < nC; i++) if (G.inside[i] && G.band[i] === 0) touchPts++;
  const add = (zz, a, b, g, ax, ay, az) => { zz.a += a; if (b <= 1) zz.ok1 += a; if (b === 3) zz.red += a; zz.gs += g * a; zz.gn += a; zz.sx += ax * a; zz.sy += ay * a; zz.sz += az * a; };
  for (let t = 0; t < nC; t += 3) {
    let ins = 0; const bsum = [0, 0, 0, 0]; for (let q = 0; q < 3; q++) if (G.inside[t + q] && G.band[t + q] >= 0) { ins++; bsum[G.band[t + q]]++; } if (ins < 2) continue;
    const o = 3 * t, ax = foot[o], az = foot[o + 2], bx = foot[o + 3], bz = foot[o + 5], cx = foot[o + 6], cz = foot[o + 8];
    const a = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2; if (!(a > 0)) continue; // plan-view area (mm²)
    let b = 0; for (let q = 1; q < 4; q++) if (bsum[q] > bsum[b]) b = q; bandA[b] += a; tot += a;
    if (classes) { if (classes[t] === 2) planned += a; if (classes[t] === 5) press += a; }
    const xc = (ax + bx + cx) / 3, yc = (foot[o + 1] + foot[o + 4] + foot[o + 7]) / 3, zc = (az + bz + cz) / 3, f = (G.zmax - zc) / L;
    const g = (G.gap[t] + G.gap[t + 1] + G.gap[t + 2]) / 3; // signed distance after the cover layer; negative = compression
    const Z = SUPPORT_ZONES.find(z => f >= z[2] && f < z[3]); if (Z) add(zone[Z[0]], a, b, g, xc, yc, zc); if (f < 0.82) gl.push(g);
    const side = Math.sign((xc - med.cx) * med.sign) || 1; // +1 medial, -1 lateral
    for (const C of CALL_ZONES) if (f >= C[2] && f < C[3] && (!C[4] || C[4] === side)) add(call[C[0]], a, b, g, xc, yc, zc);
  }
  const pct = v => tot ? Math.round(v / tot * 1000) / 10 : 0, r1 = v => Math.round(v * 10) / 10;
  const bands = bandA.map(pct), fitMatch = tot ? Math.round((bandA[0] + bandA[1]) / tot * 1000) / 10 : null;
  const rows = (defs, src) => defs.map(([k, name]) => { const z = src[k]; if (!z.gn) return null; const rawMm = z.gs / z.gn, mm = Number.isFinite(rawMm) ? rawMm : null; return { key: k, name, mm: mm == null ? null : (r1(mm) || 0), band: mm == null ? -1 : bandOfGap(mm), okPct: Math.round(z.ok1 / z.a * 100), redPct: Math.round(z.red / z.a * 100), pos: [z.sx / z.gn, z.sy / z.gn, z.sz / z.gn] }; }).filter(Boolean);
  const zones = rows(SUPPORT_ZONES, zone), callouts = rows(CALL_ZONES, call);
  const sup = ['heel', 'arch', 'midfoot', 'forefoot'].reduce((s, k) => [s[0] + zone[k].ok1, s[1] + zone[k].a], [0, 0]);
  gl.sort((p, q) => p - q); const q = p => gl.length ? r1(gl[Math.min(gl.length - 1, Math.floor(p * gl.length))]) : null;
  const gapAvg = gl.length ? r1(gl.reduce((s, v) => s + v, 0) / gl.length) : null;
  return { gapAvg, gapMax: q(0.99), gapLo: q(0.1), gapHi: q(0.95), intersectCm2: Math.round(press / 10) / 10, size: measure(foot, G, med), fitMatch, contact: bands[0], bands, support: sup[1] ? r1(sup[0] / sup[1] * 100) : 0, planned: pct(planned), pressing: pct(press), areaCm2: Math.round(tot / 100), contactCm2: Math.round(bandA[0] / 100), touchPts: G.touchU ?? touchPts, medial: med.sign, zones, callouts, recs: recommendations(fitMatch, bands, zones, pct(press)) };
}
export function verdictOf(fm) { return fm >= 90 ? { cls: 'good', text: 'Optimal fit' } : fm >= 75 ? { cls: 'good', text: 'Good fit' } : fm >= 55 ? { cls: 'check', text: 'Fair fit – quick check' } : { cls: 'bad', text: 'Needs a check' }; }
export function recommendations(fm, bands, zones, press) {
  const z = k => zones.find(c => c.key === k), out = [], v = verdictOf(fm);
  out.push({ ok: v.cls === 'good', k: 'Fit', t: v.cls === 'good' ? 'Optimal' : v.text });
  const heel = z('heel'), arch = z('arch'), fore = z('forefoot'), toes = z('toes');
  if (arch) out.push(arch.okPct >= 60 ? { ok: true, k: 'Arch Support', t: 'Correct' } : { ok: false, k: 'Arch Support', t: 'Gap under the arch' });
  if (heel) out.push(heel.okPct >= 70 ? { ok: true, k: 'Heel', t: 'Well cupped' } : { ok: false, k: 'Heel', t: 'Small gap at the heel' });
  if (fore && fore.okPct < 60) out.push({ ok: false, k: 'Forefoot', t: 'Some gap under the ball of the foot' });
  if (toes && toes.mm > 3) out.push({ ok: false, k: 'Toes', t: 'Large gap under the toes – check the scan' });
  if (press > 3) out.push({ ok: false, k: 'Firm spots', t: 'A few firm spots – staff check suggested' });
  return out;
}
// plan-view grid (rows heel->toe, columns across): majority band per cell ('.' none, '0'..'3') + average signed gap per cell
export function bandGrid(foot, G, nx = 26, nz = 60) {
  let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < G.inside.length; i++) if (G.inside[i]) { const x = foot[3 * i]; if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const W = x1 - x0, L = G.zmax - G.zmin, votes = new Uint16Array(nx * nz * 4), gs = new Float32Array(nx * nz), gn = new Uint16Array(nx * nz);
  for (let i = 0; i < G.band.length; i++) { const b = G.band[i]; if (b < 0) continue; const ii = Math.min(nx - 1, Math.floor((foot[3 * i] - x0) / W * nx)), jj = Math.min(nz - 1, Math.floor((G.zmax - foot[3 * i + 2]) / L * nz)); const k = jj * nx + ii; votes[k * 4 + b]++; gs[k] += b === 0 ? Math.min(0, G.gap[i]) : G.gap[i]; gn[k]++; }
  let codes = ''; const gaps = []; for (let k = 0; k < nx * nz; k++) { let best = -1, bv = 0; for (let b = 0; b < 4; b++) if (votes[k * 4 + b] > bv) { bv = votes[k * 4 + b]; best = b; } codes += best < 0 ? '.' : String(best); gaps.push(gn[k] ? Math.round(gs[k] / gn[k] * 100) / 100 : null); }
  return { nx, nz, codes, gaps, widthMm: Math.round(W), lengthMm: Math.round(L), cellMm2: (W / nx) * (L / nz) };
}
// SIMULATED standing load (not measured): half the body weight on each foot, shared over the sole in proportion to how firmly
// each cell touches the insole (pressed in > touching > small gap; cells more than 3 mm away carry nothing). Output kPa per cell.
export function loadSim(grid, weightKg) {
  const w = +weightKg; if (!grid?.gaps || !(w > 0)) return null;
  const N = grid.nx * grid.nz, wt = new Float32Array(N); let sum = 0;
  for (let k = 0; k < N; k++) { const g = grid.gaps[k]; if (g == null) continue; const s = g <= 0 ? 1 + Math.min(2, -g) * 0.35 : g < 3 ? Math.exp(-g / 0.6) : 0; wt[k] = s; sum += s * grid.cellMm2; }
  if (!sum) return null;
  const F = w * 9.81 / 2, kpa = new Float32Array(N).fill(NaN); let peak = 0, loaded = 0, ps = 0, heel = 0, fore = 0;
  for (let k = 0; k < N; k++) { if (grid.gaps[k] == null) continue; const p = F * wt[k] / sum * 1000; kpa[k] = p; if (wt[k] > 0) { loaded += grid.cellMm2; ps += p * grid.cellMm2; if (p > peak) peak = p; const j = Math.floor(k / grid.nx) / grid.nz; if (j < 0.4) heel += p * grid.cellMm2; else if (j >= 0.6) fore += p * grid.cellMm2; } }
  const mean = ps / loaded; let even = 0; for (let k = 0; k < N; k++) if (wt[k] > 0 && kpa[k] <= mean * 1.5) even += grid.cellMm2;
  const tot = heel + fore || 1;
  return { kpa, peak: Math.round(peak), mean: Math.round(mean), balance: Math.round(even / loaded * 100), heelPct: Math.round(heel / tot * 100), forePct: Math.round(fore / tot * 100), loadedCm2: Math.round(loaded / 100), weightKg: w };
}
// cross-section at fraction f (0 heel -> 1 toes): foot points (x, y) near the plane, insole top profile, median gap
export function section(foot, G, f) { const cv = G.coverMm || 0;
  const zc = G.zmax - f * (G.zmax - G.zmin), pts = [], gaps = [];
  for (let i = 0; i < G.inside.length; i++) { const z = foot[3 * i + 2]; if (Math.abs(z - zc) > 1.2) continue; pts.push([foot[3 * i], foot[3 * i + 1], G.band[i]]); if (G.inside[i] && Number.isFinite(G.gap[i])) gaps.push(G.gap[i]); }
  const HF = G.HF, j = Math.round((zc - HF.z0) / HF.res), prof = [];
  if (j >= 0 && j < HF.nz) for (let i = 0; i < HF.nx; i++) { const y = HF.H[j * HF.nx + i]; if (isFinite(y)) prof.push([HF.x0 + i * HF.res, y + cv]); }
  let m = null; if (gaps.length) { m = 0; for (const v of gaps) m += v; m /= gaps.length; } // average gap across the section
  return { z: zc, pts, prof, mm: m == null ? null : Math.round(m * 10) / 10, band: m == null ? -1 : bandOfGap(m) };
}
// top cover from an engine response (mm): rxUsed/suggestedRx top_cover_mm, else the "+1.5 mm top cover" note of the shared frame
export function coverOf(r) { if (!r) return 0; const v = r.rxUsed?.top_cover_mm ?? r.suggestedRx?.top_cover_mm; if (v != null && isFinite(+v)) return +v; const m = /\+\s*([\d.]+)\s*mm top cover/i.exec(r.aligned?.frameNote || ''); return m ? +m[1] : 0; }
