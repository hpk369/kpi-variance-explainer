// Is the live backend there? Answers "up", "waking" or "down" without ever hanging:
// every check has a timeout, and anything unexpected counts as "down" so the page
// falls back to a recorded run instead of showing a blank screen.
import { get } from './dom.js';

const WAKING = new Set(['BUILDING', 'STARTING', 'APP_STARTING', 'RUNNING_BUILDING', 'RUNNING_APP_STARTING', 'SLEEPING']);
const UP = new Set(['RUNNING']);

async function timed(url, init, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal, cache: 'no-store' }); }
  finally { clearTimeout(timer); }
}

// The host answers at all. no-cors works for any site; it can't see the status code,
// but a network error, a blocked host or a timeout all reject.
async function reachable(url, ms) {
  try { await timed(url, { mode: 'no-cors' }, ms); return { state: 'up' }; }
  catch (err) { return { state: 'down', detail: err.name === 'AbortError' ? 'timeout' : 'unreachable' }; }
}

export async function probe(live) {
  const hc = live.health || {};
  const ms = hc.timeoutMs || 5000;
  const target = live.stage === 'api' ? live.endpoint : live.url;

  if (hc.type === 'hf-space' && hc.space) {
    try {
      const res = await timed(`https://huggingface.co/api/spaces/${hc.space}/runtime`, {}, ms);
      if (res.ok) {
        const stage = String((await res.json()).stage || '').toUpperCase();
        if (UP.has(stage)) return { state: 'up', detail: stage };
        if (WAKING.has(stage)) return { state: 'waking', detail: stage };
        return { state: 'down', detail: stage || 'unknown' };
      }
    } catch { /* the Hub API isn't reachable from here: check the Space itself */ }
    return reachable(live.url || target, ms);
  }

  if (hc.url && hc.type === 'json') {
    try {
      const res = await timed(hc.url, {}, ms);
      if (!res.ok) return { state: res.status === 503 ? 'waking' : 'down', detail: `HTTP ${res.status}` };
      if (!hc.path) return { state: 'up' };
      const value = get(await res.json(), hc.path);
      return String(value) === String(hc.expect ?? 'ok') ? { state: 'up' } : { state: 'waking', detail: String(value) };
    } catch (err) {
      return { state: 'down', detail: err.name === 'AbortError' ? 'timeout' : 'unreachable' };
    }
  }

  if (hc.url) return reachable(hc.url, ms);
  if (target && /^https?:/i.test(target)) return reachable(target, ms);
  return { state: 'up' }; // a same-site module: nothing to wait for
}
