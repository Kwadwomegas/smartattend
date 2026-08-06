/* ============================================================
   SmartAttend — Idle Session Timeout
   ------------------------------------------------------------
   Logs the user out after 15 minutes with no genuine interaction
   (mouse move, click, keypress, scroll, touch). Fully client-driven
   for instant UX feedback, backed by a server-side idle check
   (AuthMiddleware + /auth/refresh + /auth/heartbeat) that closes the
   session even for a caller that bypasses this script entirely.

   Cross-tab behaviour: activity is stamped into a shared localStorage
   key, so any tab touching the page resets the idle clock for every
   tab of this browser (same origin). A forced logout is broadcast the
   same way, so all tabs drop to the login screen together.
============================================================ */

(() => {
  const IDLE_TIMEOUT_MS    = 15 * 60 * 1000; // 15 minutes — keep in sync with SESSION_IDLE_TIMEOUT (config/app.php)
  const CHECK_INTERVAL_MS  = 5000;           // how often each tab re-checks elapsed idle time
  const ACTIVITY_WRITE_MS  = 2000;           // throttle localStorage writes from high-frequency events
  const HEARTBEAT_MIN_MS   = 60 * 1000;      // throttle server heartbeat pings

  const KEY_LAST_ACTIVITY = 'sa_last_activity';
  const KEY_FORCE_LOGOUT  = 'sa_force_logout';

  let _lastLocalWrite = 0;
  let _lastHeartbeat  = 0;

  function _store(op, key, val) {
    try {
      if (op === 'get') return localStorage.getItem(key);
      if (op === 'set') return localStorage.setItem(key, val);
      if (op === 'remove') return localStorage.removeItem(key);
    } catch (_) { /* storage unavailable — idle tracking degrades to in-tab only */ }
  }

  function _getLastActivity() {
    const v = _store('get', KEY_LAST_ACTIVITY);
    const n = v ? parseInt(v, 10) : NaN;
    return Number.isFinite(n) ? n : null;
  }

  function _isLoggedIn() {
    return typeof AuthModule !== 'undefined' && AuthModule.isLoggedIn && AuthModule.isLoggedIn();
  }

  /** Called on every real user interaction. Throttled to avoid hammering
   *  localStorage on mousemove/scroll, which can fire dozens of times/sec. */
  function _touchActivity() {
    if (!_isLoggedIn()) return;
    const now = Date.now();
    if (now - _lastLocalWrite < ACTIVITY_WRITE_MS) return;
    _lastLocalWrite = now;
    _store('set', KEY_LAST_ACTIVITY, String(now));
    _maybeSendHeartbeat(now);
  }

  /** Tells the server "the user is genuinely active" — throttled hard so this
   *  is never confused with ordinary background API polling. */
  function _maybeSendHeartbeat(now) {
    if (now - _lastHeartbeat < HEARTBEAT_MIN_MS) return;
    _lastHeartbeat = now;
    if (typeof API === 'undefined' || !API.post) return;
    API.post('/auth/heartbeat', {}).catch(() => {});
  }

  /** Runs periodically (and on visibility/pageshow) to see if the shared
   *  activity timestamp has gone stale past the idle window. */
  function _checkIdle() {
    if (!_isLoggedIn()) return;
    const last = _getLastActivity();
    if (last === null) {
      // No record yet (fresh login in this tab, or storage unavailable) —
      // seed it now rather than treating "unknown" as "expired".
      _store('set', KEY_LAST_ACTIVITY, String(Date.now()));
      return;
    }
    if (Date.now() - last >= IDLE_TIMEOUT_MS) {
      AuthModule.logoutDueToInactivity();
    }
  }

  /** Fired via the 'storage' event in every OTHER open tab when one tab
   *  forces a logout — keeps all tabs of the same account in sync without
   *  each one independently re-hitting the server. */
  function _onStorageEvent(e) {
    if (e.key === KEY_FORCE_LOGOUT && e.newValue) {
      AuthModule.applyRemoteLogout('inactivity');
    }
    // No handling needed for KEY_LAST_ACTIVITY changes — each tab's own
    // periodic _checkIdle() already re-reads the shared value on its next
    // tick, which is how "activity in one tab keeps every tab alive" works.
  }

  function init() {
    ['mousemove', 'mousedown', 'keydown', 'click', 'scroll', 'touchstart', 'wheel']
      .forEach(evt => document.addEventListener(evt, _touchActivity, { passive: true }));

    window.addEventListener('storage', _onStorageEvent);

    // Tab restored from background/minimize — check immediately rather than
    // waiting for the next 5s tick, so a long-hidden tab logs out promptly.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') _checkIdle();
    });

    // Back/forward-cache restore (browser Back button) doesn't re-run
    // DOMContentLoaded, so re-validate the whole session here too.
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) {
        _checkIdle();
        if (typeof AuthModule !== 'undefined' && AuthModule.boot) AuthModule.boot();
      }
    });

    setInterval(_checkIdle, CHECK_INTERVAL_MS);

    // Establish a baseline the moment this script loads for an already
    // logged-in session (e.g. page refresh) so we don't wait for the first
    // interaction before there's any record at all.
    _checkIdle();
  }

  init();
})();
