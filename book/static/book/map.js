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
  var memForm = $('mem-form'), memList = $('mem-list'), lightbox = $('lightbox');

  var BASES = ['topo', 'sat', 'osm'];
  var map = null, booted = false, mapReady = false;
  var selected = null, pending = null;
  var exag = 1.5, terrainOn = true, orbiting = false, profile = null, cursorMarker = null;
  var memories = [], memMarkers = [], editing = null, pinning = false, pin = null, pinMarker = null;
  var QUICK = ['☕ Coffee', '🍰 Cake', '🍺 Beer', '🥪 Lunch', '🍝 Pasta', '🍦 Ice cream', '💧 Water', '🍎 Fruit'];

  document.body.classList.toggle('is-auth', RB.authenticated);
  RB.ready.then(function () { document.body.classList.toggle('is-auth', RB.authenticated); });

  /* ---------- helpers ---------- */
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

  function geo() {
    return {
      type: 'FeatureCollection',
      features: RB.visible().filter(function (r) { return r.polyline.length; }).map(function (r) {
        return {
          type: 'Feature', id: r.id,
          properties: { id: r.id, color: r._color },
          geometry: { type: 'LineString', coordinates: r.polyline.map(function (p) { return [p[1], p[0]]; }) }
        };
      })
    };
  }

  function syncSource() {
    if (!mapReady) return;
    map.getSource('routes').setData(geo());
    var sel = selected ? selected.id : -1;
    map.setFilter('routes-sel', ['==', ['get', 'id'], sel]);
    map.setFilter('routes-sel-core', ['==', ['get', 'id'], sel]);
    if (selected) map.setPaintProperty('routes-sel', 'line-color', selected._color);
  }

  function fitAll() {
    var b = null;
    RB.visible().forEach(function (r) {
      if (!r.bbox || !r.bbox.length) return;
      var a = [r.bbox[1], r.bbox[0]], c = [r.bbox[3], r.bbox[2]];
      if (!b) b = new maplibregl.LngLatBounds(a, c); else { b.extend(a); b.extend(c); }
    });
    if (b) map.fitBounds(b, { padding: 60, pitch: terrainOn ? 45 : 0, bearing: 0, duration: 1400 });
  }

  /* ---------- sidebar ---------- */
  function renderChips() {
    chipsEl.innerHTML = '';
    RB.filters().forEach(function (f) {
      var b = document.createElement('button');
      b.className = 'chip' + (f.id === RB.filter ? ' on' : '');
      b.textContent = f.label;
      b.addEventListener('click', function () { RB.setFilter(f.id); });
      chipsEl.appendChild(b);
    });
  }

  function renderList() {
    listEl.innerHTML = '';
    var list = RB.visible();
    $('map-count').textContent = '3D terrain · ' + list.length + ' tracks';
    list.forEach(function (r) {
      var li = document.createElement('li');
      if (selected && selected.id === r.id) li.className = 'sel';
      li.innerHTML = '<button><span class="dot" style="background:' + r._color + '"></span><span>' +
        '<span class="nm">' + (r.favorite ? '♥ ' : '') + RB.esc(r.name) + '</span>' +
        '<span class="mt">' + r.distance_km + ' km · ' + r.elevation_gain_m + ' hm' +
        (r.memory_count ? ' · ' + r.memory_count + ' ✎' : '') + '</span></span></button>';
      li.firstChild.addEventListener('click', function () { select(r.id); });
      listEl.appendChild(li);
    });
  }

  /* ---------- map controls ---------- */
  function setBase(name) {
    BASES.forEach(function (b) { map.setLayoutProperty(b, 'visibility', b === name ? 'visible' : 'none'); });
    Array.prototype.forEach.call($('base-seg').children, function (b) { b.classList.toggle('on', b.dataset.base === name); });
  }

  function setTerrain(on) {
    terrainOn = on;
    map.setTerrain(on ? { source: 'dem', exaggeration: exag } : null);
    $('btn-3d').classList.toggle('on', on);
    map.easeTo({ pitch: on ? 60 : 0, duration: 800 });
  }

  function stopOrbit() { orbiting = false; $('btn-orbit').classList.remove('on'); }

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

  /* ---------- selection ---------- */
  function deselect() {
    selected = null;
    stopOrbit();
    profile = null;
    cancelMemForm();
    clearMemMarkers();
    if (cursorMarker) { cursorMarker.remove(); cursorMarker = null; }
    infoPanel.hidden = true;
    RB.selectedId = null;
    syncSource();
    renderList();
  }

  function paintInfo() {
    var r = selected;
    infoName.textContent = r.name;
    infoRegion.textContent = r.region_label + (r.mine ? ' · uploaded by you' : '');
    infoDist.textContent = r.distance_km + ' km';
    infoEle.textContent = r.elevation_gain_m + ' hm';
    infoLink.href = r.href;
    infoLink.setAttribute('download', '');
    $('btn-fav').textContent = r.favorite ? '♥' : '♡';
    $('btn-fav').classList.toggle('on', r.favorite);
    $('btn-hide').textContent = r.hidden ? 'Unhide' : 'Hide';
    $('btn-del').hidden = !r.mine;
    var s = $('stars');
    s.innerHTML = '';
    for (var i = 1; i <= 5; i++) {
      (function (n) {
        var b = document.createElement('button');
        b.textContent = '★';
        b.className = n <= r.rating ? 'on' : '';
        b.addEventListener('click', function () { patch({ rating: r.rating === n ? 0 : n }); });
        s.appendChild(b);
      })(i);
    }
    var notes = $('route-notes');
    if (document.activeElement !== notes) notes.value = r.notes || '';
  }

  function select(id) {
    var r = RB.byId[id];
    if (!r) return;
    if (selected && selected.id === id) { deselect(); return; }
    stopOrbit();
    cancelMemForm();
    selected = r;
    RB.selectedId = id;
    infoMax.textContent = '…';
    infoPanel.hidden = false;
    paintInfo();
    drawProfile(null);
    syncSource();
    renderList();
    loadMemories();

    var b = r.bbox;
    map.fitBounds([[b[1], b[0]], [b[3], b[2]]], {
      padding: { top: 70, bottom: 60, left: 400, right: 40 },
      pitch: terrainOn ? 62 : 0, bearing: terrainOn ? -20 : 0, duration: 2000, maxZoom: 13
    });
    map.once('idle', function () { sampleProfile(r, 0); });
  }

  /* ---------- personalise: rename, rate, favourite, hide, notes ---------- */
  function patch(d) {
    var id = selected.id;
    return RB.api('PATCH', '/api/routes/' + id + '/', d).then(function (fresh) {
      RB.update(fresh);
      if (selected && selected.id === id) { selected = RB.byId[id]; paintInfo(); }
    }).catch(function (e) { alert(e.message); });
  }

  $('btn-rename').addEventListener('click', function () {
    var n = prompt('Name this route your way (empty = original name):', selected.name);
    if (n !== null) patch({ custom_name: n });
  });
  $('btn-fav').addEventListener('click', function () { patch({ favorite: !selected.favorite }); });
  $('btn-hide').addEventListener('click', function () {
    var wasHidden = selected.hidden;
    patch({ hidden: !wasHidden }).then(function () { if (!wasHidden) deselect(); });
  });
  $('btn-del').addEventListener('click', function () {
    if (!confirm('Delete this uploaded route and all its memories?')) return;
    var id = selected.id;
    RB.api('DELETE', '/api/routes/' + id + '/delete/').then(function () { deselect(); RB.remove(id); })
      .catch(function (e) { alert(e.message); });
  });
  var notesTimer = null;
  $('route-notes').addEventListener('input', function (e) {
    clearTimeout(notesTimer);
    var v = e.target.value, id = selected.id;
    notesTimer = setTimeout(function () {
      RB.api('PATCH', '/api/routes/' + id + '/', { notes: v }).then(function (f) { RB.byId[id].notes = f.notes; });
    }, 600);
  });

  var upload = $('gpx-upload');
  if (upload) upload.addEventListener('change', function () {
    if (!upload.files.length) return;
    var fd = new FormData();
    fd.append('gpx', upload.files[0]);
    RB.api('POST', '/api/routes/upload/', fd).then(function (r) {
      RB.update(r);
      RB.setFilter('all');
      select(r.id);
    }).catch(function (e) { alert(e.message); }).then(function () { upload.value = ''; });
  });

  /* ---------- memories ---------- */
  function fmtDate(d) {
    return d ? new Date(d + 'T00:00').toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }

  function clearMemMarkers() { memMarkers.forEach(function (m) { m.remove(); }); memMarkers = []; }

  function loadMemories() {
    memories = [];
    renderMemories();
    if (!RB.authenticated) return;
    var id = selected.id;
    RB.api('GET', '/api/routes/' + id + '/memories/').then(function (d) {
      if (!selected || selected.id !== id) return;
      memories = d.memories;
      renderMemories();
    });
  }

  function renderMemories() {
    memList.innerHTML = '';
    clearMemMarkers();
    memories.forEach(function (m) {
      var el = document.createElement('article');
      el.className = 'mem';
      el.innerHTML =
        '<div class="mem-meta">' + (fmtDate(m.date) || 'Undated') + (m.lat != null ? ' · 📍' : '') +
        '<span class="mem-actions"><button data-a="edit">Edit</button><button data-a="del">Delete</button></span></div>' +
        (m.text ? '<p></p>' : '') +
        (m.consumed.length ? '<div class="tags">' + m.consumed.map(function (c) { return '<span>' + RB.esc(c) + '</span>'; }).join('') + '</div>' : '') +
        (m.images.length ? '<div class="thumbs">' + m.images.map(function (i) { return '<img src="' + i.url + '" alt="" loading="lazy">'; }).join('') + '</div>' : '');
      if (m.text) el.querySelector('p').textContent = m.text;
      el.querySelector('[data-a=edit]').addEventListener('click', function () { openMemForm(m); });
      el.querySelector('[data-a=del]').addEventListener('click', function () {
        if (!confirm('Delete this memory?')) return;
        RB.api('DELETE', '/api/memories/' + m.id + '/').then(function () { refreshAfterMemory(); });
      });
      Array.prototype.forEach.call(el.querySelectorAll('.thumbs img'), function (img) {
        img.addEventListener('click', function () { lightbox.querySelector('img').src = img.src; lightbox.hidden = false; });
      });
      memList.appendChild(el);

      if (m.lat != null && m.lon != null) {
        var dot = document.createElement('div');
        dot.className = 'mem-pin';
        dot.textContent = m.images.length ? '📷' : '✎';
        var mk = new maplibregl.Marker({ element: dot }).setLngLat([m.lon, m.lat])
          .setPopup(new maplibregl.Popup({ offset: 14 }).setText((m.text || m.consumed.join(', ') || 'Memory').slice(0, 140)))
          .addTo(map);
        memMarkers.push(mk);
      }
    });
  }

  function refreshAfterMemory() {
    RB.load().then(function () { selected = RB.byId[selected.id]; paintInfo(); });
    loadMemories();
  }

  /* memory form */
  QUICK.forEach(function (q) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = q;
    b.addEventListener('click', function () {
      var inp = memForm.elements.consumed;
      var parts = inp.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      var i = parts.indexOf(q);
      if (i >= 0) parts.splice(i, 1); else parts.push(q);
      inp.value = parts.join(', ');
    });
    $('quick').appendChild(b);
  });

  function setPin(ll) {
    pin = ll;
    if (pinMarker) { pinMarker.remove(); pinMarker = null; }
    if (ll) {
      var d = document.createElement('div'); d.className = 'mem-pin new'; d.textContent = '📍';
      pinMarker = new maplibregl.Marker({ element: d }).setLngLat([ll.lng, ll.lat]).addTo(map);
    }
    var st = $('pin-status');
    st.hidden = !pinning && !ll;
    st.textContent = pinning ? 'Click the map to drop the pin…' : (ll ? 'Pinned at ' + ll.lat.toFixed(4) + ', ' + ll.lng.toFixed(4) : '');
    mapEl.style.cursor = pinning ? 'crosshair' : '';
  }

  function openMemForm(m) {
    editing = m || null;
    memForm.reset();
    $('mem-previews').innerHTML = '';
    $('mem-error').hidden = true;
    pinning = false;
    setPin(m && m.lat != null ? { lat: m.lat, lng: m.lon } : null);
    if (m) {
      memForm.elements.text.value = m.text;
      memForm.elements.consumed.value = m.consumed.join(', ');
      memForm.elements.date.value = m.date || '';
    } else {
      memForm.elements.date.value = selected.ridden_on || new Date().toISOString().slice(0, 10);
    }
    var ex = $('mem-existing');
    ex.innerHTML = '';
    (m ? m.images : []).forEach(function (i) {
      var w = document.createElement('div'); w.className = 'thumb';
      w.innerHTML = '<img src="' + i.url + '" alt=""><button type="button" title="Remove photo">×</button>';
      w.querySelector('button').addEventListener('click', function () {
        RB.api('DELETE', '/api/images/' + i.id + '/').then(function () { w.remove(); m.images = m.images.filter(function (x) { return x.id !== i.id; }); });
      });
      ex.appendChild(w);
    });
    memForm.hidden = false;
    memForm.elements.text.focus();
  }

  function cancelMemForm() {
    pinning = false;
    setPin(null);
    editing = null;
    memForm.hidden = true;
  }

  $('btn-add-mem').addEventListener('click', function () { memForm.hidden ? openMemForm(null) : cancelMemForm(); });
  $('mem-cancel').addEventListener('click', cancelMemForm);
  $('btn-pin').addEventListener('click', function () {
    pinning = !pinning;
    setPin(pin);
    if (pinning && map.getPitch() > 0) map.easeTo({ pitch: 0, duration: 600 });
  });

  memForm.elements.images.addEventListener('change', function (e) {
    var box = $('mem-previews');
    box.innerHTML = '';
    Array.prototype.forEach.call(e.target.files, function (f) {
      var w = document.createElement('div'); w.className = 'thumb';
      var img = document.createElement('img'); img.src = URL.createObjectURL(f);
      w.appendChild(img); box.appendChild(w);
    });
  });

  memForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var fd = new FormData(memForm);
    if (pin) { fd.set('lat', pin.lat); fd.set('lon', pin.lng); }
    var url = editing ? '/api/memories/' + editing.id + '/' : '/api/routes/' + selected.id + '/memories/';
    var btn = $('mem-save'); btn.disabled = true;
    RB.api('POST', url, fd).then(function () {
      cancelMemForm();
      refreshAfterMemory();
    }).catch(function (err) {
      var el = $('mem-error'); el.textContent = err.message; el.hidden = false;
    }).then(function () { btn.disabled = false; });
  });

  lightbox.addEventListener('click', function () { lightbox.hidden = true; });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') lightbox.hidden = true; });

  /* ---------- elevation profile (sampled from terrain) ---------- */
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
    infoMax.textContent = Math.round(Math.max.apply(null, pts.map(function (q) { return q.e; }))) + ' m';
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
    c.beginPath(); c.moveTo(0, h);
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

  /* ---------- map boot ---------- */
  function initMap() {
    map = new maplibregl.Map({
      container: 'route-map', style: buildStyle(), center: [10, 47.5], zoom: 4,
      pitch: 45, maxPitch: 80, cooperativeGestures: true
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    map.addControl(new maplibregl.FullscreenControl({ container: document.querySelector('.map-wrapper') }), 'top-right');

    map.once('style.load', function () {
      map.setTerrain({ source: 'dem', exaggeration: exag });
      map.addLayer({ id: 'hills', type: 'hillshade', source: 'dem',
        paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#1a241c' } }, 'osm');
      map.addSource('routes', { type: 'geojson', data: geo() });
      var line = { 'line-join': 'round', 'line-cap': 'round' };
      map.addLayer({ id: 'routes-casing', type: 'line', source: 'routes', layout: line,
        paint: { 'line-color': '#fff', 'line-width': 5, 'line-opacity': 0.75 } });
      map.addLayer({ id: 'routes-line', type: 'line', source: 'routes', layout: line,
        paint: { 'line-color': ['get', 'color'], 'line-width': 3 } });
      map.addLayer({ id: 'routes-sel', type: 'line', source: 'routes', filter: ['==', ['get', 'id'], -1], layout: line,
        paint: { 'line-color': '#b84a28', 'line-width': 7, 'line-blur': 0.5 } });
      map.addLayer({ id: 'routes-sel-core', type: 'line', source: 'routes', filter: ['==', ['get', 'id'], -1], layout: line,
        paint: { 'line-color': '#fff', 'line-width': 2 } });

      map.on('click', function (e) {
        if (pinning) {
          pinning = false;
          setPin(e.lngLat);
          return;
        }
        var f = map.queryRenderedFeatures(e.point, { layers: ['routes-line'] });
        if (f.length) select(f[0].properties.id);
        else if (selected && memForm.hidden) deselect();
      });
      map.on('mouseenter', 'routes-line', function () { if (!pinning) map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'routes-line', function () { if (!pinning) map.getCanvas().style.cursor = ''; });
      ['mousedown', 'wheel', 'touchstart'].forEach(function (ev) { map.on(ev, stopOrbit); });

      mapReady = true;
      renderChips();
      renderList();
      toolsEl.hidden = false;
      mapEl.classList.remove('is-loading');
      fitAll();
      if (pending != null) { select(pending); pending = null; }
    });
  }

  $('base-seg').addEventListener('click', function (e) { if (e.target.dataset.base && map) setBase(e.target.dataset.base); });
  $('btn-3d').addEventListener('click', function () { if (map) setTerrain(!terrainOn); });
  $('btn-orbit').addEventListener('click', function () { if (map) { orbiting ? stopOrbit() : startOrbit(); } });
  $('btn-fit').addEventListener('click', function () { if (map) { stopOrbit(); fitAll(); } });
  $('exag').addEventListener('input', function (e) {
    exag = parseFloat(e.target.value);
    if (map && terrainOn) map.setTerrain({ source: 'dem', exaggeration: exag });
  });
  infoClose.addEventListener('click', function (e) { e.stopPropagation(); if (map) deselect(); });
  window.addEventListener('resize', function () { if (profile) drawProfile(null); });

  document.addEventListener('rb:changed', function () {
    if (!mapReady) return;
    if (selected && !RB.byId[selected.id]) { deselect(); }
    renderChips(); renderList(); syncSource();
  });
  document.addEventListener('rb:filter', function () {
    if (!mapReady) return;
    renderChips(); renderList(); syncSource();
    if (selected && !RB.matches(selected)) deselect();
    fitAll();
  });

  function boot() {
    if (booted) return;
    booted = true;
    RB.ready.then(initMap).catch(function (err) {
      console.error(err);
      mapEl.classList.remove('is-loading');
    });
  }

  document.addEventListener('route:preview', function (e) {
    if (!booted) { pending = e.detail.id; boot(); }
    else if (mapReady) { if (!selected || selected.id !== e.detail.id) select(e.detail.id); }
    else pending = e.detail.id;
  });

  if ('IntersectionObserver' in window) {
    var obs = new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) { obs.disconnect(); boot(); }
    }, { threshold: 0.1 });
    obs.observe(mapEl);
  } else boot();
}());
