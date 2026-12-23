// Saved rockets. They live in this browser only.
import { Emitter } from '../lib/emitter.js';
import { clampInput } from '../lib/math.js';
import { readJson, removeKey, writeJson } from '../lib/storage.js';

const STORE_KEY = 'neolabs.missionDashboard.rocketProfiles';
const LEGACY_KEY = 'neolabs.missionDashboard.rocketProfile';

const spec = (impulseNs, burnTimeS) => ({ impulseNs, burnTimeS });
export const MOTOR_CLASSES = {
  '1/2A': spec(0.94, 0.8), A: spec(1.88, 0.9), B: spec(3.75, 1.0), C: spec(7.5, 1.2), D: spec(15, 1.4),
  E: spec(30, 1.6), F: spec(60, 1.7), G: spec(120, 1.9), H: spec(240, 2.1), I: spec(480, 2.4), J: spec(960, 2.7),
  K: spec(1920, 3.0), L: spec(3840, 3.4), M: spec(7680, 3.8), N: spec(15360, 4.3), O: spec(30720, 4.8)
};

const text = (value, max, fallback = '') => (typeof value === 'string' && value.trim().slice(0, max)) || fallback;

const BUILTIN = [{
  id: 'klima-pan-starter-set',
  builtin: true,
  name: 'Klima Pan Starter Set',
  lengthMm: 495, launchMassG: 80, diameterMm: 35, dragCoefficient: 0.72,
  motorClass: 'B', totalImpulseNs: 3.75, burnTimeS: 1.0,
  railLengthM: 1, descentRateMps: 5.5, recoveryRadiusM: 300, recoveryBufferMin: 10,
  recommendedMotors: 'B4-4, C6-5, D9-7',
  notes: 'Klima PAN starter set. Default motor assumption: B4-4. Source data: 495 mm length, 35 mm diameter, 80 g weight, parachute recovery.',
  publishedApogeeByClass: { B: 90, C: 260, D: 530 },
  publishedMotorCodesByClass: { B: 'B4-4', C: 'C6-5', D: 'D9-7' }
}].map(normalizeProfile);

function byMotorClass(raw, convert) {
  if (!raw || typeof raw !== 'object') return null;
  const entries = Object.entries(raw).filter(([key]) => MOTOR_CLASSES[key]).map(([key, value]) => [key, convert(value)]).filter(([, value]) => value);
  return entries.length ? Object.fromEntries(entries) : null;
}

export function normalizeProfile(raw = {}) {
  const motorClass = MOTOR_CLASSES[raw.motorClass] ? raw.motorClass : 'C';
  const motor = MOTOR_CLASSES[motorClass];
  return {
    id: text(raw.id, 200) || newProfileId(raw.name),
    builtin: Boolean(raw.builtin),
    name: text(raw.name, 64, 'Rocket Profile'),
    lengthMm: clampInput(raw.lengthMm, 100, 4000, 495),
    launchMassG: clampInput(raw.launchMassG, 20, 50000, 80),
    diameterMm: clampInput(raw.diameterMm, 10, 300, 35),
    dragCoefficient: clampInput(raw.dragCoefficient, 0.2, 1.8, 0.72),
    motorClass,
    totalImpulseNs: clampInput(raw.totalImpulseNs, 0.5, 40000, motor.impulseNs),
    burnTimeS: clampInput(raw.burnTimeS, 0.2, 20, motor.burnTimeS),
    railLengthM: clampInput(raw.railLengthM, 0.5, 8, 1),
    descentRateMps: clampInput(raw.descentRateMps, 1, 25, 5.5),
    recoveryRadiusM: clampInput(raw.recoveryRadiusM, 50, 5000, 300),
    recoveryBufferMin: clampInput(raw.recoveryBufferMin, 1, 90, 10),
    recommendedMotors: text(raw.recommendedMotors, 80),
    notes: text(raw.notes, 240),
    publishedApogeeByClass: byMotorClass(raw.publishedApogeeByClass, value => Math.max(0, Number(value)) || 0),
    publishedMotorCodesByClass: byMotorClass(raw.publishedMotorCodesByClass, value => text(value, 24))
  };
}

function newProfileId(name) {
  const slug = String(name || 'rocket-profile').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rocket-profile';
  return `${slug}-${Date.now().toString(36)}`;
}

/**
 * Applies edited values to a rocket. The altitudes published by the manufacturer only
 * hold for the original airframe, so they go once its size or weight changes.
 */
export function editProfile(profile, changes) {
  const edited = normalizeProfile({ ...profile, ...changes });
  const sameAirframe = ['lengthMm', 'launchMassG', 'diameterMm'].every(key => edited[key] === profile[key]);
  if (!sameAirframe) edited.publishedApogeeByClass = edited.publishedMotorCodesByClass = null;
  return edited;
}

/** The rockets plus the selected one. Emits 'change' after every edit. */
class ProfileStore extends Emitter {
  constructor() {
    super();
    const stored = readJson(STORE_KEY) || {};
    const legacy = readJson(LEGACY_KEY);
    this.own = [];
    for (const raw of [...(Array.isArray(stored.profiles) ? stored.profiles : []), ...(legacy ? [{ ...legacy, id: '', name: `${legacy.name || 'Rocket'} (Imported)` }] : [])]) {
      const profile = normalizeProfile(raw);
      if (!profile.builtin && !this.find(profile.id)) this.own.push(profile);
    }
    this.selectedId = this.find(stored.selectedProfileId) ? stored.selectedProfileId : BUILTIN[0].id;
    if (this.#persist() && legacy) removeKey(LEGACY_KEY);
  }

  get all() { return [...BUILTIN, ...[...this.own].sort((a, b) => a.name.localeCompare(b.name))]; }
  get selected() { return this.find(this.selectedId) || BUILTIN[0]; }
  find(id) { return BUILTIN.find(p => p.id === id) || this.own.find(p => p.id === id); }

  select(id) {
    if (!this.find(id)) return;
    this.selectedId = id;
    this.#changed();
  }

  /** Built-in rockets never change, so an edited one is saved as a new rocket. */
  save(profile) {
    if (profile.builtin) {
      if (JSON.stringify(profile) === JSON.stringify(this.find(profile.id))) return this.select(profile.id);
      return this.saveAsNew(profile);
    }
    this.own = [...this.own.filter(p => p.id !== profile.id), profile];
    this.select(profile.id);
  }

  saveAsNew(profile) {
    this.save({ ...profile, id: newProfileId(profile.name), builtin: false });
  }

  remove(id) {
    if (!this.own.some(p => p.id === id)) return;
    this.own = this.own.filter(p => p.id !== id);
    if (this.selectedId === id) this.selectedId = BUILTIN[0].id;
    this.#changed();
  }

  #changed() { this.#persist(); this.emit('change'); }
  #persist() { return writeJson(STORE_KEY, { profiles: this.all, selectedProfileId: this.selectedId }); }
}

export const createProfileStore = () => new ProfileStore();
