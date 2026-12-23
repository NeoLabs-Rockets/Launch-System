/*
  The GO / HOLD / NO-GO checks. One pure function that the dashboard, arming and the
  start of the countdown all use, so they can never disagree.
*/
import { formatAge, formatDuration } from '../lib/format.js';
import { daylightWindow, describeWeather, evaluateDryness } from './weather.js';

const RANK = { go: 0, marginal: 1, nogo: 2 };
const worse = (a, b) => RANK[b] > RANK[a] ? b : a;
export const VERDICT_LABEL = { go: 'GO', marginal: 'HOLD', nogo: 'NO-GO' };

const MAX_AIRCRAFT_AGE_MS = 120000;

const againstLimit = (actual, limit, tolerance) => actual <= limit ? 'go' : actual <= limit * tolerance ? 'marginal' : 'nogo';

function railCheck({ stabilityThresholds: t, railExitVelocityMps: speed, thrustToWeight: twr }) {
  if (speed >= t.goSpeedMps && twr >= t.goTwr) return 'go';
  return speed >= t.holdSpeedMps && twr >= t.holdTwr ? 'marginal' : 'nogo';
}

function skyCheck(current, model) {
  const { label, visibilityKm } = describeWeather(current.weather_code);
  const cloud = current.cloud_cover;
  let status = 'go';
  if (current.weather_code >= 2) status = 'marginal';
  if (visibilityKm < model.visibilityNeedKm * 1.25 || (cloud > 75 && model.apogeeM > 500)) status = 'marginal';
  // Drizzle codes (51 to 55) only hold; every other rain, snow, fog or storm code stops the launch.
  const wet = current.weather_code >= 45 && !(current.weather_code >= 51 && current.weather_code <= 55);
  if (current.precipitation > 0 || wet || visibilityKm < model.visibilityNeedKm || (cloud > 90 && model.apogeeM > 700)) status = 'nogo';
  return { status, value: `${label} · ${visibilityKm.toFixed(1)} km vis · ${cloud}% cloud` };
}

function airspaceCheck({ list, status, updatedAt }, model, now) {
  const age = formatAge(updatedAt, now);
  if (status === 'ratelimited') return { status: 'marginal', value: `Aircraft feed is busy, data ${age}` };
  if (status !== 'ok' && status !== 'cached') return { status: 'marginal', value: 'No aircraft data yet' };
  // Aircraft fly 10 km in a minute, so old positions say nothing about now.
  if (now - updatedAt > MAX_AIRCRAFT_AGE_MS) return { status: 'marginal', value: `Aircraft data is old (${age})` };
  const note = status === 'cached' ? ` (${age})` : '';
  const zone = model.airspaceKeepoutKm, ceiling = model.airspaceCeilingM;
  const within = (km, meters) => list.filter(a => a.dist <= km && (a.alt == null || a.alt <= meters));
  const inside = within(zone, ceiling + 300);
  if (inside.length) return { status: 'nogo', value: `${inside[0].call} at ${inside[0].dist.toFixed(1)} km${note}` };
  const near = within(zone * 1.5, ceiling + 900);
  if (near.length) return { status: 'marginal', value: `${near.length} aircraft close to the ${zone.toFixed(1)} km zone${note}` };
  return { status: status === 'cached' ? 'marginal' : 'go', value: `Clear for ${zone.toFixed(1)} km around you${note}` };
}

function daylightCheck(weather, model, now) {
  const daylight = daylightWindow(weather, new Date(now));
  const need = formatDuration(model.requiredDaylightS);
  if (!daylight) return { status: 'marginal', value: 'Unknown' };
  if (!daylight.isDaytime) return { status: 'nogo', value: `It is dark, ${need} of daylight needed` };
  const leftS = daylight.leftMs / 1000;
  return {
    status: leftS >= model.requiredDaylightS ? 'go' : leftS >= model.missionDurationS ? 'marginal' : 'nogo',
    value: `${formatDuration(leftS)} left, ${need} needed`
  };
}

/**
 * Gusts that were simulated together with this mean wind. The factor 3 is NeoLabs Sim's own
 * definition of the peak gust. In a near calm the formula breaks down, so the wind counts as at
 * least 0.3 m/s: stronger gusts were not simulated there and must not pass unnoticed.
 */
function simulatedGusts({ min, max }, windMps) {
  const gust = percent => Math.max(windMps, 0.3) * (1 + 3 * percent / 100);
  return { min: min > 0 ? gust(min) : -Infinity, max: gust(max) };
}

