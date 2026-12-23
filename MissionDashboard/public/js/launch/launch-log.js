/*
  Launch log. Entries go to the server; until it has them they wait in this browser, so
  nothing is lost without a connection.
*/
import { postJson } from '../lib/async.js';
import { Emitter } from '../lib/emitter.js';
import { makeId } from '../lib/id.js';
import { readJson, writeJson } from '../lib/storage.js';

const QUEUE_KEY = 'neolabs.launch.logQueue';
const BATCH = 100;
const NEW_LAUNCH_AFTER_MS = 30 * 60 * 1000;

export class LaunchLog extends Emitter {
  constructor(device) {
    super();
    this.device = device;
    this.saved = [];
    const queued = readJson(QUEUE_KEY);
    this.queue = Array.isArray(queued) ? queued : [];
    this.sending = false;
  }

  start(sync) {
    sync.on('launch_log', () => this.load());
    sync.on('stream', ({ open }) => { if (open) this.load(); });
    setInterval(() => this.#send(), 10000);
  }

  add(type, text, data) {
    this.queue.push({ id: makeId(), type, at: Date.now(), device: this.device, text, ...(data && { data }) });
    writeJson(QUEUE_KEY, this.queue);
    this.emit('change');
    this.#send();
  }

  async #send() {
    if (this.sending || !this.queue.length) return;
    this.sending = true;
    const batch = this.queue.slice(0, BATCH);
    const response = await postJson('/api/launch-log', { entries: batch }).catch(() => null);
    this.sending = false;
    if (!response?.ok) return;
    this.saved.push(...batch);
    this.queue = this.queue.slice(batch.length);
    writeJson(QUEUE_KEY, this.queue);
    this.emit('change');
    this.#send();
  }

  async load() {
    const response = await fetch('/api/launch-log', { cache: 'no-store' }).catch(() => null);
    if (!response?.ok) return;
    this.saved = (await response.json()).entries;
    this.emit('change');
    this.#send();
  }

  get waiting() { return this.queue.length; }

  get entries() {
    const byId = new Map([...this.saved, ...this.queue].map(entry => [entry.id, entry]));
    return [...byId.values()].sort((a, b) => a.at - b.at);
  }
}

/** Splits entries into launches: a new one begins after an ignition or a long pause. */
export function groupLaunches(entries) {
  const launches = [];
  let current = null, fired = false;
  for (const entry of entries) {
    const pause = current && entry.at - current.at(-1).at > NEW_LAUNCH_AFTER_MS;
    // What follows the ignition, such as the landing, still belongs to that launch.
    const nextStart = fired && ['go_check', 'armed', 'check_ignored'].includes(entry.type);
    if (!current || pause || nextStart) { launches.push(current = []); fired = false; }
    current.push(entry);
    if (['ignition_sent', 'fired'].includes(entry.type)) fired = true;
  }
  return launches;
}
