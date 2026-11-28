/* Shared client state for the road book: routes, filter, API helper. */
(function () {
  'use strict';

  function cookie(name) {
    var m = document.cookie.match('(?:^|; )' + name + '=([^;]*)');
    return m ? decodeURIComponent(m[1]) : '';
  }

  var RB = window.RB = {
    routes: [], byId: {}, authenticated: false, filter: 'all', selectedId: null,
    colorFor: function (id) { return 'hsl(' + ((id * 137.508) % 360).toFixed(0) + ', 68%, 44%)'; },
    emit: function (name, detail) { document.dispatchEvent(new CustomEvent(name, { detail: detail })); },

    api: function (method, url, body) {
      var opts = { method: method, headers: { 'X-CSRFToken': cookie('csrftoken') }, credentials: 'same-origin' };
      if (body instanceof FormData) opts.body = body;
      else if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
      return fetch(url, opts).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j.error || ('Request failed (' + r.status + ')'));
          return j;
        });
      });
    },

    load: function () {
      return RB.api('GET', '/api/routes/').then(function (d) {
        RB.authenticated = d.authenticated;
        RB.routes = d.routes;
        RB.routes.forEach(function (r) { r._color = RB.colorFor(r.id); RB.byId[r.id] = r; });
        RB.emit('rb:changed');
        return d;
      });
    },

    // merge server version of a route into the store
    update: function (fresh) {
      var old = RB.byId[fresh.id];
      fresh._color = RB.colorFor(fresh.id);
      if (old) RB.routes[RB.routes.indexOf(old)] = fresh; else RB.routes.push(fresh);
      RB.byId[fresh.id] = fresh;
      RB.emit('rb:changed');
      return fresh;
    },

    remove: function (id) {
      RB.routes = RB.routes.filter(function (r) { return r.id !== id; });
      delete RB.byId[id];
      RB.emit('rb:changed');
    },

    matches: function (r) {
      var f = RB.filter;
      if (f === 'hidden') return r.hidden;
      if (r.hidden) return false;
      return f === 'all' || (f === 'favorites' ? r.favorite : r.region === f);
    },
    visible: function () { return RB.routes.filter(RB.matches); },

    setFilter: function (f) { RB.filter = f; RB.emit('rb:filter'); },

    // pills model: [{id,label,count}]
    filters: function () {
      var out = [{ id: 'all', label: 'All' }], seen = {}, vis = RB.routes.filter(function (r) { return !r.hidden; });
      vis.forEach(function (r) { if (!seen[r.region]) { seen[r.region] = 1; out.push({ id: r.region, label: r.region_label }); } });
      if (vis.some(function (r) { return r.favorite; })) out.push({ id: 'favorites', label: '♥ Favourites' });
      var h = RB.routes.filter(function (r) { return r.hidden; }).length;
      if (h) out.push({ id: 'hidden', label: 'Hidden (' + h + ')' });
      if (!out.some(function (o) { return o.id === RB.filter; })) RB.filter = 'all';
      return out;
    },

    preview: function (id) { RB.emit('route:preview', { id: id }); },
    esc: function (s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; }
  };

  RB.ready = RB.load();
})();
