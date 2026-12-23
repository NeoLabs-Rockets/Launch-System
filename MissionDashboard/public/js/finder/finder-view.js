// Launch site finder: settings, map and results. The server does the search.
import { postJson } from '../lib/async.js';
import { el, escapeHtml, on, setBanner, setText } from '../lib/dom.js';
import { clamp, haversineKm } from '../lib/math.js';
import { readJson, writeJson } from '../lib/storage.js';

const SETTINGS_KEY = 'neolabs.locationFinder.settings';
// Fixed colours: map tiles look the same in light and dark.
const SITE_COLOR = '#2f8a46', AREA_COLOR = '#b07d2b';
const GOOD_SCORE = 78, FAIR_SCORE = 62;
const KM_PER_DEGREE = 111.32;

/** Hazard -> name in the results. Its fields are lf-en-<key> and lf-<key>. */
const HAZARDS = {
  road: 'road', highway: 'highway', power: 'power line', housing: 'housing', settlement: 'settlement',
  rail: 'rail', airport: 'airport', trees: 'trees', public: 'public area', water: 'water'
};

const showStatus = (title, detail, tone) => setBanner('finder-banner', 'finder-status', 'finder-detail', { title, detail, tone });
// An empty field would become 0, a real coordinate.
const coordinate = id => el(id).value === '' ? NaN : Number(el(id).value);
const position = ({ lat, lon }) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
const satelliteUrl = ({ lat, lon }) => `https://earth.google.com/web/@${lat.toFixed(5)},${lon.toFixed(5)},0a,500d,0h,0t,0r`;

