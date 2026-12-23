// Aircraft near the launch site.
import { el, escapeHtml, setText } from '../lib/dom.js';
import { formatAge, formatTime } from '../lib/format.js';
import { compassPoint } from '../lib/math.js';

const NOTE = {
  ratelimited: () => 'Aircraft feed is busy · ',
  cached: age => `Saved ${age} · `,
  error: () => 'Aircraft feed unavailable · '
};

const row = (a, zoneKm) => `<tr>
  <td class="ac-call">${escapeHtml(a.call)}</td>
  <td class="muted">${escapeHtml(a.registration)}</td>
  <td${a.dist < zoneKm ? ' class="ac-dist-close"' : ''}>${a.dist.toFixed(1)} km</td>
  <td>${a.alt != null ? `${Math.round(a.alt)} m` : '—'}</td>
  <td>${a.speedKmh != null ? `${Math.round(a.speedKmh)} km/h` : '—'}</td>
  <td>${a.heading != null ? `${Math.round(a.heading)}° ${compassPoint(a.heading)}` : '—'}</td>
</tr>`;

export function renderAirspace({ aircraft: { data: list, status, updatedAt }, model }) {
  const zoneKm = model.airspaceKeepoutKm;
  const nearby = list.filter(a => a.dist < zoneKm).length;
  // No data is not the same as no aircraft: only claim "Clear" from a real answer.
  const known = status === 'ok' || status === 'cached' || list.length > 0;
  setText('ac-count', (NOTE[status]?.(formatAge(updatedAt)) ?? '') + (list.length
    ? `${list.length} aircraft within 80 km · closest ${list[0].dist.toFixed(1)} km away`
    : updatedAt ? `Updated ${formatTime(updatedAt)}` : status === 'init' ? 'Waiting for your location' : 'No data yet'));
  const badge = el('ac-badge');
  badge.textContent = nearby ? `${nearby} too close` : known ? 'Clear' : 'No data';
  badge.className = `ac-badge ${nearby ? 'busy' : known ? 'clear' : ''}`;

  el('ac-table-wrap').innerHTML = list.length
    ? `<table><thead><tr><th>Callsign</th><th>Registration</th><th>Distance</th><th>Altitude</th><th>Speed</th><th>Heading</th></tr></thead>
       <tbody>${list.slice(0, 10).map(a => row(a, zoneKm)).join('')}</tbody></table>`
    : `<div class="empty-state">${status === 'error' ? 'Could not load aircraft. Check your connection, then refresh.' : known ? 'No aircraft within 80 km.' : 'No aircraft data yet.'}</div>`;
}
