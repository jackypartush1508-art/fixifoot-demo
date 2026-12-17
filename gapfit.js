// Fixifoot v16.0 – real foot-to-insole gap (mm) for the Fit & Validate studio.
// Pure functions (no three.js), so they run in a web worker or on the main thread.
// Frame: display frame, Y-up (insole top faces +y), heel at max z, toes at min z, mm.
// gap = distance from every foot-scan vertex to the nearest point of the insole surface (spatial-hash of insole triangles),
// negative when the foot point is below the insole top (pressing in). Engine classes (2 planned support, 5 pressing) refine the colour.
export const BANDS = [
  { key: 'perfect', label: 'Perfect contact', range: '0–0.5 mm', color: '#1fe08f', pdf: [31, 190, 120] },
  { key: 'close', label: 'Close fit', range: '0.5–1.0 mm', color: '#3aa0ff', pdf: [40, 140, 230] },
  { key: 'small', label: 'Small gap', range: '1.0–1.5 mm', color: '#ffd23f', pdf: [235, 185, 20] },
  { key: 'check', label: 'Needs a check', range: 'over 1.5 mm', color: '#ff4d5e', pdf: [225, 60, 75] }];
export const bandOfGap = d => { const a = Math.abs(d); return a <= 0.5 ? 0 : a <= 1.0 ? 1 : a <= 1.5 ? 2 : 3; };
// band per foot vertex: class 2 (planned support) -> perfect contact, class 5 (pressing beyond plan) -> needs a check
export function bandOf(d, cls) { if (cls === 5) return 3; if (cls === 2) return 0; if (!isFinite(d)) return -1; return d < 0 ? 0 : bandOfGap(d); } // below the insole top but not "pressing beyond plan" = the planned soft-tissue squeeze -> contact
export const ZONES = [['heel', 'Heel', 0, 0.22], ['arch', 'Arch', 0.22, 0.58], ['ball', 'Ball of foot', 0.58, 0.8], ['toes', 'Toes', 0.8, 1.01]];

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
  // per corner: gap, mask (over the insole footprint, not engine class 0), band
  const gap = new Float32Array(nC), band = new Int8Array(nC); let zmin = Infinity, zmax = -Infinity;
  const inside = new Uint8Array(nC);
  for (let i = 0; i < nC; i++) { gap[i] = gapU[uidx[i]]; const x = foot[3 * i], z = foot[3 * i + 2]; const top = hAt(HF, x, z);
    const ok = isFinite(top) && (!classes || classes[i] !== 0); inside[i] = ok ? 1 : 0; band[i] = ok ? bandOf(gap[i], classes ? classes[i] : -1) : -1;
    if (ok) { if (z < zmin) zmin = z; if (z > zmax) zmax = z; } }
  return { gap, band, inside, zmin, zmax, HF, ms: Date.now() - t0, nUnique: nU, hasClasses: !!classes, coverMm };
}
// area-weighted metrics + callouts + recommendations from a computeGap result
export function fitMetrics(foot, G, classes = null) {
  const nC = foot.length / 3, L = Math.max(1, G.zmax - G.zmin), bandA = [0, 0, 0, 0];
  const zone = {}; for (const [k] of ZONES) zone[k] = { a: 0, ok1: 0, gaps: [], sx: 0, sy: 0, sz: 0, n: 0, red: 0 };
  let tot = 0, planned = 0, press = 0;
  for (let t = 0; t < nC; t += 3) {
    let ins = 0, bsum = [0, 0, 0, 0]; for (let q = 0; q < 3; q++) if (G.inside[t + q] && G.band[t + q] >= 0) { ins++; bsum[G.band[t + q]]++; } if (ins < 2) continue;
    const o = 3 * t, ax = foot[o], az = foot[o + 2], bx = foot[o + 3], bz = foot[o + 5], cx = foot[o + 6], cz = foot[o + 8];
    const a = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2; if (!(a > 0)) continue; // plan-view area
    let b = 0; for (let q = 1; q < 4; q++) if (bsum[q] > bsum[b]) b = q; bandA[b] += a; tot += a;
    if (classes) { if (classes[t] === 2) planned += a; if (classes[t] === 5) press += a; }
    const zc = (az + bz + cz) / 3, f = (G.zmax - zc) / L, Z = ZONES.find(z => f >= z[2] && f < z[3]); if (!Z) continue; const zz = zone[Z[0]];
    zz.a += a; if (b <= 1) zz.ok1 += a; if (b === 3) zz.red += a;
    const g = (G.gap[t] + G.gap[t + 1] + G.gap[t + 2]) / 3; /* signed; pressed in (planned squeeze) counts as 0 mm */ zz.gaps.push(classes && classes[t] === 2 ? 0 : Math.max(0, g));
    zz.sx += (ax + bx + cx) / 3 * a; zz.sy += (foot[o + 1] + foot[o + 4] + foot[o + 7]) / 3 * a; zz.sz += zc * a; zz.n += a;
  }
  const pct = v => tot ? Math.round(v / tot * 1000) / 10 : 0;
  const bands = bandA.map(pct), fitMatch = Math.round((bandA[0] + bandA[1]) / (tot || 1) * 1000) / 10;
  const sup = ['heel', 'arch', 'ball'].reduce((s, k) => [s[0] + zone[k].ok1, s[1] + zone[k].a], [0, 0]);
  const med = a => { if (!a.length) return null; let s = 0; for (const v of a) s += v; return s / a.length; }; // average gap (pressing counts as 0)
  const callouts = ZONES.map(([k, name]) => { const z = zone[k]; if (!z.n) return null; const m = med(z.gaps); return { key: k, name, mm: Math.round(m * 10) / 10, band: bandOfGap(m), okPct: Math.round(z.ok1 / z.a * 100), redPct: Math.round(z.red / z.a * 100), pos: [z.sx / z.n, z.sy / z.n, z.sz / z.n] }; }).filter(Boolean);
  return { fitMatch, contact: bands[0], bands, support: sup[1] ? Math.round(sup[0] / sup[1] * 1000) / 10 : 0, planned: pct(planned), pressing: pct(press), areaCm2: Math.round(tot / 100), callouts, recs: recommendations(fitMatch, bands, callouts, pct(press)) };
}
export function verdictOf(fm) { return fm >= 90 ? { cls: 'good', text: 'Excellent fit' } : fm >= 75 ? { cls: 'good', text: 'Good fit' } : fm >= 55 ? { cls: 'check', text: 'Fair fit – quick check' } : { cls: 'bad', text: 'Needs a check' }; }
export function recommendations(fm, bands, callouts, press) {
  const z = k => callouts.find(c => c.key === k), out = [], v = verdictOf(fm);
  out.push({ ok: v.cls === 'good', k: 'Fit', t: v.text });
  const heel = z('heel'), arch = z('arch'), ball = z('ball');
  if (heel) out.push(heel.okPct >= 70 ? { ok: true, k: 'Heel', t: 'Well cupped' } : { ok: false, k: 'Heel', t: 'Small gap at the heel – check the heel cup' });
  if (arch) out.push(arch.okPct >= 60 ? { ok: true, k: 'Arch support', t: 'Touching the arch' } : { ok: false, k: 'Arch support', t: 'Gap under the arch – check before printing' });
  if (ball) out.push(ball.okPct >= 60 ? { ok: true, k: 'Ball of foot', t: 'Even contact' } : { ok: false, k: 'Ball of foot', t: 'Some gap under the ball of the foot' });
  const toes = z('toes'); if (toes) out.push(toes.mm <= 3 ? { ok: true, k: 'Toes', t: toes.okPct >= 60 ? 'Comfortable contact' : 'A little free space – normal, gives the toes room' } : { ok: false, k: 'Toes', t: 'Large gap under the toes – check the scan' });
  if (press > 3) out.push({ ok: false, k: 'Firm spots', t: 'A few firm spots – a staff check is suggested' });
  const need = out.some(x => !x.ok && x.k !== 'Fit') || v.cls === 'bad';
  out.push({ ok: !need, k: 'Adjustments', t: need ? 'Suggested – see the notes above' : 'Not needed' });
  return out;
}
// small plan-view band grid for the PDF / 2D maps: rows heel->toe, cols medial-agnostic x (min->max). Returns { nx, nz, codes } codes: '.' none, '0'..'3'
export function bandGrid(foot, G, nx = 26, nz = 60) {
  let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < G.inside.length; i++) if (G.inside[i]) { const x = foot[3 * i]; if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const W = x1 - x0, L = G.zmax - G.zmin, votes = new Uint16Array(nx * nz * 4);
  for (let i = 0; i < G.band.length; i++) { const b = G.band[i]; if (b < 0) continue; const ii = Math.min(nx - 1, Math.floor((foot[3 * i] - x0) / W * nx)), jj = Math.min(nz - 1, Math.floor((G.zmax - foot[3 * i + 2]) / L * nz)); votes[(jj * nx + ii) * 4 + b]++; }
  let codes = ''; for (let k = 0; k < nx * nz; k++) { let best = -1, bv = 0; for (let b = 0; b < 4; b++) if (votes[k * 4 + b] > bv) { bv = votes[k * 4 + b]; best = b; } codes += best < 0 ? '.' : String(best); }
  return { nx, nz, codes, widthMm: Math.round(W), lengthMm: Math.round(L) };
}
// cross-section at fraction f (0 heel -> 1 toes): foot points (x, y) near the plane, insole top profile, median gap
export function section(foot, G, f) { const cv = G.coverMm || 0;
  const zc = G.zmax - f * (G.zmax - G.zmin), pts = [], gaps = [];
  for (let i = 0; i < G.inside.length; i++) { const z = foot[3 * i + 2]; if (Math.abs(z - zc) > 1.2) continue; pts.push([foot[3 * i], foot[3 * i + 1], G.band[i]]); if (G.inside[i]) gaps.push(Math.max(0, G.gap[i])); }
  const HF = G.HF, j = Math.round((zc - HF.z0) / HF.res), prof = [];
  if (j >= 0 && j < HF.nz) for (let i = 0; i < HF.nx; i++) { const y = HF.H[j * HF.nx + i]; if (isFinite(y)) prof.push([HF.x0 + i * HF.res, y + cv]); }
  let m = null; if (gaps.length) { m = 0; for (const v of gaps) m += v; m /= gaps.length; } // average gap across the section
  return { z: zc, pts, prof, mm: m == null ? null : Math.round(m * 10) / 10, band: m == null ? -1 : bandOfGap(m) };
}
// top cover from an engine response (mm): rxUsed/suggestedRx top_cover_mm, else the "+1.5 mm top cover" note of the shared frame
export function coverOf(r) { if (!r) return 0; const v = r.rxUsed?.top_cover_mm ?? r.suggestedRx?.top_cover_mm; if (v != null && isFinite(+v)) return +v; const m = /\+\s*([\d.]+)\s*mm top cover/i.exec(r.aligned?.frameNote || ''); return m ? +m[1] : 0; }
