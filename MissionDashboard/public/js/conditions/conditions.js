/*
  Everything the GO check needs in one place: location, weather, aircraft, server link,
  the selected rocket and the checks that were ignored. Emits 'change'.
*/
import { sleep } from '../lib/async.js';
import { Emitter } from '../lib/emitter.js';
import { applyFlightPlan } from '../rocket/flight-plan.js';
import { computeRocketModel } from '../rocket/model.js';
import { evaluateChecks, summarize } from './checks.js';
import { createAircraftFeed, createWeatherFeed, describePlace } from './feeds.js';

export const WEATHER_REFRESH_MS = 5 * 60000;
const AIRCRAFT_REFRESH_MS = 60000; // an aircraft flies more than 10 km in a minute
const RECHECK_MS = 4000;

export class Conditions extends Emitter {
  constructor({ profiles, plans }) {
    super();
    Object.assign(this, { profiles, plans });
    this.location = null;
    this.locationProblem = '';
    this.place = '';
    this.weather = createWeatherFeed();
    this.aircraft = createAircraftFeed();
    this.server = null;
    this.ignored = new Set();
    this.updateModel();
    profiles.on('change', () => this.#changed());
    plans.on('change', () => this.#changed());
  }

  get current() { return this.weather.data?.current ?? null; }

  updateModel() {
    const windMps = this.current ? this.current.wind_speed_10m / 3.6 : null;
    const profile = this.profiles.selected;
    this.model = applyFlightPlan(computeRocketModel(profile, windMps), this.plans.get(profile.id), windMps);
  }

  #changed() {
    this.updateModel();
    this.emit('change');
  }

  summary() {
    const { weather, aircraft, server, model } = this;
    return summarize(evaluateChecks({
      model, server, weather,
      aircraft: { list: aircraft.data, status: aircraft.status, updatedAt: aircraft.updatedAt }
    }), this.ignored);
  }

  /** Returns the check, or null if it is locked. */
  toggleIgnored(id) {
    const check = this.summary().checks.find(item => item.id === id);
    if (!check || check.locked) return null;
    if (!this.ignored.delete(id)) this.ignored.add(id);
    this.emit('change');
    return check;
  }

  setServer(link) {
    this.server = link;
    this.emit('change');
  }

  /** Finds the location, loads the data and keeps it up to date. */
  async start() {
    addEventListener('online', () => this.refresh());
    addEventListener('offline', () => this.emit('change'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.refresh(); });
    setInterval(() => this.refresh(), WEATHER_REFRESH_MS);
    setInterval(() => this.refresh({ only: 'aircraft' }), AIRCRAFT_REFRESH_MS);
    await this.locate();
  }

  async locate() {
    try {
      const position = await new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject(new Error('unsupported'));
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000, maximumAge: 60000 });
      });
      this.location = { lat: position.coords.latitude, lon: position.coords.longitude };
      this.locationProblem = '';
    } catch (error) {
      this.locationProblem = !isSecureContext ? 'Your location needs HTTPS or localhost.'
        : error.code === 1 ? 'Location is blocked. Allow it in your browser to get weather and airspace.'
        : 'Could not find your location.';
    }
    this.weather.hydrate(this.location);
    this.aircraft.hydrate(this.location);
    this.#changed();
    if (!this.location) return;
    describePlace(this.location).then(place => { this.place = place; this.emit('change'); });
    await this.refresh();
  }

  async refresh({ only = null, ...options } = {}) {
    if (!this.location) return;
    const running = ['weather', 'aircraft'].filter(name => !only || name === only).map(name => this[name].refresh(this.location, options));
    this.emit('change');
    await Promise.all(running);
    this.#changed();
  }

  /** Newest possible result for arming and the countdown. Never waits longer than a few seconds. */
  async recheck() {
    await Promise.race([this.refresh({ timeoutMs: RECHECK_MS - 500, retries: 0 }), sleep(RECHECK_MS)]);
    return this.summary();
  }
}
