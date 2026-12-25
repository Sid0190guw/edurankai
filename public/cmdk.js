// public/cmdk.js v3 - Global search palette, registers with ERA.FAB on admin pages
//
// IT OFFERS NOTHING THE SIDEBAR DOES NOT.
//
// The quick actions used to be four hard-coded links shown to every admin, whatever their role could
// open. A quick action is now shown only when the same address is a link in this page's own sidebar
// (nav.admin-nav), which the server has already filtered to what this person may open. A shortcut to
// the menu, never a way around it.
//
// "New Application" is no longer offered: /admin/applications/new is not a sidebar link, and its page
// asks for applications.edit, which the sidebar's section rule cannot see (a reviewer holds the
// applications section without that permission). It is one click away from Applications.
//
// Results come from /api/search, which filters pages by the sidebar's own rule and searches each
// kind of record only for holders of the section that lists it. A search that failed says so: "No
// results" is kept for a search that worked and found nothing.
(function() {
  if (!window.location.pathname.startsWith('/admin')) return;

  var QUICK_ACTIONS = [
    { href: '/admin/users', label: 'Add User' },
    { href: '/admin/offer/blank', label: 'Custom Offer' },
    { href: '/admin/tests', label: 'New Test' }
  ];

  var modal, input, results, isOpen = false, selectedIdx = 0, lastResults = [], built = false;
  // Every search gets a number, and only the latest may draw: a slow answer to "ra" must not replace
  // the answer to "ravi" that arrived first.
  var searchSeq = 0;

  function build() {
    if (built) return;
    built = true;
    modal = document.createElement('div');
    modal.id = 'cmdkModal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:9995;display:none;align-items:flex-start;justify-content:center;padding-top:80px;background:rgba(0,0,0,0.6);backdrop-filter:blur(4px);';
    modal.innerHTML = '\
<div id="cmdkBox" style="background:#0f0f14;border:1px solid #1a1a1f;border-radius:14px;width:100%;max-width:580px;box-shadow:0 25px 50px rgba(0,0,0,0.5);overflow:hidden;">\
  <div style="padding:14px 16px;border-bottom:1px solid #1a1a1f;display:flex;align-items:center;gap:10px;">\
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6e6e78" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>\
    <input id="cmdkInput" placeholder="Search pages, people, applications" autocomplete="off" style="flex:1;background:transparent;border:none;outline:none;color:#fff;font-size:15px;font-family:inherit;">\
    <span style="background:#15151a;border:1px solid #1a1a1f;border-radius:4px;padding:2px 6px;font-size:10px;color:#6e6e78;font-family:monospace;">ESC</span>\
  </div>\
  <div id="cmdkResults" style="max-height:60vh;overflow-y:auto;padding:6px;"></div>\
</div>';
    document.body.appendChild(modal);
    input = document.getElementById('cmdkInput');
    results = document.getElementById('cmdkResults');
    modal.addEventListener('click', function(e) { if (e.target === modal) close(); });
    input.addEventListener('input', search);
    input.addEventListener('keydown', handleKey);
  }

  // Opening or closing the palette retires every search in flight, so an answer that arrives later
  // never draws over a fresh palette.
  function retireSearches() {
    clearTimeout(debounceTimer);
    searchSeq++;
  }

  function open() {
    if (!built) build();
    retireSearches();
    isOpen = true;
    modal.style.display = 'flex';
    input.value = '';
    input.focus();
    renderEmpty();
  }

  function close() {
    retireSearches();
    isOpen = false;
    if (modal) modal.style.display = 'none';
  }

  // The addresses this page's sidebar links to, i.e. what the server decided this person may open.
  function sidebarHrefs() {
    var found = {};
    var links = document.querySelectorAll('.admin-nav a[href]');
    for (var i = 0; i < links.length; i++) found[links[i].getAttribute('href')] = true;
    return found;
  }

  function renderEmpty() {
    lastResults = [];
    selectedIdx = 0;
    var inMenu = sidebarHrefs();
    var actions = QUICK_ACTIONS.filter(function(a) { return inMenu[a.href] === true; });
    var html = '<div style="padding:28px 16px;text-align:center;color:#6e6e78;">';
    if (actions.length) {
      html += '<p style="font-size:13px;margin:0 0 14px;">Quick actions:</p><div style="display:flex;flex-direction:column;gap:6px;text-align:left;">';
      actions.forEach(function(a) {
        html += '<a href="' + esc(a.href) + '" style="padding:8px 12px;background:#15151a;border:1px solid #1a1a1f;border-radius:8px;color:#d8d8de;text-decoration:none;font-size:13px;display:flex;align-items:center;gap:8px;"><span style="color:#FF7040;">+</span> ' + esc(a.label) + '</a>';
      });
      html += '</div>';
    } else {
      html += '<p style="font-size:13px;margin:0;">Type at least two letters to search the pages you can open and the records behind them.</p>';
    }
    html += '</div>';
    results.innerHTML = html;
  }

  var typeColors = { page:'#60a5fa', user:'#FF7040', application:'#a78bfa', course:'#10b981', institution:'#fbbf24' };

  var debounceTimer;
  function search() {
    var q = input.value.trim();
    // Every keystroke retires the search before it, at once, not when the next request leaves: an
    // answer to "ra" arriving while "rav" waits out its debounce must not draw.
    retireSearches();
    if (q.length < 2) { renderEmpty(); return; }
    var seq = searchSeq;
    debounceTimer = setTimeout(function() {
      fetch('/api/search?q=' + encodeURIComponent(q), { credentials: 'same-origin' })
        .then(function(r) {
          return r.json()
            .catch(function() { return null; })
            .then(function(data) { return { status: r.status, data: data }; });
        })
        .then(function(res) {
          if (seq !== searchSeq) return;
          var data = res.data;
          if (!data || data.ok === false || res.status >= 400) { renderFailure(res.status); return; }
          var note = data.partial ? (data.notice || 'Some records could not be searched just now, so this list may be incomplete.') : '';
          render(data.results || [], note);
        })
        .catch(function() { if (seq === searchSeq) renderFailure(0); });
    }, 150);
  }

  function renderFailure(status) {
    lastResults = [];
    selectedIdx = 0;
    var msg;
    if (status === 401) msg = 'Your session has ended. Sign in again to search.';
    else if (status === 403) msg = 'This account cannot use admin search.';
    else if (status === 503) msg = 'Search could not reach the database just now. Try again in a moment.';
    else msg = 'The search did not complete, so nothing has been ruled out. Try again in a moment.';
    results.innerHTML = '<div style="padding:28px;text-align:center;color:#fbbf24;font-size:13px;">' + esc(msg) + '</div>';
  }

  function heading(text) {
    return '<p style="font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#6e6e78;margin:8px 12px 4px;">' + esc(text) + '</p>';
  }

  function row(item, i) {
    var color = typeColors[item.type] || '#6e6e78';
    var type = String(item.type || '');
    return '<a href="' + esc(item.url) + '" class="cmdk-item" data-idx="' + i + '" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;text-decoration:none;margin-bottom:2px;' + (i === 0 ? 'background:rgba(255,79,0,0.1);' : '') + '">'
      + '<div style="width:28px;height:28px;background:' + color + '22;border-radius:6px;display:flex;align-items:center;justify-content:center;color:' + color + ';font-size:12px;font-weight:700;flex-shrink:0;">' + esc(type ? type[0].toUpperCase() : '?') + '</div>'
      + '<div style="flex:1;min-width:0;">'
      + '<p style="font-size:13px;font-weight:600;color:#fff;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(item.title) + '</p>'
      + '<p style="font-size:11px;color:#6e6e78;margin:1px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(item.subtitle || '') + '</p>'
      + '</div>'
      + '<span style="font-size:9px;background:' + color + '22;color:' + color + ';padding:2px 7px;border-radius:100px;font-weight:700;text-transform:uppercase;flex-shrink:0;">' + esc(type) + '</span>'
      + '</a>';
  }

  // Pages under their own heading, then records. lastResults is kept in the order drawn, so the
  // arrow keys and Enter walk the list exactly as it reads.
  function render(items, note) {
    var pages = [], records = [];
    items.forEach(function(item) { (item.type === 'page' ? pages : records).push(item); });
    lastResults = pages.concat(records);
    selectedIdx = 0;
    var html = '';
    if (note) {
      html += '<div style="padding:8px 12px;margin:2px 0 6px;font-size:11px;color:#fbbf24;border:1px solid rgba(251,191,36,0.25);border-radius:8px;background:rgba(251,191,36,0.06);">' + esc(note) + '</div>';
    }
    if (lastResults.length === 0) {
      results.innerHTML = html + '<div style="padding:28px;text-align:center;color:#6e6e78;font-size:13px;">' + (note ? 'Nothing found in what could be searched' : 'No results') + '</div>';
      return;
    }
    var idx = 0;
    if (pages.length) {
      html += heading('Pages');
      pages.forEach(function(item) { html += row(item, idx++); });
    }
    if (records.length) {
      html += heading('Records');
      records.forEach(function(item) { html += row(item, idx++); });
    }
    results.innerHTML = html;
  }

  function handleKey(e) {
    if (e.key === 'Escape') { close(); return; }
    if (lastResults.length === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); selectedIdx = Math.min(selectedIdx + 1, lastResults.length - 1); highlight(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selectedIdx = Math.max(selectedIdx - 1, 0); highlight(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (lastResults[selectedIdx]) window.location.href = lastResults[selectedIdx].url; }
  }

  function highlight() {
    document.querySelectorAll('.cmdk-item').forEach(function(el, i) {
      el.style.background = i === selectedIdx ? 'rgba(255,79,0,0.1)' : '';
    });
  }

  function esc(s) {
    return String(s || '').replace(/[<>&"']/g, function(c) {
      return {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  // Global hotkey
  document.addEventListener('keydown', function(e) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      isOpen ? close() : open();
    }
  });

  // Register with FAB
  function register() {
    if (!window.ERA || !window.ERA.FAB) { setTimeout(register, 100); return; }
    window.ERA.FAB.add({
      key: 'search',
      label: 'Search',
      shortcut: 'Ctrl+K',
      color: '#60a5fa',
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>',
      onClick: open
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', register);
  } else {
    register();
  }
})();
