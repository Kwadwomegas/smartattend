/* ============================================================
   PushAlerts — browser notifications for presence checks
   ------------------------------------------------------------
   Lets a signed-in user turn on alerts for this browser, keeps
   the server's copy of the subscription current, and removes it
   on sign-out so a shared phone doesn't get someone else's checks.

   state() → 'on' | 'off' | 'blocked' | 'ios-install' | 'unsupported' | 'unavailable'
     ios-install  iPhone/iPad Safari: push only works once SmartAttend is
                  added to the Home Screen and opened from there (iOS 16.4+)
     unavailable  the server has no push keys configured
============================================================ */
const PushAlerts = (() => {
  let _key = null;

  const isIOS = () =>
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);   // iPadOS reports as Mac

  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  const supported = () =>
    window.isSecureContext && 'serviceWorker' in navigator &&
    'PushManager' in window && 'Notification' in window;

  async function serverKey() {
    if (_key) return _key;
    const res = await API.get('/push/key');
    if (res?.success && res.data?.enabled && res.data.public_key) _key = res.data.public_key;
    return _key;
  }

  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  }

  function sameKey(buf, b64) {
    if (!buf) return false;
    const a = new Uint8Array(buf), b = b64ToBytes(b64);
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }

  async function currentSub() {
    if (!supported()) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  async function state() {
    if (isIOS() && !isStandalone()) return 'ios-install';
    if (!supported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    if (!(await serverKey())) return 'unavailable';
    if (Notification.permission !== 'granted') return 'off';
    return (await currentSub()) ? 'on' : 'off';
  }

  /** Ask permission (must run from a tap), subscribe, and register with the server. */
  async function enable() {
    if (!supported()) return 'unsupported';
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'blocked' : 'off';

    const key = await serverKey();
    if (!key) return 'unavailable';

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    // A subscription made with an older server key can't receive our pushes.
    if (sub && !sameKey(sub.options?.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
    }
    const res = await API.post('/push/subscribe', sub.toJSON(), { quiet: true });
    return res?.success ? 'on' : 'off';
  }

  /** On every app start: re-send this browser's subscription (it can change, or a new person signed in). */
  async function sync() {
    try {
      if (!supported() || Notification.permission !== 'granted') return;
      const sub = await currentSub();
      if (sub) await API.post('/push/subscribe', sub.toJSON(), { quiet: true });
    } catch (_) { /* best effort */ }
  }

  /** On sign-out: stop sending this person's alerts to this browser. */
  async function forget() {
    try {
      const sub = await currentSub();
      if (sub) await API.post('/push/unsubscribe', { endpoint: sub.endpoint }, { quiet: true });
    } catch (_) { /* best effort */ }
  }

  const test = () => API.post('/push/test', {});

  return { state, enable, sync, forget, test, isIOS };
})();
