// Browser push subscription helper. Loaded by AdminLayout + BaseLayout once
// the user is signed in. Asks for permission ONCE per device, registers the
// subscription with the server, and silently re-syncs on every visit.
//
// A subscription belongs to the key it was made with. If the server's key has changed since, nothing
// can reach this device, so the subscription is replaced here, quietly, and only where permission has
// already been given.
//
// public/sw.js serves this file from its cache first: a change here reaches installed devices only
// when the cache version in public/sw.js is raised as well.
//
// Usage from a layout:
//   <script src="/push-subscribe.js" defer></script>
//   <script>window.EduPush && EduPush.attach({ autoPrompt: true })</script>
//
// If VAPID isn't configured server-side, the prompt is suppressed and the
// in-app bell continues to work as the fallback.

(function () {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;

  function urlBase64ToUint8(b64) {
    var padding = '='.repeat((4 - (b64.length % 4)) % 4);
    var base64 = (b64 + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }

  async function getVapidKey() {
    try {
      var r = await fetch('/api/push/vapid-key', { credentials: 'same-origin' });
      if (!r.ok) return null;
      var d = await r.json();
      return (d && d.ok && d.key) ? d.key : null;
    } catch (_) { return null; }
  }

  async function getRegistration() {
    try {
      var reg = await navigator.serviceWorker.getRegistration('/');
      if (reg) return reg;
      return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    } catch (_) { return null; }
  }

  // true, false, or null when the browser does not say which key a subscription was made with.
  function madeWith(sub, keyBytes) {
    var used = sub.options && sub.options.applicationServerKey;
    if (!used) return null;
    var a = new Uint8Array(used);
    if (a.length !== keyBytes.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== keyBytes[i]) return false;
    return true;
  }

  // Resolves to true only when the server says it stored the subscription.
  async function sendSubscriptionToServer(sub) {
    try {
      var r = await fetch('/api/push/subscribe', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          keys: {
            p256dh: btoa(String.fromCharCode.apply(null, new Uint8Array(sub.getKey('p256dh')))),
            auth: btoa(String.fromCharCode.apply(null, new Uint8Array(sub.getKey('auth')))),
          },
        }),
      });
      return !!r.ok;
    } catch (_) { return false; }
  }

  // Tidying only. The route that removes a stored subscription is on the staff side, so it is used
  // from staff pages and skipped elsewhere; the sender removes whatever is left.
  async function forgetOnServer(endpoint) {
    if ((location.pathname || '').indexOf('/admin') !== 0) return;
    try {
      await fetch('/admin/api/push/subscribe', {
        method: 'DELETE', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: endpoint }),
      });
    } catch (_) {}
  }

  async function subscribe() {
    var key = await getVapidKey(); if (!key) return { ok: false, reason: 'no-vapid' };
    var keyBytes = null;
    try { keyBytes = urlBase64ToUint8(key); } catch (_) {}
    // Checked before anything is unsubscribed: a key the browser would refuse must never cost this
    // device the subscription it has. A public key is 65 bytes and starts with 4.
    if (!keyBytes || keyBytes.length !== 65 || keyBytes[0] !== 4) return { ok: false, reason: 'no-vapid' };
    var reg = await getRegistration(); if (!reg) return { ok: false, reason: 'no-sw' };
    var wanted = { userVisibleOnly: true, applicationServerKey: keyBytes };
    try {
      var sub = await reg.pushManager.getSubscription();
      var had = !!sub;
      var oldEndpoint = '';
      if (sub) {
        var current = madeWith(sub, keyBytes);
        if (current !== true && Notification.permission !== 'granted') {
          return { ok: false, reason: 'permission-needed', error: 'Allow notifications for this site, then try again.' };
        }
        if (current === null) {
          // Asking again with the current key answers the question: the browser hands back the same
          // subscription if the key matches and refuses with InvalidStateError if it does not.
          try { sub = await reg.pushManager.subscribe(wanted); current = true; }
          catch (e) { if (!e || e.name !== 'InvalidStateError') throw e; current = false; }
        }
        if (current === false) {
          oldEndpoint = sub.endpoint;
          await sub.unsubscribe();
          sub = null;
          had = false;
        }
      }
      if (!sub) sub = await reg.pushManager.subscribe(wanted);
      // Sent on every visit, so the server has the latest endpoint and whoever is signed in now.
      if (!(await sendSubscriptionToServer(sub))) {
        return { ok: false, reason: 'not saved', error: 'The server did not save this device.' };
      }
      if (oldEndpoint) await forgetOnServer(oldEndpoint);
      return had ? { ok: true, alreadySubscribed: true } : { ok: true };
    } catch (e) {
      return { ok: false, reason: (e && e.name) || 'subscribe-failed', error: (e && e.message) || '' };
    }
  }

  async function attach(opts) {
    opts = opts || {};
    if (typeof Notification === 'undefined') return;

    // Already granted → silently re-sync the subscription so server has the latest endpoint.
    if (Notification.permission === 'granted') { await subscribe(); return; }

    // Denied → don't re-prompt. The in-app bell remains as the fallback.
    if (Notification.permission === 'denied') return;

    if (!opts.autoPrompt) return;

    // Never ask a visitor who is reading the public site. A permission prompt on arrival, before
    // the visitor has done anything, interrupts reading and is refused by most people who see it.
    // Only someone signed in (the era_in hint cookie) and inside their own workspace has anything
    // to be notified about.
    try {
      var signedIn = /(?:^|;\s*)era_in=(a|s)(?:;|$)/.test(document.cookie);
      var p = location.pathname || '';
      var inWorkspace = p.indexOf('/portal') === 0 || p.indexOf('/admin') === 0;
      if (!signedIn || !inWorkspace) return;
    } catch (_) { return; }

    // Only prompt ONCE per device per browser-session — never nag.
    var key = 'edurankai_push_prompted_v1';
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch (_) {}

    var perm = await Notification.requestPermission();
    if (perm === 'granted') await subscribe();
  }

  // Expose a manual trigger for diagnostic / settings pages.
  window.EduPush = {
    attach: attach,
    subscribe: subscribe,
    permission: function () { return (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported'; },
  };
})();
