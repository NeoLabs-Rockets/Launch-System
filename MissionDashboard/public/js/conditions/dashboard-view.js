// Puts the condition cards, the rocket card and the connection notes on the dashboard.
import { el, on, setBanner, setText } from '../lib/dom.js';
import { formatAge, formatTime } from '../lib/format.js';
import { renderRocketCard } from '../rocket/rocket-card.js';
import { renderAirspace } from './airspace-view.js';
import { WEATHER_REFRESH_MS } from './conditions.js';
import { createVerdictView } from './verdict-view.js';
import { drawCompassTicks, renderWeather } from './weather-view.js';

function describeFeed(name, { status, loading, attempts, updatedAt }) {
  if (status === 'ok') return `${name} live${attempts > 1 ? ` after ${attempts} tries` : ''}`;
  if (loading) return `${name} loading`;
  if (status === 'cached') return `${name} saved ${formatAge(updatedAt)}`;
  if (status === 'ratelimited') return `${name} busy${updatedAt ? `, saved ${formatAge(updatedAt)}` : ''}`;
  return status === 'error' ? `${name} unavailable` : `${name} pending`;
}

function renderConnection({ weather, aircraft, locationProblem }) {
  el('err-banner').hidden = !locationProblem;
  setText('err-text', locationProblem);
  const feeds = [weather, aircraft];
  const has = (...states) => feeds.some(feed => states.includes(feed.status));
  const online = navigator.onLine;
  // Good data needs no note, and without a location the message above already says why.
  const hidden = online && (feeds.every(feed => feed.status === 'ok') || !!locationProblem);
  el('net-banner').hidden = hidden;
  if (hidden) return;
  const failed = !online || has('error');
  setBanner('net-banner', 'net-title', 'net-detail', {
    tone: failed ? 'bad' : has('cached', 'ratelimited') ? 'warn' : '',
    title: !online ? 'Offline' : has('error') ? 'Some live data is missing' : has('cached', 'ratelimited') ? 'Showing saved data' : 'Loading live data',
    detail: `${describeFeed('Weather', weather)} · ${describeFeed('Airspace', aircraft)}`
  });
}

export function createDashboardView({ conditions, onToggleCheck }) {
  drawCompassTicks();
  const renderVerdict = createVerdictView({ conditions, onToggle: onToggleCheck });
  on('err-retry', 'click', () => conditions.locate());
  on('aircraft-refresh', 'click', () => conditions.refresh());

  function render() {
    renderVerdict();
    renderWeather(conditions);
    renderAirspace(conditions);
    renderRocketCard(conditions.model);
    renderConnection(conditions);
    const { updatedAt } = conditions.weather;
    setText('footer-ts', `${updatedAt ? `Weather from ${formatTime(updatedAt)} · ` : ''}updates every ${WEATHER_REFRESH_MS / 60000} minutes`);
  }
  conditions.on('change', render);
  setInterval(render, 30000); // ages and daylight move on without new data
  render();
}
