import { Router } from 'express';
import { sendCached } from '../upstream-cache.js';

const FRESH_MS = 30 * 1000;
const STALE_MS = 10 * 60 * 1000;

// Open ADS-B feeds that need no API key. Both answer in the same format, take the
// radius in nautical miles and are asked in this order. Their terms want a
// visible credit, which the page shows below the aircraft list.
const AIRCRAFT_SOURCES = [
  { name: 'adsb.lol', url: (lat, lon, dist) => `https://api.adsb.lol/v2/point/${lat}/${lon}/${dist}` },
  { name: 'adsb.fi', url: (lat, lon, dist) => `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${dist}` },
];

async function fetchAircraftFeed(lat, lon, dist) {
  let lastError;
  for (const source of AIRCRAFT_SOURCES) {
    try {
      const upstream = await fetch(source.url(lat, lon, dist), {
        headers: { 'User-Agent': 'NeoLabs-Launch/1.0' },
        // Both sources together must fit inside the browser's 7 s timeout.
        signal: AbortSignal.timeout(3200),
      });
      if (!upstream.ok) {
        const err = new Error(`${source.name} answered ${upstream.status}`);
        err.status = upstream.status;
        throw err;
      }
      const data = await upstream.json();
      // An answer without a list must never be read as "no aircraft nearby".
      if (!Array.isArray(data?.ac)) throw new Error(`${source.name} sent no aircraft list`);
      return { ac: data.ac, source: source.name };
    } catch (err) {
      console.warn(`[aircraft] ${source.name} failed: ${err.message}`);
      lastError = err;
    }
  }
  throw lastError;
}

export function aircraftRoutes(cache) {
  const router = Router();

  router.get('/', async (req, res) => {
    // These go into the upstream URL, so accept plain numbers in range only. Two
    // decimals (about 1 km) match the cache key and keep the exact spot private;
    // distances are worked out in the browser from the precise position.
    const [lat, lon, dist] = [req.query.lat, req.query.lon, req.query.dist].map(v => v ? Number(v) : NaN);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && dist > 0 && dist <= 250)) {
      return res.status(400).json({ error: 'lat, lon, dist required' });
    }
    const key = `${lat.toFixed(2)}:${lon.toFixed(2)}:${dist}`;
    const fresh = cache.get('aircraft', key, FRESH_MS);
    if (fresh) return sendCached(res, fresh, 'fresh-local');
    try {
      const { data } = cache.set('aircraft', key, await fetchAircraftFeed(lat.toFixed(2), lon.toFixed(2), Math.ceil(dist)));
      res.set('X-NeoLabs-Cache', 'miss').json(data);
    } catch (error) {
      const stale = cache.get('aircraft', key, STALE_MS);
      if (stale) return sendCached(res, stale, error.status === 429 ? 'rate-limit-stale' : 'upstream-stale');
      if (error.status === 429) return res.status(429).json({ error: 'aircraft feed rate-limited' });
      res.status(502).json({ error: error.message });
    }
  });

  return router;
}
