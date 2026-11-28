(function () {
  'use strict';

  var searchInput = document.getElementById('route-search');
  var pillsEl = document.getElementById('filter-pills');
  var routesGrid = document.querySelector('.routes');
  var countEl = document.getElementById('route-count');
  var noResults = document.querySelector('.no-results');
  var mapSection = document.getElementById('map-section');
  var collapsed = true;
  var showMoreBtn = document.createElement('button');
  showMoreBtn.className = 'show-more-btn';
  showMoreBtn.addEventListener('click', function () { collapsed = false; render(); });
  routesGrid.parentNode.insertBefore(showMoreBtn, routesGrid.nextSibling);

  function stars(n) { return n ? '★'.repeat(n) + '<span class="off">' + '★'.repeat(5 - n) + '</span>' : ''; }

  function buildCard(r, i) {
    var a = document.createElement('a');
    a.className = 'route';
    a.href = '#map-section';
    a.innerHTML =
      '<div class="route-header"><span class="route-number">No. ' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="route-region">' + RB.esc(r.region_label) + '</span></div>' +
      '<h3 class="route-name">' + (r.favorite ? '<span class="fav">♥</span> ' : '') + RB.esc(r.name) + '</h3>' +
      '<div class="route-stats">' +
        '<div class="stat"><span class="stat-label">Distance</span><span class="stat-value">' + r.distance_km + ' km</span></div>' +
        '<div class="stat"><span class="stat-label">Elevation</span><span class="stat-value">' + r.elevation_gain_m + ' hm</span></div>' +
      '</div>' +
      '<div class="route-footer"><span class="surface"><span class="stars sm">' + stars(r.rating) + '</span>' +
        (r.memory_count ? ' ' + r.memory_count + ' ' + (r.memory_count === 1 ? 'memory' : 'memories') : '') + '</span>' +
        '<span class="download">→ Map</span></div>';
    a.addEventListener('click', function (e) {
      e.preventDefault();
      RB.preview(r.id);
      if (mapSection) mapSection.scrollIntoView({ behavior: 'smooth' });
    });
    return a;
  }

  function renderPills() {
    pillsEl.innerHTML = '';
    RB.filters().forEach(function (f) {
      var b = document.createElement('button');
      b.className = 'filter-btn' + (f.id === RB.filter ? ' active' : '');
      b.textContent = f.label;
      b.addEventListener('click', function () { collapsed = true; RB.setFilter(f.id); });
      pillsEl.appendChild(b);
    });
  }

  function render() {
    var q = searchInput.value.trim().toLowerCase();
    var matching = RB.visible().filter(function (r) {
      return !q || (r.name + ' ' + r.base_name + ' ' + r.region_label).toLowerCase().indexOf(q) >= 0;
    });
    Array.prototype.slice.call(routesGrid.querySelectorAll('.route')).forEach(function (c) { c.remove(); });
    var limit = collapsed ? Math.min(6, matching.length) : matching.length;
    matching.slice(0, limit).forEach(function (r, i) { routesGrid.insertBefore(buildCard(r, i), noResults); });
    var more = collapsed && matching.length > limit;
    showMoreBtn.hidden = !more;
    if (more) showMoreBtn.textContent = 'Show all ' + matching.length + ' routes';
    routesGrid.style.marginBottom = more ? '0' : '4rem';
    noResults.style.display = matching.length === 0 ? 'block' : 'none';
    countEl.textContent = matching.length + ' routes';
  }

  searchInput.addEventListener('input', function () { collapsed = true; render(); });
  document.addEventListener('rb:changed', function () { renderPills(); render(); });
  document.addEventListener('rb:filter', function () { renderPills(); render(); });
  RB.ready.catch(function (err) { console.error(err); noResults.style.display = 'block'; });
}());
