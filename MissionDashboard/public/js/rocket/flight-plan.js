/*
  Flight plans exported by NeoLabs Sim. The format is described in docs/flight-plan.md.
  Pure functions: reading a plan, checking that it fits, and combining it with the
  app's own estimate.
*/
import { altitudeLimits } from './model.js';

const GRAVITY = 9.80665;
const isNumber = Number.isFinite;

export const EVENT_TYPES = ['LIFTOFF', 'BURNOUT', 'APOGEE', 'EJECTION', 'LANDING'];

/** Reads the text of a plan file. Throws an Error whose message can be shown to the user. */
export function parseFlightPlan(source) {
  let raw;
  try { raw = JSON.parse(source); } catch { throw new Error('This file is not valid JSON.'); }
  if (raw?.schema !== 'neolabs.flight-plan') throw new Error('This is not a NeoLabs Sim flight plan.');
  if (raw.version !== 1) throw new Error(`Plan version ${raw.version} is not supported. Update NeoLabs Launch.`);
  const need = (value, name, ok = v => v > 0) => {
    if (!isNumber(value) || !ok(value)) throw new Error(`The plan has no usable value for ${name}.`);
    return value;
  };
  const optional = (value, ok = v => v > 0) => isNumber(value) && ok(value) ? value : null;
  const notNegative = v => v >= 0;

  if (!Array.isArray(raw.byWind) || !raw.byWind.length) throw new Error('The plan has no results for any wind speed.');
  const byWind = raw.byWind.map(entry => ({
    windMps: need(entry?.windMps, 'wind speed', notNegative),
    railExitMps: need(entry.railExitMps, 'speed leaving the rail'),
    apogeeM: need(entry.apogeeM, 'altitude'),
    driftM: need(entry.driftM?.p90, 'drift (p90)', notNegative)
  })).sort((a, b) => a.windMps - b.windMps);

  return {
    schema: raw.schema, version: 1,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
    simulator: { name: String(raw.simulator?.name || 'NeoLabs Sim'), version: String(raw.simulator?.version || '') },
    validated: raw.validated === true,
    rocket: {
      name: String(raw.rocket?.name || 'Rocket').slice(0, 64),
      massKg: need(raw.rocket?.massKg, 'mass'),
      diameterM: need(raw.rocket?.diameterM, 'diameter')
    },
    motor: { designation: String(raw.motor?.designation || '').slice(0, 24), impulseNs: need(raw.motor?.impulseNs, 'motor impulse') },
    railM: need(raw.railM, 'rail length'),
    byWind,
    launchLimits: readLaunchLimits(raw.launchLimits),
    limits: { maxWindMps: optional(raw.limits?.maxWindMps), maxGustMps: optional(raw.limits?.maxGustMps) },
    events: (Array.isArray(raw.events) ? raw.events : [])
      .filter(event => EVENT_TYPES.includes(event?.type) && isNumber(event.tS)).map(({ type, tS }) => ({ type, tS })),
    curve: readCurve(raw.curve)
  };
}

/**
 * The range in which the simulated flights worked, null without one. All values have to be
 * inside at the same time. A block that is damaged or not proven counts as not usable,
 * because the rest of the plan does not depend on it.
 */
function readLaunchLimits(raw) {
  if (raw == null) return null;
  const range = key => {
    const { min, max } = raw.joint?.[key] ?? {};
    return isNumber(min) && isNumber(max) && min <= max ? { min, max } : null;
  };
  const joint = Object.fromEntries(['windMps', 'temperatureC', 'pressureHpa', 'turbulencePct'].map(key => [key, range(key)]));
  if (raw.verified?.usable !== true || Object.values(joint).includes(null)) return { usable: false };
  const chute = Array.isArray(raw.failures) ? raw.failures.find(failure => failure?.type === 'CHUTE_CLOSED') : null;
  const distanceM = chute?.landingDistanceM?.max, speedMps = chute?.landingSpeedMps?.max;
  return {
    usable: true, ...joint,
    chuteClosed: isNumber(distanceM) && isNumber(speedMps) && distanceM >= 0 && speedMps > 0 ? { distanceM, speedMps } : null
  };
}

function readCurve(raw) {
  const count = Array.isArray(raw?.tS) ? raw.tS.length : 0;
  if (!count) return null;
  if (count > 20000) throw new Error('The planned curve has too many points.');
  const column = values => Array.isArray(values) && values.length === count && values.every(isNumber) ? values : null;
  const tS = column(raw.tS), altM = column(raw.altM), vzMps = column(raw.vzMps);
  let accMps2 = column(raw.accMps2);
  if (!tS || !altM || !vzMps || tS.some((t, i) => i && t <= tS[i - 1])) throw new Error('The planned curve is damaged.');
  // The rocket's sensor feels gravity: about 9.8 at rest. Bring the plan to the same measure.
  if (accMps2 && raw.accIncludesGravity === false) accMps2 = accMps2.map(a => a + GRAVITY);
  return { tS, altM, vzMps, accMps2: accMps2?.map(Math.abs) ?? null };
}

