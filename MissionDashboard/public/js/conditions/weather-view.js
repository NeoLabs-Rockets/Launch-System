// Weather, wind and daylight on the dashboard.
import { animateNumber, el, icon, setText } from '../lib/dom.js';
import { formatAge, formatDuration, formatTime } from '../lib/format.js';
import { compassPoint } from '../lib/math.js';
import { daylightWindow, describeWeather, dewPoint, evaluateDryness, moonPhase, visibilityText } from './weather.js';

const VALUE_IDS = ['wx-temp', 'wx-desc', 'wx-cloud', 'wx-precip', 'wx-vis', 'wx-uv', 'wind-speed', 'wind-gust', 'wind-deg',
  'hum-val', 'dewpoint', 'pres-val', 'dryness-val', 'sunrise', 'sunset', 'moon-phase', 'daylight-left'];

export function drawCompassTicks() {
  el('ticks').innerHTML = Array.from({ length: 36 }, (_, i) => {
    const major = i % 9 === 0;
    return `<line x1="65" y1="3" x2="65" y2="${major ? 10 : 7}" stroke-width="${major ? 1.5 : 0.8}"${major ? ' class="major"' : ''} transform="rotate(${i * 10} 65 65)"/>`;
  }).join('');
}

function uvNow({ hourly }) {
  if (!hourly?.uv_index) return '—';
  const age = time => Math.abs(new Date(time) - Date.now());
  const nearest = hourly.time.reduce((best, time, i) => age(time) < age(hourly.time[best]) ? i : best, 0);
  return hourly.uv_index[nearest]?.toFixed(1) ?? '—';
}

function daylightText({ isDaytime, leftMs, sunrise }) {
  if (isDaytime) return formatDuration(Math.floor(leftMs / 60000) * 60);
  const next = Date.now() < sunrise ? +sunrise : +sunrise + 86400000;
  return `Sunrise in ${formatDuration(Math.floor((next - Date.now()) / 60000) * 60)}`;
}

export function renderWeather({ weather, current, place }) {
  setText('hdr-loc', place);
  if (!current) {
    VALUE_IDS.forEach(id => setText(id, '—'));
    ['wind-from', 'dryness-sub'].forEach(id => setText(id, ''));
    el('wx-icon').innerHTML = icon('unknown');
    return;
  }
  const { icon: symbol, label } = describeWeather(current.weather_code);
  el('wx-icon').innerHTML = icon(symbol);
  setText('wx-desc', weather.status === 'ok' ? label : `${label} (saved ${formatAge(weather.updatedAt)})`);
  setText('wx-cloud', `${current.cloud_cover}%`);
  setText('wx-precip', current.precipitation > 0 ? `${current.precipitation} mm` : 'None');
  setText('wx-vis', visibilityText(current.weather_code));
  setText('wx-uv', uvNow(weather.data));

  animateNumber('wx-temp', Math.round(current.temperature_2m));
  animateNumber('wind-speed', Math.round(current.wind_speed_10m));
  animateNumber('wind-gust', Math.round(current.wind_gusts_10m));
  animateNumber('wind-deg', Math.round(current.wind_direction_10m));
  animateNumber('hum-val', current.relative_humidity_2m);
  animateNumber('pres-val', Math.round(current.surface_pressure));
  setText('dewpoint', Math.round(dewPoint(current.temperature_2m, current.relative_humidity_2m)));
  setText('wind-from', `from ${compassPoint(current.wind_direction_10m)}`);
  el('wind-arrow').style.transform = `rotate(${current.wind_direction_10m}deg)`;

  const dryness = evaluateDryness(weather.data);
  animateNumber('dryness-val', dryness?.percent);
  setText('dryness-sub', dryness ? `${dryness.label}, last ${dryness.days} days` : '');

  setText('moon-phase', moonPhase());
  const daylight = daylightWindow(weather.data);
  if (!daylight) return;
  setText('sunrise', formatTime(daylight.sunrise));
  setText('sunset', formatTime(daylight.sunset));
  setText('daylight-left', daylightText(daylight));
}
