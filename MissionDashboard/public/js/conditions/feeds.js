// Weather and aircraft around the launch site, with a saved copy for bad connections.
import { fetchJsonWithRetry } from '../lib/async.js';
import { haversineKm } from '../lib/math.js';
import { readJson, writeJson } from '../lib/storage.js';
import { DRYNESS_DAYS } from './weather.js';

const SAME_PLACE_KM = 12;
export const AIRCRAFT_RANGE_NM = 44;

/**
 * One data source. status is init, ok, cached, ratelimited or error. It describes the
 * data that is shown; loading says whether newer data is on its way.
 */
class Feed {
  #running = null;

  constructor({ key, maxAgeMs, empty, load }) {
    Object.assign(this, { key, maxAgeMs, load, data: empty, status: 'init', updatedAt: null, attempts: 0 });
  }

  get loading() { return !!this.#running; }

  /** Uses the saved copy if it is recent and from the same place. Without a location, any recent copy counts. */
  hydrate(location) {
    const saved = readJson(this.key);
    if (!saved?.data || !(Date.now() - saved.ts <= this.maxAgeMs)) return false;
    if (location && saved.lat != null && haversineKm(location.lat, location.lon, saved.lat, saved.lon) > SAME_PLACE_KM) return false;
    this.data = saved.data;
    this.updatedAt = saved.ts;
    this.status = 'cached';
    return true;
  }

  refresh(location, options) {
    this.#running ??= this.#fetch(location, options).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #fetch(location, options) {
    try {
      const { data, attempts, updatedAt = Date.now(), stale = false } = await this.load(location, options);
      Object.assign(this, { data, attempts, updatedAt, status: stale ? 'cached' : 'ok' });
      writeJson(this.key, { ts: updatedAt, lat: location.lat, lon: location.lon, data });
    } catch (error) {
      const limited = error.status === 429;
      if (!this.hydrate(location) || limited) this.status = limited ? 'ratelimited' : 'error';
    }
  }
}

export const createWeatherFeed = () => new Feed({
  key: 'neolabs.missionDashboard.weatherCache',
  maxAgeMs: 45 * 60000,
  empty: null,
  async load({ lat, lon }, options) {
    const query = new URLSearchParams({
      latitude: lat, longitude: lon, timezone: 'auto', past_days: DRYNESS_DAYS, forecast_days: 1,
      current: 'temperature_2m,relative_humidity_2m,precipitation,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      hourly: 'uv_index,relative_humidity_2m,soil_moisture_0_to_1cm',
      daily: 'sunrise,sunset,precipitation_sum,et0_fao_evapotranspiration'
    });
    const result = await fetchJsonWithRetry(`https://api.open-meteo.com/v1/forecast?${query}`, { timeoutMs: 5500, ...options });
    if (!result.data?.current) throw new Error('weather missing');
    return result;
  }
});

export const createAircraftFeed = () => new Feed({
  key: 'neolabs.missionDashboard.aircraftCache',
  maxAgeMs: 10 * 60000,
  empty: [],
  async load({ lat, lon }, options) {
    const { data, attempts } = await fetchJsonWithRetry(
      `/api/aircraft?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&dist=${AIRCRAFT_RANGE_NM}`, { timeoutMs: 7000, ...options });
    if (!Array.isArray(data.ac)) throw new Error('aircraft list missing');
    return {
      data: normalizeAircraft(data.ac, lat, lon),
      attempts,
      updatedAt: data.cachedAt ? new Date(data.cachedAt).getTime() : Date.now(),
      // The server answers from memory for 30 s. That is still fresh.
      stale: data.cached === true && data.cacheReason !== 'fresh-local'
    };
  }
});

export function normalizeAircraft(list, lat, lon) {
  return list
    .filter(a => a.lat != null && a.lon != null && a.alt_baro !== 'ground')
    .map(a => ({
      call: (a.flight || '').trim() || String(a.hex || '').toUpperCase(),
      registration: a.r || '-',
      alt: a.alt_baro != null ? a.alt_baro * 0.3048 : null,
      speedKmh: a.gs != null ? a.gs * 1.852 : null,
      heading: a.track ?? a.mag_heading ?? null,
      dist: haversineKm(lat, lon, a.lat, a.lon)
    }))
    .sort((a, b) => a.dist - b.dist);
}

/** Name of the place, or only the coordinates when the service does not answer. */
export async function describePlace({ lat, lon }) {
  const coordinates = `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;
  try {
    const { data } = await fetchJsonWithRetry(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=en`, { timeoutMs: 6000, retries: 0 });
    const { city, town, village, county, country_code: country = '' } = data.address || {};
    const name = city || town || village || county;
    return name ? `${name}, ${country.toUpperCase()} · ${coordinates}` : coordinates;
  } catch {
    return coordinates;
  }
}
