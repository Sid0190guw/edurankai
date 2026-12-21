// EduRankAI service worker: notifications, faster files, and the few pages that work without a connection.
//
// WHEN A SAVED PAGE MAY BE SHOWN
//
// Only when there is no connection. Until v21 a saved page also stood in for one that was SLOW: after
// 3.5 seconds the visitor got the copy from their last visit, or the homepage when there was none. In
// December 2026 the database was slow for days, so people who opened attendance were shown an earlier
// day, people who opened mail were shown the homepage, and some could not reach the sign-in form.
// Slow now means the browser waits, which is what it does everywhere else.
//
// The exception is the pages built to be used without a connection: the work log, which keeps its
// entries on the device, and the labs, which run entirely in the browser. What they show does not
// depend on when they were saved.
//
// WHICH PAGES ARE SAVED
//
// Only the ones named below, and none of them holds anything about a person. Every portal page a
// person opened used to be kept on the device, payslips and mail included, and stayed there after
// signing out. Activating this version deletes those copies.
//
// Change the version on all three names whenever a saved file has to be replaced: activate() deletes
// every cache whose name is not listed there.
const CACHE = 'edurankai-v21';
const STATIC_CACHE = 'edurankai-static-v21';
const PAGE_CACHE = 'edurankai-pages-v21';

const WORK_LOG = '/portal/worklog';
const LABS = '/aquintutor/labs';
// Fetched when the worker is installed, so they open without a connection from the first day.
const PRECACHE = ['/', '/resume', WORK_LOG, '/careers', '/ecosystem',
  '/aquintutor/labs', '/aquintutor/labs/flight-sim', '/aquintutor/labs/cad-bench', '/aquintutor/labs/vesper-bench',
  '/aquintutor/labs/cad-studio', '/aquintutor/labs/cad-assembly', '/aquintutor/labs/cad-fea', '/aquintutor/labs/nn-playground', '/aquintutor/labs/exploit-sandbox', '/aquintutor/labs/mcu-emulator', '/aquintutor/labs/quantum-lab', '/aquintutor/labs/dsp-lab'];
// How long one of the offline pages is waited for before its saved copy is used.
const OFFLINE_PAGE_WAIT_MS = 3500;

const worksOffline = (path) => path === WORK_LOG || path === LABS || path.startsWith(LABS + '/');
const maySave = (path) => worksOffline(path) || PRECACHE.indexOf(path) >= 0;
// A redirect is somebody else's page: the sign-in form, for the work log. A browser refuses a saved one.
const isPage = (resp) => !!resp && resp.ok && resp.type === 'basic' && !resp.redirected;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  // One at a time, not addAll(): that saves nothing at all when a single page fails.
  e.waitUntil(caches.open(PAGE_CACHE).then((c) => Promise.all(PRECACHE.map((path) =>
    fetch(path).then((resp) => (isPage(resp) ? c.put(path, resp) : undefined)).catch(() => {})
  ))).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  // Keep the current caches; evict everything older so stale SWs get cleaned up.
  const keep = [CACHE, STATIC_CACHE, PAGE_CACHE];
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => keep.indexOf(k) < 0).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Pages this worker never touches. They are not documents: what they answer depends on a cookie, and
// the HTML is only half of what the server sends.
//
//   /invite/<token>   signs the gate pass in a Set-Cookie header. A saved copy has no header, so
//                     Continue bounced the invited person back to the gate.
//   /apply            redirects anyone who already holds a pass or a draft.
//   /onboarding       spends a single-use code.
//   signing in and out, on every surface: /portal, /aquintutor, /hei, /founder.
const HANDS_OFF = ['/invite', '/apply', '/onboarding'];
const SIGN_IN_PAGE = /\/(login|signup|activate|logout|sign-out|forgot|forgot-password|reset-password|verify-by-questions|enroll-face|face-setup|totp-setup)(\/|$)/;

