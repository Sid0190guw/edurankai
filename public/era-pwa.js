/* era-pwa.js - registers the EduRankAI service worker and offers installation discreetly.

   The site never asks to be installed on its own. It used to slide a banner over the bottom of
   every page 2.5 seconds after load (and a second one on iPhones), covering what the visitor was
   reading. Now the browser's install event only reveals any element marked [data-era-install]
   (the footer has one); the visitor installs by choosing it. Loaded by BaseLayout. */
(function () {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/era-sw.js', { scope: '/' }).catch(function () {});
  });

  var deferred = null;

  function targets() {
    return Array.prototype.slice.call(document.querySelectorAll('[data-era-install]'));
  }

  function reveal() {
    targets().forEach(function (el) {
      el.hidden = false;
      if (el.__eraInstallBound) return;
      el.__eraInstallBound = true;
      el.addEventListener('click', function () {
        if (!deferred) return;
        deferred.prompt();
        deferred.userChoice.then(function () {
          deferred = null;
          targets().forEach(function (t) { t.hidden = true; });
        }).catch(function () {});
      });
    });
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', reveal);
    else reveal();
  });

  window.addEventListener('appinstalled', function () {
    deferred = null;
    targets().forEach(function (t) { t.hidden = true; });
  });
})();
