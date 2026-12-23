// What the weather numbers mean. Pure functions.
import { clamp, mean, sumFinite } from '../lib/math.js';

const SNOW = 'snow', RAIN = 'rain', STORM = 'storm', FOG = 'fog';
/** WMO weather codes: [icon, label, visibility in km]. */
const CODES = {
  0: ['sun', 'Clear sky', 24], 1: ['partly', 'Mainly clear', 18], 2: ['partly', 'Partly cloudy', 12], 3: ['cloud', 'Overcast', 8],
  45: [FOG, 'Foggy', 0.8], 48: [FOG, 'Icy fog', 0.8],
  51: [RAIN, 'Light drizzle', 3], 53: [RAIN, 'Drizzle', 3], 55: [RAIN, 'Heavy drizzle', 3],
  61: [RAIN, 'Light rain', 3], 63: [RAIN, 'Rain', 3], 65: [RAIN, 'Heavy rain', 3],
  71: [SNOW, 'Light snow', 3], 73: [SNOW, 'Snow', 3], 75: [SNOW, 'Heavy snow', 3], 77: [SNOW, 'Snow grains', 3],
  80: [RAIN, 'Showers', 3], 81: [RAIN, 'Heavy showers', 3], 82: [STORM, 'Violent showers', 3],
  85: [SNOW, 'Snow showers', 3], 86: [SNOW, 'Heavy snow showers', 3],
  95: [STORM, 'Thunderstorm', 1.5], 96: [STORM, 'Thunderstorm + hail', 1.5], 99: [STORM, 'Thunderstorm + hail', 1.5]
};

export function describeWeather(code) {
  const [icon, label, visibilityKm] = CODES[code] || ['unknown', 'Unknown', 5];
  return { icon, label, visibilityKm };
}

export function visibilityText(code) {
  if (!CODES[code]) return '—';
  const { visibilityKm } = describeWeather(code);
  if (visibilityKm < 1) return '< 1 km';
  if (visibilityKm < 2) return '< 2 km';
  if (visibilityKm < 5) return '1–5 km';
  return visibilityKm < 15 ? '5–20 km' : '> 20 km';
}

export function dewPoint(temperatureC, humidity) {
  const gamma = Math.log(humidity / 100) + (17.62 * temperatureC) / (243.12 + temperatureC);
  return (243.12 * gamma) / (17.62 - gamma);
}

export const DRYNESS_DAYS = 5;

/** How dry the ground is, from soil moisture, humidity and rain of the last days. Null without data. */
export function evaluateDryness(weather, now = Date.now()) {
  const { hourly, daily } = weather || {};
  if (!hourly?.time?.length || !daily?.time?.length) return null;
  const past = (times, suffix = '') => times.map((time, i) => [new Date(time + suffix).getTime(), i])
    .filter(([time]) => time <= now).map(([, i]) => i);
  const pick = (values, indexes) => indexes.map(i => values?.[i]).filter(value => value != null).map(Number).filter(Number.isFinite);
  const hours = past(hourly.time);
  const days = past(daily.time, 'T23:59:59').slice(-DRYNESS_DAYS);
  const soil = pick(hourly.soil_moisture_0_to_1cm, hours).slice(-24);
  const humidity = pick(hourly.relative_humidity_2m, hours.slice(-72));
  const rain = sumFinite(pick(daily.precipitation_sum, days));
  const evaporation = sumFinite(pick(daily.et0_fao_evapotranspiration, days));

  const parts = [];
  // Surface soil holds between 0.08 m³/m³ (very dry) and 0.45 m³/m³ (soaked).
  if (soil.length) parts.push([(0.45 - mean(soil)) / 0.37 * 100, 0.55]);
  if (humidity.length) parts.push([100 - mean(humidity), 0.25]);
  if (rain != null && evaporation != null) parts.push([50 + (evaporation - rain) / 15 * 50, 0.2]);
  if (!parts.length) return null;
  const weight = sumFinite(parts.map(([, w]) => w));
  const percent = Math.round(parts.reduce((sum, [value, w]) => sum + clamp(value, 0, 100) * w, 0) / weight);
  const status = percent >= 75 ? 'nogo' : percent >= 55 ? 'marginal' : 'go';
  return {
    percent, status,
    label: { nogo: 'high fire risk', marginal: 'raised fire risk', go: 'low fire risk' }[status],
    days: days.length || Math.max(1, Math.ceil(hours.length / 24))
  };
}

/** Today's sunrise and sunset. The service answers in the site's local time without a zone. */
export function daylightWindow(weather, now = new Date()) {
  const { sunrise: rises, sunset: sets } = weather?.daily || {};
  if (!rises?.length || !sets?.length) return null;
  // The answer starts with past days, so today is its last entry.
  const sunrise = new Date(rises.at(-1)), sunset = new Date(sets.at(-1));
  return { sunrise, sunset, leftMs: Math.max(0, sunset - now), isDaytime: now >= sunrise && now <= sunset };
}

export function moonPhase(now = Date.now()) {
  const cycle = 29.53058770576;
  const day = ((now - Date.UTC(2000, 0, 6, 18, 14)) / 86400000) % cycle;
  const phases = [[1.85, 'New Moon'], [7.38, 'Waxing Crescent'], [9.22, 'First Quarter'], [14.77, 'Waxing Gibbous'],
    [16.61, 'Full Moon'], [22.15, 'Waning Gibbous'], [23.99, 'Last Quarter'], [Infinity, 'Waning Crescent']];
  return phases.find(([until]) => day < until)[1];
}
