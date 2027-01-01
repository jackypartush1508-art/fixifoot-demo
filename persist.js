// v21: keep the in-progress order across a page reload (refresh / back / tab restore).
// Session metadata (screen, model, design, answers, intake, feet) -> localStorage. Scan files -> IndexedDB.
// Cleared only by an explicit new order ("Start new order" / "Next customer").
const LS_KEY = 'fxV21Session';
const DB = 'fixifoot-v21', STORE = 'scans';
const MAX_AGE_MS = 3 * 24 * 3600 * 1000;

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbOp(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, mode), st = tx.objectStore(STORE);
    let out; const req = fn(st); if (req) req.onsuccess = () => { out = req.result; };
    tx.oncomplete = () => { db.close(); res(out); }; tx.onerror = () => { db.close(); rej(tx.error); };
  });
}
export const scanStore = {
  put: (side, rec) => idbOp('readwrite', st => st.put(rec, side)).catch(e => console.warn('scan store', e)),
  all: async () => { const out = {}; for (const s of ['L', 'R']) { const v = await idbOp('readonly', st => st.get(s)).catch(() => null); if (v) out[s] = v; } return out; },
  del: side => idbOp('readwrite', st => st.delete(side)).catch(e => console.warn('scan store', e)),
  clear: () => idbOp('readwrite', st => st.clear()).catch(() => {}),
};

export function readSession() { try { const s = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); if (!s || Date.now() - (s.at || 0) > MAX_AGE_MS) return null; return s; } catch { return null; } }
export function writeSession(obj) { try { localStorage.setItem(LS_KEY, JSON.stringify({ ...obj, at: Date.now() })); } catch (e) { console.warn('session save', e); } }
export function clearSession() { try { localStorage.removeItem(LS_KEY); } catch {} return scanStore.clear(); }
export const setsToArrays = v => JSON.parse(JSON.stringify(v, (k, x) => (x instanceof Set ? [...x] : x)));
