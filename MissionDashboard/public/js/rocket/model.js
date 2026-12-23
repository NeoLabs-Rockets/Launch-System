// Flight estimate for a rocket. Pure calculations, no page access.
import { clamp } from '../lib/math.js';

const GRAVITY = 9.80665;
const AIR_DENSITY = 1.225;

/** Straight-up flight with constant thrust and drag, in steps of 20 ms. */
export function simulateVerticalFlight({ massKg, areaM2, dragCoefficient, avgThrustN, burnTimeS, railLengthM }) {
  const dt = 0.02;
  let h = 0, v = 0, apogeeM = 0, railExitVelocityMps = 0, burnoutVelocityMps = 0, ascentTimeS = burnTimeS;
  for (let t = 0; t <= 180; t += dt) {
    const thrustN = t < burnTimeS ? avgThrustN : 0;
    const dragN = 0.5 * AIR_DENSITY * dragCoefficient * areaM2 * v * Math.abs(v);
    v += ((thrustN - dragN) / massKg - GRAVITY) * dt;
    h = Math.max(0, h + v * dt);
    apogeeM = Math.max(apogeeM, h);
    if (!railExitVelocityMps && h >= railLengthM) railExitVelocityMps = Math.max(v, 0);
    if (!burnoutVelocityMps && t + dt >= burnTimeS) burnoutVelocityMps = Math.max(v, 0);
    if ((t > burnTimeS && v <= 0) || (h === 0 && t > 1 && v <= 0 && thrustN === 0)) {
      ascentTimeS = t;
      break;
    }
  }
  return { railExitVelocityMps: railExitVelocityMps || Math.max(v, 0), burnoutVelocityMps, apogeeM, ascentTimeS };
}

/** Speed off the rail and thrust a rocket of this size needs to fly straight. */
export function stabilityThresholds({ launchMassG: mass, diameterMm: diameter }) {
  if (mass <= 150 && diameter <= 40) return { goSpeedMps: 8.5, holdSpeedMps: 7, goTwr: 4, holdTwr: 3 };
  if (mass <= 500 && diameter <= 60) return { goSpeedMps: 14, holdSpeedMps: 11, goTwr: 3, holdTwr: 2.5 };
  if (mass <= 1500 && diameter <= 90) return { goSpeedMps: 18, holdSpeedMps: 14, goTwr: 3, holdTwr: 2.2 };
  return { goSpeedMps: 24, holdSpeedMps: 18, goTwr: 3, holdTwr: 2 };
}

/** Everything that depends on how high the rocket goes. */
export function altitudeLimits(apogeeM, recoveryRadiusM) {
  return {
    airspaceKeepoutKm: Math.max(1, (recoveryRadiusM + Math.max(150, apogeeM * 0.35)) / 1000),
    airspaceCeilingM: apogeeM + 300,
    visibilityNeedKm: clamp(apogeeM / 300, 2, 12)
  };
}

/** windMps is the current wind. Without it, the drift is given for the highest safe wind. */
export function computeRocketModel(profile, windMps = null) {
  const p = profile;
  const massKg = p.launchMassG / 1000;
  const areaM2 = Math.PI * (p.diameterMm / 2000) ** 2;
  const avgThrustN = p.totalImpulseNs / p.burnTimeS;
  const flight = simulateVerticalFlight({
    massKg, areaM2, avgThrustN,
    dragCoefficient: p.dragCoefficient, burnTimeS: p.burnTimeS, railLengthM: p.railLengthM
  });
  const publishedApogeeM = p.publishedApogeeByClass?.[p.motorClass] ?? null;
  const apogeeM = publishedApogeeM ?? flight.apogeeM;
  const descentTimeS = apogeeM / p.descentRateMps;
  const windExposureS = 0.25 * flight.ascentTimeS + 0.9 * descentTimeS;
  const ballisticCoefficient = massKg / Math.max(0.0001, p.dragCoefficient * areaM2);
  const stabilityWindMps = flight.railExitVelocityMps * clamp(0.18 + ballisticCoefficient / 5000, 0.18, 0.28);
  const recoveryWindMps = p.recoveryRadiusM / Math.max(1, windExposureS);
  const safeWindMps = Math.max(1.5, Math.min(stabilityWindMps, recoveryWindMps));
  const missionDurationS = flight.ascentTimeS + descentTimeS;
  return {
    profile: p,
    avgThrustN,
    thrustToWeight: avgThrustN / (massKg * GRAVITY),
    railExitVelocityMps: flight.railExitVelocityMps,
    burnoutVelocityMps: flight.burnoutVelocityMps,
    apogeeM,
    apogeeSource: publishedApogeeM != null ? 'published' : 'simulated',
    simulatedApogeeM: flight.apogeeM,
    missionDurationS,
    requiredDaylightS: missionDurationS + p.recoveryBufferMin * 60,
    safeWindKph: safeWindMps * 3.6,
    gustLimitKph: safeWindMps * 3.6 * 1.25,
    currentDriftM: (windMps ?? safeWindMps) * windExposureS,
    driftAtSafeWindM: safeWindMps * windExposureS,
    ...altitudeLimits(apogeeM, p.recoveryRadiusM),
    stabilityThresholds: stabilityThresholds(p),
    plan: null
  };
}