/** knownLocation(): { lat, lon } of the dashboard, or null. */
export function createFinderView({ knownLocation }) {
  const fields = [...document.querySelectorAll('#view-finder input, #view-finder select')];
  let map = null, center = null, siteLayer = null, areaLayer = null;
  let markers = [];

  /* ── Settings ── */

  function restore() {
    const saved = readJson(SETTINGS_KEY) || {};
    if (String(saved['lf-highway']) === '600') saved['lf-highway'] = '3000'; // former default, too close
    for (const field of fields) {
      if (!(field.id in saved)) continue;
      if (field.type === 'checkbox') field.checked = !!saved[field.id];
      else if (saved[field.id] !== '') field.value = saved[field.id];
    }
  }

  const persist = () => writeJson(SETTINGS_KEY, Object.fromEntries(fields.map(f => [f.id, f.type === 'checkbox' ? f.checked : f.value])));

  function readSettings() {
    const number = (id, min, max) => clamp(Number(el(id).value), min, max);
    const keys = Object.keys(HAZARDS);
    return {
      lat: coordinate('lf-lat'), lon: coordinate('lf-lon'), radiusKm: number('lf-radius', 1, 15),
      spacingM: number('lf-spacing', 120, 1000), minScore: number('lf-minscore', 0, 100), results: number('lf-results', 5, 60),
      sort: el('lf-sort').value, fieldPref: el('lf-fieldpref').value,
      enabled: Object.fromEntries(keys.map(key => [key, el(`lf-en-${key}`).checked])),
      buffers: Object.fromEntries(keys.map(key => [key, number(`lf-${key}`, 10, 12000)]))
    };
  }

  /* ── Map ── */

  function openMap() {
    if (map) return;
    if (!window.L) return showStatus('The map did not load', 'Check your internet connection, then reload.', 'bad');
    map = L.map('finder-map').setView([51.1657, 10.4515], 6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
    areaLayer = L.layerGroup().addTo(map);
    siteLayer = L.layerGroup().addTo(map);
    map.on('click', ({ latlng }) => setCenter(latlng.lat, latlng.lng));
    if (Number.isFinite(coordinate('lf-lat')) && Number.isFinite(coordinate('lf-lon'))) showCenter(true);
  }

  function setCenter(lat, lon) {
    el('lf-lat').value = lat.toFixed(5);
    el('lf-lon').value = lon.toFixed(5);
    persist();
    showCenter(true);
  }

  function showCenter(pan = false) {
    const { lat, lon, radiusKm } = readSettings();
    if (!map || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (center) center.setLatLng([lat, lon]);
    else center = L.marker([lat, lon]).addTo(map).bindPopup('Search center');
    areaLayer.clearLayers();
    L.circle([lat, lon], { radius: radiusKm * 1000, color: AREA_COLOR, fillColor: AREA_COLOR, fillOpacity: 0.04, weight: 1 }).addTo(areaLayer);
    if (pan) map.setView([lat, lon], Math.max(map.getZoom(), 12));
  }

  function locate() {
    if (!navigator.geolocation) return showStatus('Location unavailable', 'Enter coordinates or click the map.', 'warn');
    showStatus('Finding your location', '', 'warn');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { setCenter(coords.latitude, coords.longitude); showStatus('Location ready', 'Press Find sites to start.', 'ok'); },
      () => showStatus('Location unavailable', 'Enter coordinates or click the map.', 'warn'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  function renderMap({ lat, lon, radiusKm, spacingM }, sites, area) {
    markers = [];
    if (!map) return;
    siteLayer.clearLayers();
    showCenter();
    for (const spot of area) {
      L.circle([spot.lat, spot.lon], { radius: spacingM * 0.72, stroke: false, fillColor: SITE_COLOR, fillOpacity: 0.28 }).addTo(siteLayer);
    }
    markers = sites.map((site, i) => site.score < GOOD_SCORE ? null : L.circleMarker([site.lat, site.lon], {
      radius: i ? 6 : 9, color: SITE_COLOR, fillColor: SITE_COLOR, fillOpacity: 0.75, weight: 2
    }).addTo(siteLayer).bindPopup(`<b>#${i + 1} · score ${site.score}</b><br>${position(site)}<br>${site.risks.map(escapeHtml).join('<br>')}<br>
      <a href="${satelliteUrl(site)}" target="_blank" rel="noopener">Open in Google Earth</a>`));
    const dLat = radiusKm / KM_PER_DEGREE, dLon = dLat / Math.max(0.2, Math.cos(lat * Math.PI / 180));
    map.fitBounds([[lat - dLat, lon - dLon], [lat + dLat, lon + dLon]], { padding: [24, 24] });
  }

  /* ── Results ── */

  const row = (site, i, from) => `<tr>
    <td><span class="score-pill ${site.score >= GOOD_SCORE ? 'good' : site.score >= FAIR_SCORE ? 'warn' : 'bad'}">${site.score}</span></td>
    <td>${haversineKm(from.lat, from.lon, site.lat, site.lon).toFixed(2)} km</td>
    <td class="muted">${escapeHtml(site.risks.slice(0, 4).join(' · '))}</td>
    <td>${Number.isFinite(site.nearest.field) ? `${Math.round(site.nearest.field)} m` : '—'}</td>
    <td class="mono">${position(site)}</td>
    <td><button class="lf-focus" data-site="${i}" type="button">Show</button> <a href="${satelliteUrl(site)}" target="_blank" rel="noopener">Satellite</a></td>
  </tr>`;

  function renderResults(settings, sites, featureCounts) {
    setText('lf-summary', `${sites.length} ${sites.length === 1 ? 'site' : 'sites'} with a score of ${Math.max(GOOD_SCORE, settings.minScore)} or more`);
    el('lf-results-table').innerHTML = sites.length
      ? `<table><thead><tr><th>Score</th><th>Distance</th><th>Closest hazards</th><th>Open field</th><th>Coordinates</th><th></th></tr></thead>
         <tbody>${sites.map((site, i) => row(site, i, settings)).join('')}</tbody></table>`
      : '<div class="empty-state">No suitable site here. Try a larger search radius or another location.</div>';
    el('lf-results-table').onclick = ({ target }) => {
      if (!target.dataset.site || !map) return;
      const site = sites[target.dataset.site];
      map.setView([site.lat, site.lon], Math.max(map.getZoom(), 15));
      markers[target.dataset.site]?.openPopup();
      el('finder-map').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    const chips = Object.entries({ field: 'open field', ...HAZARDS }).filter(([key]) => featureCounts[key])
      .map(([key, name]) => `<span class="lf-count-chip"><b>${featureCounts[key]}</b> ${name}</span>`);
    el('lf-feature-counts').innerHTML = chips.join('') || '<span class="lf-count-chip">Nothing mapped here</span>';
    el('finder-feature-card').hidden = false;
  }

  async function search() {
    const settings = readSettings();
    if (!Number.isFinite(settings.lat) || !Number.isFinite(settings.lon)) {
      return showStatus('No center point', 'Use your location, enter coordinates, or click the map.', 'bad');
    }
    persist();
    showStatus('Searching', 'Loading map data. This can take a minute.', 'warn');
    el('lf-analyze').disabled = true;
    try {
      const response = await postJson('/api/finder-analysis', settings);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { candidates = [], green = [], featureCounts = {}, featureCount = 0, cached } = await response.json();
      renderMap(settings, candidates, green);
      renderResults(settings, candidates, featureCounts);
      showStatus(cached ? 'Done, with saved map data' : 'Done', `${featureCount} map features checked.`, cached ? 'warn' : 'ok');
    } catch (error) {
      console.error('[finder]', error);
      showStatus('Could not load the map data', 'Try a smaller radius, or again later.', 'bad');
      el('lf-results-table').innerHTML = '<div class="empty-state">Could not load the map data.</div>';
    }
    el('lf-analyze').disabled = false;
  }

  restore();
  on('lf-locate', 'click', locate);
  on('lf-analyze', 'click', search);
  for (const field of fields) field.addEventListener('change', () => { persist(); showCenter(); });

  return {
    onShow() {
      openMap();
      setTimeout(() => map?.invalidateSize(), 80);
      if (Number.isFinite(coordinate('lf-lat')) && Number.isFinite(coordinate('lf-lon'))) return;
      const known = knownLocation();
      if (!known) return locate();
      setCenter(known.lat, known.lon);
      showStatus('Location ready', 'Press Find sites to start.', 'ok');
    }
  };
}
