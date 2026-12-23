// The selected rocket and what it can do, on the dashboard.
import { animateNumber, el, setText } from '../lib/dom.js';
import { formatDuration } from '../lib/format.js';

function altitudeNote({ apogeeSource, profile, simulatedApogeeM, burnoutVelocityMps, plan }) {
  if (apogeeSource === 'plan') return plan.note;
  if (apogeeSource === 'published') {
    const motor = profile.publishedMotorCodesByClass?.[profile.motorClass] || profile.motorClass;
    return `${motor} from the manufacturer · calculated ${Math.round(simulatedApogeeM)} m`;
  }
  return `Top speed about ${Math.round(burnoutVelocityMps * 3.6)} km/h`;
}

export function renderRocketCard(model) {
  const { profile, plan } = model;
  setText('rocket-name', profile.name);
  setText('rocket-motor-class', profile.motorClass);
  setText('rocket-mass', `${Math.round(profile.launchMassG)} g`);
  animateNumber('fm-apogee', Math.round(model.apogeeM), { suffix: ' m' });
  setText('fm-apogee-sub', altitudeNote(model));
  setText('fm-rail', `${model.railExitVelocityMps.toFixed(1)} m/s`);
  setText('fm-rail-sub', `thrust is ${model.thrustToWeight.toFixed(1)} times the weight`);
  setText('fm-wind', `${Math.round(model.safeWindKph)} km/h`);
  setText('fm-wind-sub', `gusts up to ${Math.round(model.gustLimitKph)} km/h`);
  setText('fm-airspace', `${model.airspaceKeepoutKm.toFixed(1)} km`);
  setText('fm-airspace-sub', `below ${Math.round(model.airspaceCeilingM)} m above ground`);
  setText('fm-duration', formatDuration(model.missionDurationS));
  setText('fm-duration-sub', `${formatDuration(model.requiredDaylightS)} of daylight with recovery`);
  // A plan that is not used must say so, or everyone would assume it is.
  el('rocket-plan-note').hidden = !plan || plan.used;
  setText('rocket-plan-note-text', plan?.note ?? '');
}
