// Fixifoot v16.0 – runs the gap computation off the main thread
import { computeGap, fitMetrics, bandGrid } from './gapfit.js';
self.onmessage = e => { const { id, foot, ins, classes, coverMm } = e.data; try { const G = computeGap(foot, ins, classes, { coverMm: coverMm || 0 }); const m = fitMetrics(foot, G, classes); const grid = bandGrid(foot, G);
  self.postMessage({ id, ok: true, G: { gap: G.gap, band: G.band, inside: G.inside, zmin: G.zmin, zmax: G.zmax, HF: G.HF, ms: G.ms, nUnique: G.nUnique, hasClasses: G.hasClasses, coverMm: G.coverMm, touchU: G.touchU }, m, grid }); } catch (er) { self.postMessage({ id, ok: false, error: String(er && er.message || er) }); } };
