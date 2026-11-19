(function () {
  'use strict';

  var mapEl = document.getElementById('route-map');
  if (!mapEl) return;

  var $ = function (id) { return document.getElementById(id); };
  var infoPanel = $('route-info'), infoName = $('route-info-name'), infoRegion = $('route-info-region');
  var infoDist = $('route-info-distance'), infoEle = $('route-info-elevation'), infoMax = $('route-info-max');
  var infoLink = $('route-info-download'), infoClose = $('route-info-close');
  var canvas = $('profile-canvas'), tip = $('profile-tip');
  var listEl = $('map-list'), chipsEl = $('map-chips'), toolsEl = $('map-tools');

  var BASES = ['topo', 'sat', 'osm'];
  var map = null, booted = false, routes = [], byPath = {};
  var selected = null, region = 'all', pending = null;
  var exag = 1.5, terrainOn = true, orbiting = false, profile = null, cursorMarker = null;

  function colorFor(path) {
    var h = 0;
    for (var i = 0; i < path.length; i++) h = (h * 31 + path.charCodeAt(i)) & 0xffffffff;
    return 'hsl(' + (Math.abs(h) % 360) + ', 70%, 45%)';
  }

  function hav(a, b) {
    var R = 6371, r = Math.PI / 180;
    var dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
    var x = Math.sin(dLa / 2) * Math.sin(dLa / 2) +
      Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function raster(tiles, attr, maxzoom) {
    return { type: 'raster', tiles: tiles, tileSize: 256, maxzoom: maxzoom, attribution: attr };
  }

  function buildStyle() {
    return {
      version: 8,
      sources: {
        topo: raster(['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png'],
          '© <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA), © OpenStreetMap', 17),
        sat: raster(['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          'Imagery © Esri, Maxar, Earthstar Geographics', 18),
        osm: raster(['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', 19),
        dem: {
          type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 14,
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          attribution: 'Terrain: Mapzen / AWS Open Data'
        }
      },
      layers: [
        { id: 'topo', type: 'raster', source: 'topo', layout: { visibility: 'visible' } },
        { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } },
        { id: 'osm', type: 'raster', source: 'osm', layout: { visibility: 'none' } }
      ]
    };
  }

  function visible() {
    return routes.filter(function (r) { return region === 'all' || r.region === region; });
  }

  function buildGeo() {
    return {
      type: 'FeatureCollection',
      features: routes.map(function (r, i) {
        return {
          type: 'Feature', id: i,
          properties: { path: r.path, color: r._color, region: r.region },
          geometry: { type: 'LineString', coordinates: r.polyline.map(function (p) { return [p[1], p[0]]; }) }
        };
      })
    };
  }

  function applyFilter() {
    if (!map || !map.getLayer('routes-line')) return;
    var f = region === 'all' ? null : ['==', ['get', 'region'], region];
    map.setFilter('routes-casing', f);
    map.setFilter('routes-line', f);
    renderList();
    if (selected && region !== 'all' && selected.region !== region) deselect();
    fitAll();
  }

  function fitAll() {
    var list = visible(), b = null;
    list.forEach(function (r) {
      if (!r.bbox) return;
      var bb = [[r.bbox[1], r.bbox[0]], [r.bbox[3], r.bbox[2]]];
      if (!b) b = new maplibregl.LngLatBounds(bb[0], bb[1]); else { b.extend(bb[0]); b.extend(bb[1]); }
    });
    if (b) map.fitBounds(b, { padding: 60, pitch: terrainOn ? 45 : 0, bearing: 0, duration: 1400 });
  }

  function renderChips(data) {
    var regs = [['all', 'All']];
    var seen = {};
    data.forEach(function (r) { if (!seen[r.region]) { seen[r.region] = 1; regs.push([r.region, r.region_label]); } });
    chipsEl.innerHTML = '';
    regs.forEach(function (x) {
      var b = document.createElement('button');
      b.className = 'chip' + (x[0] === region ? ' on' : '');
      b.textContent = x[1];
      b.addEventListener('click', function () {
        region = x[0];
        Array.prototype.forEach.call(chipsEl.children, function (c) { c.classList.remove('on'); });
        b.classList.add('on');
        applyFilter();
      });
      chipsEl.appendChild(b);
    });
  }

  function renderList() {
    listEl.innerHTML = '';
    var list = visible();
    $('map-count').textContent = '3D terrain · ' + list.length + ' tracks';
    list.forEach(function (r) {
      var li = document.createElement('li');
      if (selected === r) li.className = 'sel';
      li.innerHTML = '<button><span class="dot" style="background:' + r._color + '"></span><span>' +
        '<span class="nm"></span><span class="mt">' + r.distance_km + ' km · ' + r.elevation_gain_m + ' hm · ' + r.region_label + '</span></span></button>';
      li.querySelector('.nm').textContent = r.name;
      li.firstChild.addEventListener('click', function () { select(r); });
      listEl.appendChild(li);
    });
  }

  function setBase(name) {
    BASES.forEach(function (b) { map.setLayoutProperty(b, 'visibility', b === name ? 'visible' : 'none'); });
    Array.prototype.forEach.call($('base-seg').children, function (b) {
      b.classList.toggle('on', b.dataset.base === name);
    });
  }

  function setTerrain(on) {
    terrainOn = on;
    map.setTerrain(on ? { source: 'dem', exaggeration: exag } : null);
    $('btn-3d').classList.toggle('on', on);
    map.easeTo({ pitch: on ? 60 : 0, duration: 800 });
  }

  function stopOrbit() {
    orbiting = false;
    $('btn-orbit').classList.remove('on');
  }

  function startOrbit() {
    orbiting = true;
    $('btn-orbit').classList.add('on');
    if (map.getPitch() < 40) map.setPitch(60);
    var last = performance.now();
    (function step(now) {
      if (!orbiting) return;
      map.setBearing(map.getBearing() + (now - last) * 0.012);
      last = now;
      requestAnimationFrame(step);
    })(last);
  }

  function deselect() {
    selected = null;
    stopOrbit();
    profile = null;
    if (cursorMarker) { cursorMarker.remove(); cursorMarker = null; }
    map.setFilter('routes-sel', ['==', ['get', 'path'], '']);
    infoPanel.hidden = true;
    renderList();
  }

  function select(r) {
    if (!r) return;
    if (selected === r) { deselect(); return; }
    selected = r;
    stopOrbit();
    map.setFilter('routes-sel', ['==', ['get', 'path'], r.path]);
    map.setPaintProperty('routes-sel', 'line-color', r._color);

    infoName.textContent = r.name;
    infoRegion.textContent = r.region_label;
    infoDist.textContent = r.distance_km + ' km';
    infoEle.textContent = r.elevation_gain_m + ' hm';
    infoMax.textContent = '…';
    infoLink.href = r.path;
    infoLink.setAttribute('download', '');
    infoPanel.hidden = false;
    drawProfile(null);
    renderList();

    var b = r.bbox;
    map.fitBounds([[b[1], b[0]], [b[3], b[2]]], {
      padding: { top: 70, bottom: 60, left: 40, right: 40 },
      pitch: terrainOn ? 62 : 0, bearing: terrainOn ? -20 : 0, duration: 2000, maxZoom: 13
    });
    map.once('idle', function () { sampleProfile(r, 0); });
  }

  /* Elevation profile: sample terrain under the route once DEM tiles are loaded */
  function sampleProfile(r, attempt) {
    if (selected !== r) return;
    var cum = [0], i;
    for (i = 1; i < r.polyline.length; i++) cum.push(cum[i - 1] + hav(r.polyline[i - 1], r.polyline[i]));
    var scale = r.distance_km / (cum[cum.length - 1] || 1);
    var pts = [], missing = 0;
    for (i = 0; i < r.polyline.length; i++) {
      var p = r.polyline[i];
      var e = map.queryTerrainElevation([p[1], p[0]], { exaggerated: false });
      if (e == null) missing++;
      pts.push({ d: cum[i] * scale, e: e, ll: [p[1], p[0]] });
    }
    if (missing > pts.length * 0.3 && attempt < 3) {
      map.once('idle', function () { sampleProfile(r, attempt + 1); });
      return;
    }
    var last = null;
    pts.forEach(function (q) { if (q.e == null) q.e = last; else last = q.e; });
    pts = pts.filter(function (q) { return q.e != null; });
    if (!pts.length) { infoMax.textContent = 'n/a'; return; }
    profile = pts;
    var max = Math.max.apply(null, pts.map(function (q) { return q.e; }));
    infoMax.textContent = Math.round(max) + ' m';
    drawProfile(null);
  }

  function drawProfile(hoverIdx) {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = 90;
    canvas.width = w * dpr; canvas.height = h * dpr;
    var c = canvas.getContext('2d');
    c.scale(dpr, dpr);
    c.clearRect(0, 0, w, h);
    var css = getComputedStyle(document.documentElement);
    var ink = css.getPropertyValue('--ink').trim(), muted = css.getPropertyValue('--muted').trim();
    if (!profile) {
      c.fillStyle = muted; c.font = '10px JetBrains Mono, monospace';
      c.fillText('Loading elevation…', 0, 50); return;
    }
    var minE = Infinity, maxE = -Infinity;
    profile.forEach(function (q) { minE = Math.min(minE, q.e); maxE = Math.max(maxE, q.e); });
    var span = Math.max(maxE - minE, 20), total = profile[profile.length - 1].d || 1;
    var X = function (d) { return d / total * w; };
    var Y = function (e) { return h - 12 - (e - minE) / span * (h - 24); };
    var col = selected._color;
    c.beginPath();
    c.moveTo(0, h);
    profile.forEach(function (q) { c.lineTo(X(q.d), Y(q.e)); });
    c.lineTo(w, h); c.closePath();
    c.globalAlpha = 0.18; c.fillStyle = col; c.fill(); c.globalAlpha = 1;
    c.beginPath();
    profile.forEach(function (q, i) { i ? c.lineTo(X(q.d), Y(q.e)) : c.moveTo(X(q.d), Y(q.e)); });
    c.strokeStyle = col; c.lineWidth = 2; c.stroke();
    c.fillStyle = muted; c.font = '9px JetBrains Mono, monospace';
    c.fillText(Math.round(maxE) + ' m', 0, 9);
    c.fillText(Math.round(minE) + ' m', 0, h - 1);
    if (hoverIdx != null) {
      var q = profile[hoverIdx];
      c.strokeStyle = ink; c.lineWidth = 1;
      c.beginPath(); c.moveTo(X(q.d), 0); c.lineTo(X(q.d), h); c.stroke();
    }
  }

  canvas.addEventListener('mousemove', function (ev) {
    if (!profile) return;
    var rect = canvas.getBoundingClientRect();
    var d = (ev.clientX - rect.left) / rect.width * profile[profile.length - 1].d;
    var lo = 0, hi = profile.length - 1;
    while (lo < hi) { var m = (lo + hi) >> 1; if (profile[m].d < d) lo = m + 1; else hi = m; }
    var q = profile[lo];
    drawProfile(lo);
    tip.hidden = false;
    tip.style.left = Math.min(Math.max(ev.clientX - rect.left, 40), rect.width - 40) + 'px';
    tip.textContent = q.d.toFixed(1) + ' km · ' + Math.round(q.e) + ' m';
    if (!cursorMarker) {
      var el = document.createElement('div'); el.className = 'cursor-dot';
      cursorMarker = new maplibregl.Marker({ element: el });
      cursorMarker.setLngLat(q.ll).addTo(map);
    } else cursorMarker.setLngLat(q.ll);
  });
  canvas.addEventListener('mouseleave', function () {
    tip.hidden = true;
    drawProfile(null);
    if (cursorMarker) { cursorMarker.remove(); cursorMarker = null; }
  });

  function initMap(data) {
    routes = data.filter(function (r) { return r.polyline && r.polyline.length; });
    routes.forEach(function (r) { r._color = colorFor(r.path); byPath[r.path] = r; });

    map = new maplibregl.Map({
      container: 'route-map', style: buildStyle(), center: [10, 47.5], zoom: 4,
      pitch: 45, maxPitch: 80, cooperativeGestures: true
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    map.addControl(new maplibregl.FullscreenControl({ container: document.querySelector('.map-wrapper') }), 'top-right');

    map.on('load', function () {
      map.setTerrain({ source: 'dem', exaggeration: exag });
      map.addLayer({ id: 'hills', type: 'hillshade', source: 'dem',
        paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#1a241c' } }, 'osm');
      map.addSource('routes', { type: 'geojson', data: buildGeo() });
      map.addLayer({ id: 'routes-casing', type: 'line', source: 'routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#fff', 'line-width': 5, 'line-opacity': 0.75 } });
      map.addLayer({ id: 'routes-line', type: 'line', source: 'routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 3 } });
      map.addLayer({ id: 'routes-sel', type: 'line', source: 'routes', filter: ['==', ['get', 'path'], ''],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#b84a28', 'line-width': 7, 'line-blur': 0.5 } });
      // selected route draws above others, with a white core
      map.addLayer({ id: 'routes-sel-core', type: 'line', source: 'routes', filter: ['==', ['get', 'path'], ''],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#fff', 'line-width': 2 } });

      map.on('click', 'routes-line', function (e) {
        var r = byPath[e.features[0].properties.path];
        if (r) select(r);
      });
      map.on('click', function (e) {
        if (!map.queryRenderedFeatures(e.point, { layers: ['routes-line'] }).length && selected) deselect();
      });
      map.on('mouseenter', 'routes-line', function () { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'routes-line', function () { map.getCanvas().style.cursor = ''; });
      ['mousedown', 'wheel', 'touchstart'].forEach(function (ev) { map.on(ev, stopOrbit); });

      // keep the core line in sync with the highlight filter
      var origSet = map.setFilter.bind(map);
      map.setFilter = function (id, f) {
        origSet(id, f);
        if (id === 'routes-sel') origSet('routes-sel-core', f);
        return map;
      };

      renderChips(routes);
      renderList();
      toolsEl.hidden = false;
      mapEl.classList.remove('is-loading');
      fitAll();
      if (pending) { select(byPath[pending]); pending = null; }
    });
  }

  $('base-seg').addEventListener('click', function (e) {
    if (e.target.dataset.base && map) setBase(e.target.dataset.base);
  });
  $('btn-3d').addEventListener('click', function () { if (map) setTerrain(!terrainOn); });
  $('btn-orbit').addEventListener('click', function () { if (!map) return; orbiting ? stopOrbit() : startOrbit(); });
  $('btn-fit').addEventListener('click', function () { if (map) { stopOrbit(); fitAll(); } });
  $('exag').addEventListener('input', function (e) {
    exag = parseFloat(e.target.value);
    if (map && terrainOn) map.setTerrain({ source: 'dem', exaggeration: exag });
  });
  infoClose.addEventListener('click', function (e) { e.stopPropagation(); if (map) deselect(); });
  window.addEventListener('resize', function () { if (profile) drawProfile(null); });

  function boot() {
    if (booted) return;
    booted = true;
    var p = window.routesPromise || fetch('routes.json').then(function (r) { return r.json(); });
    p.then(function (d) { initMap(d.routes); }).catch(function (err) {
      console.error('Failed to load routes.json', err);
      mapEl.classList.remove('is-loading');
    });
  }

  document.addEventListener('route:preview', function (e) {
    if (!booted) { pending = e.detail.path; boot(); }
    else if (map && map.loaded() && byPath[e.detail.path]) { if (selected !== byPath[e.detail.path]) select(byPath[e.detail.path]); }
    else pending = e.detail.path;
  });

  if ('IntersectionObserver' in window) {
    var obs = new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) { obs.disconnect(); boot(); }
    }, { threshold: 0.1 });
    obs.observe(mapEl);
  } else boot();
}());
