// Map data around a launch site, from OpenStreetMap's Overpass service.
import { setTimeout } from 'node:timers/promises';
import { Router } from 'express';
import * as finderEngine from '../finder-engine.js';

const FRESH_MS = 15 * 60 * 1000;
const STALE_MS = 60 * 60 * 1000;
const RETRY_DELAYS_MS = [200, 600, 1200];
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter'
];

function overpassQuery(lat, lon, radiusKm) {
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
  const box = [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map(v => v.toFixed(6)).join(',');
  return `[out:json][timeout:25];
(
  way["highway"](${box});
  way["power"~"^(line|minor_line)$"](${box});
  node["power"~"^(tower|pole)$"](${box});
  way["building"](${box});
  relation["building"](${box});
  way["landuse"~"^(residential|industrial|commercial|retail|construction|brownfield|garages|cemetery|farmyard)$"](${box});
  relation["landuse"~"^(residential|industrial|commercial|retail|construction|brownfield|garages|cemetery|farmyard)$"](${box});
  node["place"~"^(city|town|village|hamlet|suburb|neighbourhood|quarter)$"](${box});
  way["place"~"^(city|town|village|hamlet|suburb|neighbourhood|quarter)$"](${box});
  relation["place"~"^(city|town|village|hamlet|suburb|neighbourhood|quarter)$"](${box});
  way["amenity"~"^(school|kindergarten|college|university|hospital|clinic|place_of_worship|community_centre)$"](${box});
  relation["amenity"~"^(school|kindergarten|college|university|hospital|clinic|place_of_worship|community_centre)$"](${box});
  way["aeroway"](${box});
  relation["aeroway"](${box});
  node["aeroway"~"^(aerodrome|helipad)$"](${box});
  way["railway"](${box});
  relation["railway"](${box});
  way["natural"~"^(wood|tree_row)$"](${box});
  relation["natural"="wood"](${box});
  node["natural"="tree"](${box});
  way["landuse"~"^(forest|orchard|vineyard|plant_nursery)$"](${box});
  relation["landuse"~"^(forest|orchard|vineyard|plant_nursery)$"](${box});
  way["landuse"~"^(farmland|meadow|grass|allotments)$"](${box});
  relation["landuse"~"^(farmland|meadow|grass|allotments)$"](${box});
  way["natural"~"^(grassland|heath|scrub|bare_rock|sand)$"](${box});
  relation["natural"~"^(grassland|heath|scrub|bare_rock|sand)$"](${box});
  way["leisure"~"^(park|playground|pitch|sports_centre|recreation_ground)$"](${box});
  relation["leisure"~"^(park|playground|pitch|sports_centre|recreation_ground)$"](${box});
  way["natural"="water"](${box});
  relation["natural"="water"](${box});
  way["waterway"~"^(river|stream|canal|drain)$"](${box});
  way["landuse"~"^(reservoir|basin)$"](${box});
  relation["landuse"~"^(reservoir|basin)$"](${box});
);
out body geom center qt;`;
}

async function fetchOverpassWithRetry(query) {
  let lastError;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      try {
        const upstream = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'NeoLabs-Launch/1.0'
          },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(28000)
        });
        if (!upstream.ok) {
          const err = new Error(`overpass ${upstream.status}`);
          err.status = upstream.status;
          throw err;
        }
        const data = await upstream.json();
        data.source = endpoint;
        return data;
      } catch (err) {
        lastError = err;
        if (attempt < RETRY_DELAYS_MS.length) await setTimeout(RETRY_DELAYS_MS[attempt]);
      }
    }
  }
  throw lastError;
}

/** Map data for an area, from the cache when possible. Falls back to older data when Overpass fails. */
async function mapData(cache, lat, lon, radiusKm) {
  const key = `${lat.toFixed(2)}:${lon.toFixed(2)}:${radiusKm.toFixed(1)}`;
  const fresh = cache.get('osm', key, FRESH_MS);
  if (fresh) return { entry: fresh, cached: true };
  try {
    return { entry: cache.set('osm', key, await fetchOverpassWithRetry(overpassQuery(lat, lon, radiusKm))), cached: false };
  } catch (error) {
    const stale = cache.get('osm', key, STALE_MS);
    if (stale) return { entry: stale, cached: true };
    throw error;
  }
}

const HAZARDS = ['road', 'highway', 'power', 'housing', 'settlement', 'rail', 'airport', 'trees', 'public', 'water'];
const within = (value, min, max, fallback) => Math.min(max, Math.max(min, Number(value) || fallback));
const oneOf = (value, options) => options.includes(value) ? value : options[0];

function readConfig(raw) {
  return {
    lat: raw.lat, lon: raw.lon,
    radiusKm: within(raw.radiusKm, 1, 15, 5),
    spacingM: within(raw.spacingM, 120, 1000, 300),
    minScore: within(raw.minScore, 0, 100, 0),
    results: within(raw.results, 5, 60, 15),
    sort: oneOf(raw.sort, ['score', 'distance', 'field']),
    fieldPref: oneOf(raw.fieldPref, ['prefer', 'require', 'ignore']),
    enabled: Object.fromEntries(HAZARDS.map(key => [key, raw.enabled?.[key] !== false])),
    buffers: Object.fromEntries(HAZARDS.map(key => [key, within(raw.buffers?.[key], 10, 12000, 10)]))
  };
}

export function finderRoutes(cache) {
  const router = Router();

  router.post('/finder-analysis', async (req, res) => {
    const lat = Number(req.body?.lat);
    const lon = Number(req.body?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ error: 'lat and lon required' });
    const cfg = readConfig({ ...req.body, lat, lon });
    let map;
    try {
      map = await mapData(cache, lat, lon, cfg.radiusKm);
    } catch (error) {
      return res.status(502).json({ error: error.message || 'overpass unavailable' });
    }
    try {
      res.json({ ...finderEngine.analyze(cfg, map.entry.data.elements || []), cached: map.cached });
    } catch (error) {
      console.error('[finder]', error);
      res.status(500).json({ error: 'finder analysis failed' });
    }
  });

  return router;
}
