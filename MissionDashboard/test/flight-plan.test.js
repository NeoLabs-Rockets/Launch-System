import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { applyFlightPlan, parseFlightPlan, plannedPoints, planSafeWind } from '../public/js/rocket/flight-plan.js';
import { computeRocketModel } from '../public/js/rocket/model.js';
import { normalizeProfile } from '../public/js/rocket/profiles.js';

const profile = normalizeProfile({ name: 'Test', launchMassG: 120, diameterMm: 30, railLengthM: 1, motorClass: 'C', totalImpulseNs: 10, burnTimeS: 2, recoveryRadiusM: 200 });
const model = computeRocketModel(profile, 2);
const plan = (changes = {}) => parseFlightPlan(JSON.stringify({
  schema: 'neolabs.flight-plan', version: 1, validated: false,
  rocket: { name: 'Test', massKg: 0.12, diameterM: 0.03 }, motor: { designation: 'C6', impulseNs: 10 }, railM: 1,
  byWind: [{ windMps: 0, railExitMps: 5, apogeeM: 500, driftM: { p90: 0 } }, { windMps: 4, railExitMps: 5, apogeeM: 480, driftM: { p90: 400 } }],
  events: [{ type: 'APOGEE', tS: 5 }, { type: 'MADE_UP', tS: 1 }],
  curve: { tS: [0, 1], altM: [0, 20], vzMps: [0, 30], accMps2: [0, 10], accIncludesGravity: false },
  ...changes
}));

test('a plan that is not validated only makes limits stricter', () => {
  const result = applyFlightPlan(model, plan(), 2);
  assert.equal(result.plan.used, true);
  assert.equal(result.railExitVelocityMps, Math.min(model.railExitVelocityMps, 5));
  assert.ok(result.safeWindKph <= model.safeWindKph);
  assert.ok(result.apogeeM >= model.apogeeM);
  assert.ok(result.currentDriftM >= 200);
});

test('a plan for another rocket is not used and says why', () => {
  const result = applyFlightPlan(model, plan({ railM: 2 }), 2);
  assert.equal(result.plan.used, false);
  assert.match(result.plan.note, /launch rail/);
  assert.equal(result.apogeeM, model.apogeeM);
});

test('the wind limit ends where the drift leaves the landing area', () => assert.equal(planSafeWind(plan(), 200), 2));

const launchLimits = {
  verified: { flights: 1000, passed: 994, usable: true },
  joint: { windMps: { min: 0, max: 1 }, temperatureC: { min: 0, max: 30 }, pressureHpa: { min: 950, max: 1040 }, turbulencePct: { min: 0, max: 50 } },
  failures: [{ type: 'OTHER' }, { type: 'CHUTE_CLOSED', landingSpeedMps: { max: 31 }, landingDistanceM: { max: 140 } }]
};

test('launch limits lower the wind limit and bring the parachute failure', () => {
  const result = applyFlightPlan(model, plan({ launchLimits }), 0);
  assert.ok(Math.abs(result.safeWindKph - Math.min(model.safeWindKph, 3.6)) < 1e-9);
  assert.deepEqual(result.plan.launchLimits.chuteClosed, { distanceM: 140, speedMps: 31 });
  const wide = { ...launchLimits, joint: { ...launchLimits.joint, windMps: { min: 0, max: 40 } } };
  assert.equal(applyFlightPlan(model, plan({ launchLimits: wide }), 0).safeWindKph, applyFlightPlan(model, plan(), 0).safeWindKph, 'never looser');
});

test('launch limits that are not proven or damaged are ignored, the plan stays', () => {
  const { temperatureC, ...incomplete } = launchLimits.joint;
  for (const bad of [{ ...launchLimits, verified: { usable: false } }, { ...launchLimits, joint: incomplete }, 'nonsense']) {
    const result = applyFlightPlan(model, plan({ launchLimits: bad }), 0);
    assert.equal(result.plan.used, true);
    assert.equal(result.plan.launchLimits, null);
    assert.match(result.plan.note, /launch limits are not usable/);
    assert.equal(result.safeWindKph, applyFlightPlan(model, plan(), 0).safeWindKph);
  }
  assert.doesNotMatch(applyFlightPlan(model, plan(), 0).plan.note, /launch limits/);
});

test('launch limits of another rocket do not count', () => {
  assert.equal(applyFlightPlan(model, plan({ launchLimits, railM: 2 }), 0).plan.launchLimits, undefined);
});

test('a real export from NeoLabs Sim is read and used', () => {
  const real = parseFlightPlan(fs.readFileSync(new URL('./fixtures/nl-1-pioneer.neoflight-plan.json', import.meta.url), 'utf8'));
  const own = computeRocketModel(normalizeProfile({
    name: 'NL-1', launchMassG: 125.2, diameterMm: 35.3, railLengthM: 1.2, motorClass: 'C', totalImpulseNs: 10, burnTimeS: 1.7, recoveryRadiusM: 200
  }), 2);
  const result = applyFlightPlan(own, real, 2);
  assert.equal(result.plan.used, true);
  assert.deepEqual(result.plan.launchLimits.chuteClosed, { distanceM: 240, speedMps: 50.85 });
  assert.ok(result.safeWindKph <= 4.04 * 3.6 + 1e-9 && result.gustLimitKph <= 10.9 * 3.6 + 1e-9);
  assert.equal(real.events.length, 5);
  assert.ok(Math.abs(plannedPoints(real, 'accMps2', 0).at(-1).y - 10.3) < 1e-9, 'gravity is not added twice');
});

test('unusable files are refused with a readable reason', () => {
  assert.throws(() => parseFlightPlan('nonsense'), /not valid JSON/);
  assert.throws(() => parseFlightPlan('{}'), /not a NeoLabs Sim/);
  assert.throws(() => plan({ version: 2 }), /not supported/);
  assert.throws(() => plan({ byWind: [] }), /no results/);
  assert.throws(() => plan({ curve: { tS: [0, 0], altM: [0, 1], vzMps: [0, 1] } }), /damaged/);
});

test('curve points start at liftoff and acceleration includes gravity', () => {
  assert.deepEqual(plannedPoints(plan(), 'altM', 500), [{ x: 500, y: 0 }, { x: 1500, y: 20 }]);
  assert.equal(Math.round(plannedPoints(plan(), 'accMps2', 0)[0].y * 10), 98);
  assert.deepEqual(plan().events, [{ type: 'APOGEE', tS: 5 }]);
});
