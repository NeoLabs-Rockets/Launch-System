// Launch log: one JSON object per line, only ever appended to.
import fs from 'node:fs';
import path from 'node:path';

const MAX_IN_MEMORY = 5000;
const MAX_ENTRY_BYTES = 8000;

function cleanEntry(raw) {
  const id = String(raw?.id || '');
  const type = String(raw?.type || '');
  const at = Number(raw?.at);
  if (!/^[\w-]{8,100}$/.test(id) || !/^[a-z_]{2,40}$/.test(type) || !Number.isFinite(at)) return null;
  const entry = { id, type, at, device: String(raw.device || '').slice(0, 60), text: String(raw.text || '').slice(0, 300) };
  if (raw.data && typeof raw.data === 'object') entry.data = raw.data;
  return JSON.stringify(entry).length <= MAX_ENTRY_BYTES ? entry : null;
}

export class LaunchLog {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'launch-log.jsonl');
    this.entries = [];
    this.ids = new Set();
  }

  load() {
    let raw = '';
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (error) {
      if (error.code !== 'ENOENT') console.warn('[launch-log] could not read:', error.message);
    }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try { this.#remember(JSON.parse(line)); } catch { /* a line cut off by a power loss */ }
    }
  }

  #remember(entry) {
    this.entries.push(entry);
    this.ids.add(entry.id);
    if (this.entries.length > MAX_IN_MEMORY) this.ids.delete(this.entries.shift().id);
  }

  /** Stores new entries and returns them. Entries sent twice after a lost reply are skipped. */
  add(rawEntries) {
    const added = [];
    const seen = new Set();
    for (const raw of rawEntries) {
      const entry = cleanEntry(raw);
      if (!entry || this.ids.has(entry.id) || seen.has(entry.id)) continue;
      seen.add(entry.id);
      added.push(entry);
    }
    if (added.length) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, added.map(entry => `${JSON.stringify(entry)}\n`).join(''));
      added.forEach(entry => this.#remember(entry));
    }
    return added;
  }

  list() { return [...this.entries].sort((a, b) => a.at - b.at); }
}