function noConnectionPage(path) {
  const portal = path.indexOf('/portal') === 0;
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>No connection - EduRankAI</title>' +
    '<style>body{margin:0;background:#f7f6f2;color:#17150f;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}' +
    'main{max-width:34rem;margin:0 auto;padding:18vh 24px 48px}h1{font-size:1.75rem;line-height:1.2;font-weight:600;margin:0 0 12px}' +
    'p{margin:0 0 24px;color:#4a463c}button,a{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;margin:0 8px 8px 0;' +
    'border-radius:6px;font-family:inherit;font-size:15px;font-weight:600;line-height:1;text-decoration:none;cursor:pointer;box-sizing:border-box}' +
    'button{background:#17150f;color:#fff;border:1px solid #17150f}a{color:#17150f;border:1px solid #8b8577}' +
    'button:focus-visible,a:focus-visible{outline:3px solid #a63d12;outline-offset:2px}</style>' +
    '<main><h1>This page could not be reached</h1>' +
    '<p>Your device could not connect to EduRankAI, so nothing on this page was loaded or changed. Check your connection, then try again.</p>' +
    '<button type="button" onclick="location.reload()">Try again</button>' +
    (portal ? '<a href="' + WORK_LOG + '">Open the work log, which works offline</a>' : '<a href="/">Go to the homepage</a>') +
    '</main></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

async function answerPage(event, req, path) {
  const saved = () => caches.open(PAGE_CACHE).then((c) => c.match(path)).catch(() => undefined);
  const live = fetch(req).then((resp) => {
    // Saved under the address alone, and only from the address alone: a copy of a filtered list must
    // not stand in for the whole one.
    if (maySave(path) && isPage(resp) && !new URL(req.url).search) {
      const copy = resp.clone();
      event.waitUntil(caches.open(PAGE_CACHE).then((c) => c.put(path, copy)).catch(() => {}));
    }
    return resp;
  });

  if (worksOffline(path)) {
    // Kept alive after the saved copy has been shown, so a late answer still replaces it for next time.
    event.waitUntil(live.catch(() => {}));
    const hit = await saved();
    if (hit) {
      const enough = new Promise((resolve) => setTimeout(() => resolve(hit), OFFLINE_PAGE_WAIT_MS));
      return Promise.race([live, enough]).catch(() => hit);
    }
  }
  try {
    return await live;
  } catch (_) {
    return (await saved()) || noConnectionPage(path);
  }
}

// Files with a content hash in their name never change, so the saved one is always right. Any other
// file is answered from the saved copy and fetched again for next time: these used to be saved for
// good, so a corrected script or stylesheet reached an installed device only with a new version above.
function answerFile(event, req, hashed) {
  return caches.open(STATIC_CACHE).then((c) => c.match(req).then((hit) => {
    const live = () => fetch(req).then((resp) => {
      if (resp && resp.ok) {
        const copy = resp.clone();
        event.waitUntil(c.put(req, copy).catch(() => {}));
      }
      return resp;
    });
    if (!hit) return live();
    if (!hashed) event.waitUntil(live().catch(() => {}));
    return hit;
  }));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  // The API and the admin panel are always live: administration data must never come from a saved copy.
  if (path.startsWith('/api/') || path.startsWith('/admin')) return;
  if (HANDS_OFF.some((p) => path === p || path.startsWith(p + '/')) || SIGN_IN_PAGE.test(path)) return;

  if (path.startsWith('/_astro/')) { event.respondWith(answerFile(event, req, true)); return; }
  if (path.startsWith('/era/') || /\.(css|js|svg|woff2?|png|jpg|jpeg|gif|webp|ico|json|txt)$/i.test(path)) {
    event.respondWith(answerFile(event, req, false));
    return;
  }
  // Anything else a script asks for goes to the network untouched.
  if (req.mode === 'navigate') event.respondWith(answerPage(event, req, path));
});

// Push: render a RICH notification from the server payload — banner image,
// action buttons (deep-linked), vibration + requireInteraction by priority,
// category badge. Action urls are stashed in data so the click handler can
// route per-button. All client-side: zero server/DB cost.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    if (event.data) {
      try { data = event.data.json(); }
      catch (_) { data = { title: 'EduRankAI', body: event.data.text() }; }
    }
  } catch (_) {}

  const title = data.title || 'EduRankAI';

  // Map payload actions -> Notification actions (max 2 shown by most browsers),
  // and build a lookup so notificationclick knows where each button goes.
  var actions = [];
  var actionUrls = {};
  if (Array.isArray(data.actions)) {
    data.actions.slice(0, 2).forEach(function (a) {
      if (!a || !a.action) return;
      actions.push({ action: a.action, title: a.title || a.action });
      if (a.url) actionUrls[a.action] = a.url;
    });
  }

  var hasVibrate = Array.isArray(data.vibrate) && data.vibrate.length > 0;
  const options = {
    body: data.body || '',
    icon: data.icon || '/era/icon-192.png',
    badge: data.badge || '/era/badge-72.png',
    image: data.image || undefined,
    tag: data.tag || undefined,
    renotify: data.tag ? true : undefined,
    timestamp: Date.now(),
    actions: actions,
    vibrate: hasVibrate ? data.vibrate : undefined,
    requireInteraction: !!data.requireInteraction,
    data: {
      url: data.url || '/',
      type: data.type || '',
      category: data.category || '',
      priority: data.priority || '',
      actionUrls: actionUrls,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Click: route action buttons to their own url, else the notification url.
// Focus an already-open tab on that path when possible; otherwise open one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  var url = d.url || '/';
  if (event.action && d.actionUrls && d.actionUrls[event.action]) {
    url = d.actionUrls[event.action];
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        try {
          if ('focus' in client && client.url.includes(new URL(url, self.location.origin).pathname)) {
            client.focus();
            try { client.navigate(url); } catch (_) {}
            return;
          }
        } catch (_) {}
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
