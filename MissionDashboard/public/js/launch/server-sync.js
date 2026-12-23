/*
  Everything this app says to its server about a launch: the live stream, the lease of
  the device that holds the Bluetooth link, commands to that device, and link quality.

  Events:
    'shared_state', 'client_count', 'remote_command', 'auth_request', 'launch_log'
    'launch_event'  countdown_start, countdown_tick, hold, abort, ignition
    'stream'        { open }
    'serverlink'    { state, latency, quality }
*/
import { postJson, sleep } from '../lib/async.js';
import { Emitter } from '../lib/emitter.js';
import { makeId } from '../lib/id.js';

const STREAM_SILENT_MS = 30000; // the server sends a heartbeat every 10 s
const COMMAND_TIMEOUT_MS = 8000;
const LAUNCH_EVENTS = new Set(['countdown_start', 'countdown_tick', 'hold', 'abort', 'ignition']);
const FORWARDED = new Set(['client_count', 'remote_command', 'auth_request', 'launch_log']);

export class ServerSync extends Emitter {
  #stream = null;
  #streamInstance = null;
  #lastMessageAt = 0;
  #pending = new Map();

  constructor(clientId) {
    super();
    this.clientId = clientId;
  }

  start() {
    this.#openStream();
    // A stream can stay open without delivering anything, for example after sleep.
    setInterval(() => {
      if (Date.now() - this.#lastMessageAt > STREAM_SILENT_MS || this.#stream.readyState === EventSource.CLOSED) {
        this.emit('stream', { open: false });
        this.#openStream();
      }
    }, 5000);
    this.#checkServer();
    setInterval(() => this.#checkServer(), 5000);
  }

  #openStream() {
    this.#stream?.close();
    const stream = this.#stream = new EventSource(`/api/launch-stream?clientId=${encodeURIComponent(this.clientId)}`);
    this.#lastMessageAt = Date.now();
    stream.onopen = () => this.emit('stream', { open: true });
    stream.onerror = () => { this.#streamInstance = null; this.emit('stream', { open: false }); };
    stream.onmessage = ({ data }) => {
      this.#lastMessageAt = Date.now();
      try { this.receive(JSON.parse(data)); } catch (error) { console.error('[sync] unreadable message:', error); }
    };
  }

  receive(message) {
    this.#streamInstance = message.serverInstanceId || this.#streamInstance;
    if (message.type === 'shared_state') this.emit('shared_state', message.state || {});
    else if (message.type === 'command_result') this.#resolveCommand(message);
    else if (LAUNCH_EVENTS.has(message.type)) this.emit('launch_event', message);
    else if (FORWARDED.has(message.type)) this.emit(message.type, message);
  }

  async #checkServer() {
    const started = performance.now();
    let state = 'nogo', latency = null;
    try {
      const response = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(2500) });
      const { instanceId } = await response.json();
      if (response.ok) latency = Math.round(performance.now() - started);
      // Two server processes behind one address do not share their state.
      const split = this.#streamInstance && instanceId !== this.#streamInstance;
      if (latency != null && latency <= 800 && !split) state = latency > 250 ? 'marginal' : 'go';
    } catch { /* unreachable */ }
    this.emit('serverlink', { state, latency, quality: { go: 'Good', marginal: 'Limited', nogo: 'Poor' }[state] });
  }

  /* ── Lease ── */

  /** Resolves to { ok, conflict, state }. */
  async claimOwner(info) {
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const response = await postJson('/api/auth/owner', { clientId: this.clientId, ...info });
        const { state = null } = await response.json().catch(() => ({}));
        if (response.ok || response.status === 409) return { ok: response.ok, conflict: !response.ok, state };
      } catch { /* try again */ }
      await sleep(250 * attempt);
    }
    return { ok: false, conflict: false, state: null };
  }

  /** Also works while the page closes. */
  releaseOwner() {
    const body = JSON.stringify({ clientId: this.clientId });
    if (navigator.sendBeacon?.('/api/auth/owner/release', new Blob([body], { type: 'application/json' }))) return;
    fetch('/api/auth/owner/release', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true
    }).catch(() => {});
  }

  async fetchState() {
    const response = await fetch(`/api/launch-state?clientId=${encodeURIComponent(this.clientId)}`);
    if (!response.ok) throw new Error(`launch state: HTTP ${response.status}`);
    return response.json();
  }

  /** Resolves to the response, or null without a connection. */
  relay(message) {
    return postJson('/api/launch-event', { ...message, clientId: this.clientId }).catch(() => null);
  }

  /** The controller's answer to a launch code that another device entered. */
  answerAuth(requestId, valid) {
    return postJson('/api/auth/result', { clientId: this.clientId, requestId, valid }).catch(() => null);
  }

  /* ── Commands to the device that holds the link ── */

  /** authorize() asks for the launch code and resolves to true once it was accepted. */
  async sendCommand(command, args, authorize) {
    for (let attempt = 0; ; attempt++) {
      const commandId = makeId();
      let settle;
      const result = new Promise((resolve, reject) => { settle = { resolve, reject }; });
      const timer = setTimeout(() => settle.reject(new Error('The connected device did not confirm the command')), COMMAND_TIMEOUT_MS);
      this.#pending.set(commandId, settle);
      result.catch(() => {}); // handled below, also when the request itself fails first
      try {
        const response = await postJson('/api/launch-command', { commandId, command, args, clientId: this.clientId })
          .catch(() => { throw new Error('The dashboard server is not reachable'); });
        if (response.ok) return await result;
        if (response.status !== 401 || attempt) {
          const { error } = await response.json().catch(() => ({}));
          throw new Error(error || 'The command failed');
        }
      } finally {
        clearTimeout(timer);
        this.#pending.delete(commandId);
      }
      if (!await authorize()) throw new Error('The launch code is needed for this');
    }
  }

  #resolveCommand({ commandId, ok, error }) {
    const pending = this.#pending.get(commandId);
    if (ok) pending?.resolve();
    else pending?.reject(new Error(error || 'The controller rejected the command'));
  }
}
