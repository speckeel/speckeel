// Preview only: answers the app's API calls from recorded demo fixtures, so the built UI runs as static files.
(function () {
  var F = window.__FX, map = {};
  var norm = function (u) { var p = Array.from(u.searchParams).filter(function (e) { return e[0] !== 'since'; }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; }); return u.pathname + (p.length ? '?' + new URLSearchParams(p) : ''); };
  Object.keys(F.fx).forEach(function (k) { map[norm(new URL(k, 'http://x'))] = F.fx[k]; });
  var q = new URLSearchParams(location.search);
  try {
    localStorage.setItem('speckeel.tokens', JSON.stringify([Object.assign({}, F.me, { token: F.token }), { id: 'mo', role: 'owner', token: 'sk_preview_second', project: { id: 'acme-logistics-warehouse-management-platform-v2', name: 'Acme Logistics \u2014 Warehouse Management Platform v2 (Middle East region rollout)', repo: 'acme-logistics-international/warehouse-management-platform-monorepo', branch: 'speckeel/records', connected: true } }]));
    localStorage.setItem('speckeel.active', F.token);
    if (q.get('tour') !== '1') localStorage.setItem('speckeel.toured', '1'); else localStorage.removeItem('speckeel.toured');
    if (q.get('view')) localStorage.setItem('speckeel.review.view', q.get('view'));
    if (q.get('theme')) localStorage.setItem('speckeel.theme', q.get('theme'));
  } catch (e) {}
  var orig = window.fetch.bind(window);
  var json = function (body, status) { return new Response(JSON.stringify(body), { status: status, headers: { 'content-type': 'application/json' } }); };
  window.fetch = function (input, init) {
    init = init || {};
    var u = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (u.origin !== location.origin) return orig(input, init);
    var m = (init.method || 'GET').toUpperCase();
    if (m !== 'GET') return Promise.resolve(json({}, 200));
    var hit = map[norm(u)] || map[u.pathname];
    return Promise.resolve(hit ? json(hit.body, hit.status) : json({ error: { rule: 'preview', reason: 'No preview data for ' + norm(u) } }, 404));
  };
})();
