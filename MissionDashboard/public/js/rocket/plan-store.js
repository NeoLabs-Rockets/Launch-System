// Flight plans by rocket. They live in this browser only.
import { Emitter } from '../lib/emitter.js';
import { readJson, writeJson } from '../lib/storage.js';
import { parseFlightPlan } from './flight-plan.js';

const KEY = 'neolabs.missionDashboard.flightPlans';

export class PlanStore extends Emitter {
  constructor() {
    super();
    this.sources = readJson(KEY) || {}; // rocket id -> text of the plan file
    this.parsed = new Map();
  }

  get(rocketId) {
    const source = this.sources[rocketId];
    if (!source) return null;
    if (!this.parsed.has(rocketId)) {
      let plan = null;
      try { plan = parseFlightPlan(source); } catch (error) { console.warn('[plan] stored plan is unusable:', error.message); }
      this.parsed.set(rocketId, plan);
    }
    return this.parsed.get(rocketId);
  }

  /** Throws an Error with a readable message if the text is not a usable plan. */
  set(rocketId, source) {
    const plan = parseFlightPlan(source);
    this.#save({ ...this.sources, [rocketId]: source });
    return plan;
  }

  copy(fromId, toId) {
    if (this.sources[fromId] && fromId !== toId) this.#save({ ...this.sources, [toId]: this.sources[fromId] });
  }

  remove(rocketId) {
    if (!this.sources[rocketId]) return;
    const { [rocketId]: _, ...rest } = this.sources;
    this.#save(rest);
  }

  #save(sources) {
    if (!writeJson(KEY, sources)) throw new Error('The browser storage is full. Remove another plan first.');
    this.sources = sources;
    this.parsed.clear();
    this.emit('change');
  }
}