/** Outside the simulated range the plan's wind limit means nothing. That is unknown, not proven bad, so HOLD. */
function simulationCheck({ windMps, temperatureC, pressureHpa, turbulencePct }, current) {
  const wind = current.wind_speed_10m / 3.6;
  const outside = [
    ['Wind', wind, { min: windMps.min, max: Infinity }, 3.6, 'km/h'], // the wind check covers the maximum
    ['Gusts', current.wind_gusts_10m / 3.6, simulatedGusts(turbulencePct, wind), 3.6, 'km/h'],
    ['Temperature', current.temperature_2m, temperatureC, 1, '°C'],
    ['Air pressure', current.surface_pressure, pressureHpa, 1, 'hPa']
  ].filter(([, value, { min, max }]) => !(value >= min && value <= max));
  if (!outside.length) return { status: 'go', value: 'Weather is in the simulated range' };
  const describe = ([name, value, { min, max }, factor, unit]) => {
    if (!Number.isFinite(value)) return `${name} unknown`;
    const [low, high] = [min, max].map(limit => (limit * factor).toFixed(1));
    const text = `${name} ${(value * factor).toFixed(1)} ${unit}`;
    if (max === Infinity) return `${text}, simulated from ${low}`;
    return min === -Infinity ? `${text}, simulated up to ${high} in this wind` : `${text}, simulated ${low} to ${high}`;
  };
  return { status: 'marginal', value: `${outside.map(describe).join(' · ')}. Calculate the limits again in NeoLabs Sim` };
}

/**
 * All checks as [{ id, name, value, status, locked }]. Locked ones cannot be ignored.
 * weather: { data, status }, aircraft: { list, status, updatedAt }, server: the link quality.
 */
export function evaluateChecks({ model, weather, aircraft, server, now = Date.now() }) {
  const checks = [{
    id: 'guide-exit', name: 'Speed leaving the rail', status: railCheck(model),
    value: `${model.railExitVelocityMps.toFixed(1)} m/s · thrust ${model.thrustToWeight.toFixed(1)}× weight`
  }];
  if (weather.data) {
    const current = weather.data.current;
    const dryness = evaluateDryness(weather.data, now);
    const radiusM = model.profile.recoveryRadiusM;
    const add = (id, name, status, value) => checks.push({
      // Saved weather can never be a clear GO.
      id, name, value, status: weather.status === 'ok' ? status : worse(status, 'marginal')
    });
    add('safe-wind', 'Wind', againstLimit(current.wind_speed_10m, model.safeWindKph, 1.15),
      `${Math.round(current.wind_speed_10m)} km/h, limit ${Math.round(model.safeWindKph)}`);
    add('gust-margin', 'Gusts', againstLimit(current.wind_gusts_10m, model.gustLimitKph, 1.1),
      `${Math.round(current.wind_gusts_10m)} km/h, limit ${Math.round(model.gustLimitKph)}`);
    add('recovery-drift', 'Drift while landing', againstLimit(model.currentDriftM, radiusM, 1.15),
      `${(model.currentDriftM / 1000).toFixed(1)} km, limit ${(radiusM / 1000).toFixed(1)} km`);
    if (model.plan?.launchLimits) {
      const simulation = simulationCheck(model.plan.launchLimits, current);
      add('simulated-range', 'Matches the simulation', simulation.status, simulation.value);
    }
    const sky = skyCheck(current, model);
    add('weather-window', 'Weather', sky.status, sky.value);
    add('surface-dryness', 'Fire risk', dryness?.status || 'marginal',
      dryness ? `Ground ${dryness.percent}% dry, ${dryness.label}` : 'No recent weather history');
    const daylight = daylightCheck(weather.data, model, now);
    add('daylight-window', 'Daylight', daylight.status, daylight.value);
  } else {
    checks.push({ id: 'weather-window', name: 'Weather', value: 'Waiting for forecast', status: 'marginal' });
  }
  checks.push({ id: 'airspace-corridor', name: 'Airspace', ...airspaceCheck(aircraft, model, now) });
  checks.push({
    id: 'server-connection', name: 'Dashboard server', locked: true, status: server?.state || 'marginal',
    value: !server ? 'Checking connection' : server.latency == null ? 'Server unavailable' : `${server.quality} · ${server.latency} ms`
  });
  return checks;
}

/** The overall result. Ignored checks do not count, but they stay listed. */
export function summarize(checks, ignored = new Set()) {
  const active = checks.filter(check => !ignored.has(check.id));
  return {
    checks,
    verdict: active.reduce((verdict, check) => worse(verdict, check.status), 'go'),
    problems: active.filter(check => check.status !== 'go'),
    ignored: checks.filter(check => ignored.has(check.id)),
    activeCount: active.length
  };
}
