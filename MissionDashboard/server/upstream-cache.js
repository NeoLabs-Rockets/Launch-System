// Bounded answers from upstream services, kept across restarts.
import fs from 'node:fs';
import path from 'node:path';

const MAX_ENTRIES = 200;

export class UpstreamCache {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'upstream-cache.json');
    this.maps = { aircraft: new Map(), osm: new Map() };
    this.timer = null;
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [name, map] of Object.entries(this.maps)) {
        for (const [key, value] of saved[name] || []) map.set(key, value);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('[cache] could not restore:', error.message);
    }
  }

  /** The stored entry if it is younger than maxAgeMs, else null. */
  get(name, key, maxAgeMs) {
    const entry = this.maps[name].get(key);
    return entry && Date.now() - entry.ts < maxAgeMs ? entry : null;
  }

  // Maps keep insertion order, so the first key is always the oldest entry.
  set(name, key, data) {
    const map = this.maps[name];
    const entry = { ts: Date.now(), data };
    map.delete(key);
    map.set(key, entry);
    while (map.size > MAX_ENTRIES) map.delete(map.keys().next().value);
    if (!this.timer) {
      this.timer = setTimeout(() => this.save(), 1000);
      this.timer.unref();
    }
    return entry;
  }

  save() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ aircraft: [...this.maps.aircraft], osm: [...this.maps.osm] }));
      fs.renameSync(temp, this.file);
    } catch (error) {
      console.warn('[cache] could not save:', error.message);
    }
  }
}

export function sendCached(res, entry, reason) {
  res.set('X-NeoLabs-Cache', reason);
  res.json({ ...entry.data, cached: true, cacheReason: reason, cachedAt: new Date(entry.ts).toISOString() });
}