/** Why the plan does not describe this rocket, or null if it fits. */
export function planMismatch(plan, profile) {
  const differs = (a, b, tolerance) => Math.abs(a - b) > tolerance * b;
  const found = [];
  if (differs(plan.motor.impulseNs, profile.totalImpulseNs, 0.1)) found.push('motor');
  if (differs(plan.rocket.massKg * 1000, profile.launchMassG, 0.05)) found.push('weight');
  if (differs(plan.rocket.diameterM * 1000, profile.diameterMm, 0.05)) found.push('diameter');
  if (Math.abs(plan.railM - profile.railLengthM) > 0.05) found.push('launch rail');
  return found.length ? found.join(', ') : null;
}

/** Results for a wind speed, interpolated. Null above the highest wind that was simulated. */
export function planAtWind(plan, windMps) {
  const { byWind } = plan;
  if (windMps > byWind.at(-1).windMps) return null;
  const upper = byWind.findIndex(entry => entry.windMps >= windMps);
  const b = byWind[upper], a = byWind[Math.max(0, upper - 1)];
  const share = b.windMps === a.windMps ? 0 : Math.max(0, (windMps - a.windMps) / (b.windMps - a.windMps));
  const mix = key => a[key] + (b[key] - a[key]) * share;
  return { railExitMps: mix('railExitMps'), apogeeM: mix('apogeeM'), driftM: mix('driftM') };
}

/** Highest wind the plan allows: its own limits, or where the drift still ends inside the landing area. */
export function planSafeWind(plan, recoveryRadiusM) {
  const { byWind, limits, launchLimits } = plan;
  let safe = 0;
  for (const [i, entry] of byWind.entries()) {
    if (entry.driftM > recoveryRadiusM) {
      const before = byWind[i - 1];
      if (before) safe = before.windMps + (entry.windMps - before.windMps) * (recoveryRadiusM - before.driftM) / (entry.driftM - before.driftM);
      break;
    }
    safe = entry.windMps;
  }
  return Math.min(safe, limits.maxWindMps ?? Infinity, launchLimits?.windMps?.max ?? Infinity);
}

/**
 * Combines the app's estimate with a plan. A plan that was not validated in real
 * flights can only make the limits stricter, never looser.
 */
export function applyFlightPlan(model, plan, windMps = null) {
  if (!plan) return model;
  const { profile } = model;
  const mismatch = planMismatch(plan, profile);
  if (mismatch) return { ...model, plan: { used: false, note: `The flight plan has a different ${mismatch}. Using the app’s own estimate.` } };

  const planWind = planSafeWind(plan, profile.recoveryRadiusM);
  const ownWind = model.safeWindKph / 3.6;
  const lower = plan.validated ? (_, planned) => planned : Math.min;
  const higher = plan.validated ? (_, planned) => planned : Math.max;
  const safeWindMps = lower(ownWind, planWind);
  const gustMps = lower(model.gustLimitKph / 3.6, plan.limits.maxGustMps ?? safeWindMps * 1.25);
  const now = planAtWind(plan, windMps ?? safeWindMps);
  // Too windy for the plan: keep the own estimate. The wind check fails anyway, since
  // the limit is never above the highest simulated wind.
  const at = now || { railExitMps: model.railExitVelocityMps, apogeeM: model.apogeeM, driftM: model.currentDriftM };
  const apogeeM = higher(model.apogeeM, at.apogeeM);
  return {
    ...model,
    railExitVelocityMps: lower(model.railExitVelocityMps, at.railExitMps),
    apogeeM,
    apogeeSource: 'plan',
    safeWindKph: safeWindMps * 3.6,
    gustLimitKph: gustMps * 3.6,
    currentDriftM: higher(model.currentDriftM, at.driftM),
    driftAtSafeWindM: higher(model.driftAtSafeWindM, planAtWind(plan, safeWindMps)?.driftM ?? 0),
    ...altitudeLimits(apogeeM, profile.recoveryRadiusM),
    plan: {
      used: true,
      launchLimits: plan.launchLimits?.usable ? plan.launchLimits : null,
      note: (plan.validated
        ? 'Using the flight plan from NeoLabs Sim.'
        : 'The flight plan is not validated yet, so the stricter of both results counts.')
        + (plan.launchLimits?.usable === false ? ' Its launch limits are not usable and are ignored.' : '')
    }
  };
}

/** Planned values as chart points. startX is liftoff in milliseconds on the chart's own axis. */
export function plannedPoints(plan, column, startX) {
  const values = plan?.curve?.[column];
  return values ? values.map((y, i) => ({ x: startX + plan.curve.tS[i] * 1000, y })) : [];
}
