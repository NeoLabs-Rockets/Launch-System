import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateChecks, summarize } from '../public/js/conditions/checks.js';
import { normalizeAircraft } from '../public/js/conditions/feeds.js';
import { computeRocketModel } from '../public/js/rocket/model.js';
import { createProfileStore, normalizeProfile } from '../public/js/rocket/profiles.js';

const model = computeRocketModel(normalizeProfile({ name: 'Test' }), 1);
const now = Date.now();
const airspace = aircraft => evaluateChecks({
  model, now, weather: { data: null, status: 'init' }, server: { state: 'go', quality: 'Good', latency: 5 },
  aircraft: { list: [], status: 'ok', updatedAt: now, ...aircraft }
}).find(check => check.id === 'airspace-corridor');

test('airspace is only clear with fresh data', () => {
  assert.equal(airspace({}).status, 'go');
  assert.equal(airspace({ updatedAt: now - 3 * 60000 }).status, 'marginal');
  assert.equal(airspace({ status: 'cached' }).status, 'marginal');
  assert.equal(airspace({ status: 'error' }).status, 'marginal');
});

test('an aircraft inside the zone stops the launch, also without a known altitude', () => {
  assert.equal(airspace({ list: [{ call: 'ABC', dist: 0.5, alt: null }] }).status, 'nogo');
  assert.equal(airspace({ list: [{ call: 'ABC', dist: 0.5, alt: 11000 }] }).status, 'go');
});

test('conditions outside the simulated range hold the launch', () => {
  const launchLimits = { windMps: { min: 1, max: 5 }, temperatureC: { min: 0, max: 30 }, pressureHpa: { min: 950, max: 1040 }, turbulencePct: { min: 0, max: 50 } };
  const check = (current, plan = { launchLimits }) => evaluateChecks({
    now, server: null, aircraft: { list: [], status: 'ok', updatedAt: now }, model: { ...model, plan },
    weather: { status: 'ok', data: { current: { temperature_2m: 20, surface_pressure: 1000, wind_speed_10m: 10, wind_gusts_10m: 12, weather_code: 0, cloud_cover: 0, precipitation: 0, ...current }, hourly: {}, daily: {} } }
  }).find(item => item.id === 'simulated-range');
  assert.equal(check({}).status, 'go');
  assert.equal(check({ temperature_2m: 31 }).status, 'marginal');
  assert.match(check({ surface_pressure: 900 }).value, /Air pressure 900.0 hPa, simulated 950.0 to 1040.0/);
  assert.equal(check({ wind_speed_10m: 2 }).status, 'marginal', 'less wind than simulated');
  assert.equal(check({ wind_gusts_10m: 24 }).status, 'go', 'up to 2.5 times the mean wind');
  assert.match(check({ wind_gusts_10m: 26 }).value, /Gusts 26.0 km\/h, simulated up to 25.0 in this wind/);
  assert.equal(check({ wind_speed_10m: 0, wind_gusts_10m: 15 }, { launchLimits: { ...launchLimits, windMps: { min: 0, max: 5 } } }).status, 'marginal', 'gusts in a calm');
  assert.equal(check({ wind_speed_10m: 60, wind_gusts_10m: 70 }).status, 'go', 'the wind check handles too much wind');
  assert.equal(check({ temperature_2m: undefined }).status, 'marginal');
  assert.equal(check({}, null), undefined, 'no check without limits');
});

test('ignored checks do not count but stay listed', () => {
  const checks = [{ id: 'a', status: 'nogo' }, { id: 'b', status: 'go' }];
  assert.equal(summarize(checks).verdict, 'nogo');
  const result = summarize(checks, new Set(['a']));
  assert.equal(result.verdict, 'go');
  assert.equal(result.ignored.length, 1);
});

test('aircraft are converted to metric, sorted, and those on the ground dropped', () => {
  const list = normalizeAircraft([
    { hex: 'aa', lat: 51, lon: 10.5, alt_baro: 1000, gs: 100 },
    { flight: 'NEAR ', lat: 51, lon: 10.1, alt_baro: 1000 },
    { flight: 'TAXI', lat: 51, lon: 10, alt_baro: 'ground' }
  ], 51, 10);
  assert.deepEqual(list.map(a => a.call), ['NEAR', 'AA']);
  assert.equal(Math.round(list[1].alt), 305);
  assert.equal(Math.round(list[1].speedKmh), 185);
});

test('the profile store works without browser storage and has built-in rockets', () => {
  const store = createProfileStore();
  assert.ok(store.all.length > 0);
  assert.ok(store.selected.name);
});
