/**
 * One write, one record (v247, ADR-090). The server side of the busy state.
 *
 * The page now stops a second click while a save is running (App.html, apiCall). That cannot help when the same save arrives twice from somewhere else:
 * a second browser tab, a page reloaded and the form sent again, or a reply lost on the way back so the person tries again. For the calls that CREATE
 * something (a position, a follow-up, a question version, an uploaded file, a CTC calculation ...) the server therefore remembers, for ONCE_TTL_S_ seconds,
 * the result of a call made by the same person with exactly the same arguments, and answers a repeat with that result instead of writing again.
 *
 * Rules:
 *  - Only the calls wrapped with once_ (create calls). Updates are never wrapped: saving the same edit again later must still save.
 *  - Same person, same function, same arguments, within the window. Anything else runs normally.
 *  - A repeat that arrives while the first is still running waits for it (up to ONCE_WAIT_MS_) and returns its result.
 *  - A call that fails is not remembered; trying again runs it again.
 *  - If the cache or the lock is unavailable the call simply runs (the guard never stops a save).
 *  - A result too large for the cache is not replayed; the repeat is told it was already saved.
 */
const ONCE_TTL_S_ = 60, ONCE_RUN_S_ = 120, ONCE_WAIT_MS_ = 30000, ONCE_MAX_CHARS_ = 90000;
let ONCE_OFF_ = false;   // the end-to-end checks repeat identical calls on purpose (E2E.gs turns the guard off for the run, and on for its own checks of it)

function onceKey_(name, args) {
  let who = ''; try { who = String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (e) { who = ''; }
  const raw = name + '|' + who + '|' + JSON.stringify(Array.prototype.slice.call(args || []));
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, raw, Utilities.Charset.UTF_8);
  return 'once_' + d.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function onceOut_(st) {
  if (st.big) throw new Error('This was already saved a moment ago. Refresh the page to see it.');
  return st.r;
}
/**
 * Runs fn(...args) once per person, function and arguments within ONCE_TTL_S_ seconds.
 * guard === false runs it straight away (for the update form of a save that can also create).
 */
function once_(name, fn, args, guard) {
  if (ONCE_OFF_ || guard === false) return fn.apply(null, args || []);
  let key = '';
  try { key = onceKey_(name, args); } catch (e) { return fn.apply(null, args || []); }
  const cache = CacheService.getScriptCache();
  let state = null;
  const lock = LockService.getUserLock();
  let got = false;
  try { got = lock.tryLock(4000); } catch (e) { got = false; }
  try {
    if (got) {
      const hit = cache.get(key);
      if (hit) state = JSON.parse(hit);
      else cache.put(key, JSON.stringify({ s: 'run', t: Date.now() }), ONCE_RUN_S_);
    }
  } catch (e) { state = null; }
  finally { if (got) { try { lock.releaseLock(); } catch (e) { } } }
  if (state && state.s === 'done') { try { perfLog_('once', { fn: name, state: 'replayed' }); } catch (e) { } return onceOut_(state); }
  if (state && state.s === 'run') {   // the same call is running in another request: wait for its result
    const until = Date.now() + ONCE_WAIT_MS_;
    while (Date.now() < until) {
      Utilities.sleep(700);
      let st = null; try { const h = cache.get(key); st = h ? JSON.parse(h) : null; } catch (e) { st = null; }
      if (!st) break;   // it failed and cleared its mark: run it here
      if (st.s === 'done') { try { perfLog_('once', { fn: name, state: 'waited' }); } catch (e) { } return onceOut_(st); }
    }
  }
  let res;
  try { res = fn.apply(null, args || []); }
  catch (e) { try { cache.remove(key); } catch (x) { } throw e; }
  try {
    let js = JSON.stringify({ s: 'done', r: res === undefined ? null : res });
    if (js.length > ONCE_MAX_CHARS_) js = JSON.stringify({ s: 'done', big: true });
    cache.put(key, js, ONCE_TTL_S_);
  } catch (e) { try { cache.remove(key); } catch (x) { } }
  return res;
}
