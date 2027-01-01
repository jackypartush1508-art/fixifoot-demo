// Retry engine requests that were rejected by rate limiting (HTTP 429).
const MAX_RETRIES = 3;
let waiting = 0;
const cooldown = new Map();

function abortError() {
  try { return new DOMException('The request was cancelled.', 'AbortError'); }
  catch { const e = new Error('The request was cancelled.'); e.name = 'AbortError'; return e; }
}
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    let timer;
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, Math.max(0, ms));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
export function retryAfterMs(value, attempt = 0, now = Date.now()) {
  if (value != null && String(value).trim() !== '') {
    const v = String(value).trim();
    if (/^\d+(\.\d+)?$/.test(v)) return Math.max(0, Math.ceil(Number(v) * 1000));
    const date = Date.parse(v);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  return Math.min(30000, 2000 * Math.pow(2, attempt)) + Math.floor(Math.random() * 500);
}
function originOf(url) { try { return new URL(url, location.href).origin; } catch { return String(url); } }
function announce() {
  try { window.dispatchEvent(new CustomEvent('fixi-rate-limit', { detail: { waiting: waiting > 0 } })); } catch {}
}
export function engineRateLimitWaiting() { return waiting > 0; }

export async function fetchEngineWithRetry(url, init = {}, hooks = {}) {
  const origin = originOf(url), signal = init.signal;
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw abortError();
    const remaining = (cooldown.get(origin) || 0) - Date.now();
    if (remaining > 0) {
      waiting++; announce(); hooks.onWait?.();
      try {
        while ((cooldown.get(origin) || 0) > Date.now()) await delay((cooldown.get(origin) || 0) - Date.now(), signal);
      } finally { waiting--; hooks.onResume?.(); announce(); }
    }
    const r = await fetch(url, init);
    if (r.status !== 429) return r;
    let retryAfter = r.headers.get('Retry-After');
    // Cross-origin engines may not expose Retry-After; the response body carries the same delay.
    if (retryAfter == null || retryAfter.trim() === '') {
      try {
        const body = await r.clone().json();
        const sec = body?.retry_after_sec ?? body?.detail?.retry_after_sec;
        if (typeof sec === 'number' && Number.isFinite(sec) && sec >= 0) retryAfter = String(sec);
      } catch {}
      if (signal?.aborted) throw abortError();
    }
    const ms = retryAfterMs(retryAfter, attempt);
    cooldown.set(origin, Math.max(cooldown.get(origin) || 0, Date.now() + ms));
    if (attempt >= MAX_RETRIES || ms > 120000) return r;
    try { await r.body?.cancel(); } catch {}
  }
}
