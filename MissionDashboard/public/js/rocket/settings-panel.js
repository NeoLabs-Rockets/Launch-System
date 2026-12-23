// Settings: saved rockets, their values, and the flight plan from NeoLabs Sim.
import { el, on, setDisabled, setText } from '../lib/dom.js';
import { formatDuration } from '../lib/format.js';
import { applyFlightPlan } from './flight-plan.js';
import { computeRocketModel } from './model.js';
import { MOTOR_CLASSES, editProfile } from './profiles.js';

/** Form field -> value of the rocket. */
const FIELDS = {
  'rp-name': 'name', 'rp-length-mm': 'lengthMm', 'rp-mass-g': 'launchMassG', 'rp-diameter-mm': 'diameterMm',
  'rp-cd': 'dragCoefficient', 'rp-rail-length': 'railLengthM', 'rp-recommended': 'recommendedMotors',
  'rp-motor-class': 'motorClass', 'rp-impulse-ns': 'totalImpulseNs', 'rp-burn-time': 'burnTimeS',
  'rp-descent-rate': 'descentRateMps', 'rp-recovery-radius': 'recoveryRadiusM', 'rp-recovery-buffer': 'recoveryBufferMin',
  'rp-notes': 'notes'
};

/** Result line -> text. */
const RESULTS = {
  'sp-thrust': m => `${Math.round(m.avgThrustN)} N`,
  'sp-twr': m => `${m.thrustToWeight.toFixed(1)}:1`,
  'sp-rail-exit': m => `${m.railExitVelocityMps.toFixed(1)} m/s`,
  'sp-apogee': m => `${Math.round(m.apogeeM)} m`,
  'sp-mission': m => formatDuration(m.missionDurationS),
  'sp-safe-wind': m => `${Math.round(m.safeWindKph)} km/h`,
  'sp-airspace': m => `${m.airspaceKeepoutKm.toFixed(1)} km / ${Math.round(m.airspaceCeilingM)} m`,
  'sp-drift': m => `${(m.driftAtSafeWindM / 1000).toFixed(1)} km`
};

export function createSettingsPanel({ profiles, plans }) {
  const panel = el('settings-panel');
  const picker = el('rp-profile-select');
  el('rp-motor-class').replaceChildren(...Object.keys(MOTOR_CLASSES).map(name => new Option(name)));

  const readForm = () => editProfile(profiles.selected,
    Object.fromEntries(Object.entries(FIELDS).map(([id, key]) => [key, el(id).value])));

  function fillForm() {
    picker.replaceChildren(...profiles.all.map(p => new Option(`${p.name}${p.builtin ? ' · default' : ''}`, p.id)));
    picker.value = profiles.selected.id;
    for (const [id, key] of Object.entries(FIELDS)) el(id).value = profiles.selected[key];
    setText('plan-status', '');
    renderDerived();
  }

  function renderDerived() {
    const picked = profiles.find(picker.value);
    setDisabled('profile-delete', picked?.builtin);
    setText('profile-status', picked?.builtin
      ? 'This rocket is built in. Your changes are saved as a new rocket.'
      : 'Saved in this browser only.');
    const plan = plans.get(profiles.selected.id);
    const model = applyFlightPlan(computeRocketModel(readForm()), plan);
    for (const [id, format] of Object.entries(RESULTS)) setText(id, format(model));
    setText('plan-name', plan ? `${plan.rocket.name}${plan.motor.designation ? `, ${plan.motor.designation}` : ''}` : 'None');
    setText('plan-note', model.plan?.note ?? 'Export a flight plan in NeoLabs Sim, then import it here.');
    el('plan-remove').hidden = !plan;
  }

  function toggle(open) {
    el('settings-overlay').classList.toggle('open', open);
    panel.classList.toggle('open', open);
    panel.setAttribute('aria-hidden', String(!open));
    panel.inert = !open;
    if (open) { fillForm(); el('settings-close').focus(); }
  }

  /** A plan belongs to its rocket, so a copy of the rocket gets a copy of the plan. */
  function saveWith(save) {
    const from = profiles.selected.id;
    save(readForm());
    plans.copy(from, profiles.selected.id);
  }

  async function importPlan({ target }) {
    const [file] = target.files;
    target.value = '';
    if (!file) return;
    try {
      plans.set(profiles.selected.id, await file.text());
      renderDerived();
      setText('plan-status', 'Flight plan imported.');
    } catch (error) {
      setText('plan-status', error.message);
    }
  }

  on('settings-open', 'click', () => toggle(true));
  on('rocket-badge', 'click', () => toggle(true));
  on('settings-close', 'click', () => toggle(false));
  on('settings-overlay', 'click', () => toggle(false));
  addEventListener('keydown', event => { if (event.key === 'Escape' && panel.classList.contains('open')) toggle(false); });

  on('settings-save', 'click', () => { saveWith(profile => profiles.save(profile)); toggle(false); });
  on('profile-duplicate', 'click', () => { saveWith(profile => profiles.saveAsNew(profile)); fillForm(); });
  on('profile-load', 'click', () => { profiles.select(picker.value); fillForm(); });
  on('profile-delete', 'click', () => { plans.remove(picker.value); profiles.remove(picker.value); fillForm(); });
  on('rp-motor-class', 'change', ({ target }) => {
    const { impulseNs, burnTimeS } = MOTOR_CLASSES[target.value];
    el('rp-impulse-ns').value = impulseNs;
    el('rp-burn-time').value = burnTimeS;
    renderDerived();
  });
  panel.addEventListener('input', renderDerived);

  on('plan-import', 'click', () => el('plan-file').click());
  on('plan-file', 'change', importPlan);
  on('plan-remove', 'click', () => { plans.remove(profiles.selected.id); renderDerived(); });
}
