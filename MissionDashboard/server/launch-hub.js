/*
  Shared launch state. One browser owns the Bluetooth link to the controller; all
  others follow it through this hub and send their commands through it.
*/
import crypto from 'node:crypto';

// The controller enforces the tight safety timeout itself. This longer lease only
// keeps the owner from flapping when the server answers slowly.
const OWNER_TTL_MS = 15000;
const DURABLE_EVENTS = new Set(['countdown_start', 'hold', 'abort', 'ignition']);
const OWNER_ONLY_EVENTS = new Set(['countdown_start', 'countdown_tick', 'hold', 'ignition']);
export const REMOTE_COMMANDS = new Set([
  'arm', 'disarm', 'countdown_start', 'hold', 'abort', 'continuity_override', 'temperature_override'
]);

const NO_OWNER = {
  ownerId: null, ownerName: '', connected: false, reconnecting: false, status: null, countdown: null, host: null
};

function publicEvent(value) {
  if (!value || typeof value !== 'object' || !DURABLE_EVENTS.has(value.type)) return null;
  const { clientId, ownerId, ...event } = value;
  event.eventId = String(event.eventId || '').slice(0, 100);
  event.at = Number.isFinite(Number(event.at)) ? Number(event.at) : Date.now();
  return event;
}

function newerEvent(current, candidate) {
  const event = publicEvent(candidate);
  return event && (!current || event.at >= Number(current.at || 0)) ? event : current || null;
}

function publicHost(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    visibility: value.visibility === 'visible' ? 'visible' : 'hidden',
    wakeLockSupported: value.wakeLockSupported === true,
    wakeLockActive: value.wakeLockActive === true
  };
}

export class LaunchHub {
  constructor() {
    this.instanceId = crypto.randomUUID();
    this.clients = new Map(); // response -> clientId
    this.state = { ...NO_OWNER, lastEvent: null, updatedAt: Date.now() };
  }

  get ownerId() { return this.state.ownerId; }
  ownerAlive() { return !!this.state.ownerId && Date.now() - this.state.updatedAt < OWNER_TTL_MS; }
  isOwner(clientId) { return this.ownerAlive() && clientId === this.state.ownerId; }
  ownerOnline() { return [...this.clients.values()].includes(this.state.ownerId); }

  #update(patch) {
    this.state = { ...this.state, ...patch, updatedAt: Date.now() };
  }

  /* ── Streams ── */

  addClient(res, clientId) {
    this.clients.set(res, clientId);
    this.#write(res, { type: 'shared_state', state: this.stateFor(clientId) });
    this.emitClientCount();
  }

  removeClient(res) {
    this.clients.delete(res);
    this.emitClientCount();
  }

  closeAll() {
    for (const res of this.clients.keys()) try { res.end(); } catch { /* already gone */ }
    this.clients.clear();
  }

  #write(res, payload) {
    try {
      res.write(`data: ${JSON.stringify({ ...payload, serverAt: Date.now(), serverInstanceId: this.instanceId })}\n\n`);
    } catch {
      this.clients.delete(res);
    }
  }

  emit(payload, onlyClientId = null) {
    for (const [res, clientId] of this.clients) {
      if (!onlyClientId || clientId === onlyClientId) this.#write(res, payload);
    }
  }

  emitClientCount() { this.emit({ type: 'client_count', clients: this.clients.size }); }

  // The public state hides ownerId, so each client is told whether the lease is
  // its own. Otherwise the owner would treat itself as "another device".
  emitState() {
    for (const [res, clientId] of this.clients) this.#write(res, { type: 'shared_state', state: this.stateFor(clientId) });
  }

  stateFor(clientId) {
    this.expireOwner();
    const { ownerId, ...state } = this.state;
    if (state.countdown?.active) {
      state.countdown = { ...state.countdown, remainingMs: Math.max(0, Number(state.countdown.endsAtServer || 0) - Date.now()) };
    }
    const ownerActive = this.ownerAlive();
    return {
      ...state,
      ownerActive,
      ...(ownerActive && clientId && clientId === ownerId ? { youAreOwner: true } : {}),
      viewers: this.clients.size,
      serverAt: Date.now(),
      serverInstanceId: this.instanceId
    };
  }

  /* ── Owner lease ── */

  #dropOwner(reason) {
    const { countdown, status, lastEvent } = this.state;
    const unfinished = countdown?.active || status?.armed || ['countdown_start', 'hold'].includes(lastEvent?.type);
    this.#update({
      ...NO_OWNER,
      // A real ignition is not replayed after the owner is gone: cameras that saw
      // it keep running, and new ones must not start a T+ clock.
      lastEvent: unfinished
        ? { type: 'abort', eventId: crypto.randomUUID(), source: 'launch-dashboard', reason, at: Date.now() }
        : lastEvent?.type === 'abort' ? lastEvent : null
    });
  }

  /** Returns true when a silent owner was removed. */
  expireOwner() {
    if (this.ownerAlive() || !(this.state.connected || this.state.ownerId)) return false;
    this.#dropOwner('BLE owner lease expired');
    return true;
  }

  /** Returns false when another device holds the lease. */
  claim(clientId, { deviceName, status, host } = {}) {
    if (this.ownerAlive() && this.state.ownerId !== clientId) return false;
    // A reconnect of the same dashboard renews its lease. It must not look like an
    // abort to the others while the countdown resumes.
    const renewing = this.isOwner(clientId);
    this.#update({
      ownerId: clientId,
      ownerName: String(deviceName || this.state.ownerName || 'NeoLabs controller'),
      connected: true,
      reconnecting: false,
      status: status || this.state.status,
      countdown: renewing ? this.state.countdown : { active: false, endsAtServer: null, left: 0 },
      lastEvent: renewing ? this.state.lastEvent : null,
      host: publicHost(host) || (renewing ? this.state.host : null)
    });
    this.emitState();
    return true;
  }

  release(clientId) {
    if (!clientId || this.state.ownerId !== clientId) return false;
    this.#dropOwner('BLE owner released the session');
    this.emitState();
    return true;
  }

  /* ── Messages from browsers. Each returns { status, body } ── */

  heartbeat(payload) {
    const clientId = String(payload.clientId || '');
    if (!clientId) return { status: 400, body: { error: 'client_id_required' } };
    const mine = this.state.ownerId === clientId;
    if (!payload.connected && this.state.ownerId && !mine) return { status: 200, body: { ok: true, ignored: true } };
    if (payload.connected && this.ownerAlive() && !mine) {
      return { status: 409, body: { error: 'ble_owner_exists', state: this.stateFor() } };
    }
    // While the owner reconnects to the controller it keeps its lease, so a short
    // radio gap does not bounce ownership between devices.
    const keepLease = !payload.connected && payload.reconnecting === true && mine;
    if (!payload.connected && !keepLease) {
      if (mine) this.#dropOwner('BLE controller link lost');
    } else {
      const countdown = payload.countdown;
      this.#update({
        ownerId: clientId,
        ownerName: String(payload.deviceName || this.state.ownerName || 'NeoLabs controller'),
        connected: !!payload.connected,
        reconnecting: keepLease,
        status: payload.connected ? payload.status || this.state.status : null,
        countdown: !payload.connected ? null
          : countdown?.active ? { ...countdown, endsAtServer: Date.now() + remainingMs(countdown) }
          : countdown ?? this.state.countdown,
        lastEvent: newerEvent(this.state.lastEvent, payload.lastEvent),
        host: publicHost(payload.host) || this.state.host
      });
    }
    this.emitState();
    return { status: 200, body: { ok: true, clients: this.clients.size } };
  }

  commandResult(payload) {
    if (!this.isOwner(payload.clientId)) return { status: 403, body: { error: 'owner_event_required' } };
    this.#update({ status: payload.status || this.state.status });
    this.emit(payload);
    this.emitState();
    return { status: 200, body: { ok: true, clients: this.clients.size } };
  }

  launchEvent(payload) {
    const fromOwner = this.isOwner(payload.clientId);
    if (OWNER_ONLY_EVENTS.has(payload.type) && !fromOwner) return { status: 403, body: { error: 'active_ble_owner_required' } };
    if (this.ownerAlive() && !fromOwner) return { status: 403, body: { error: 'owner_event_required' } };
    let countdown = this.state.countdown;
    let outgoing = payload;
    if (payload.type === 'countdown_start' || payload.type === 'countdown_tick') {
      const left = remainingMs(payload);
      countdown = {
        active: true,
        endsAtServer: Date.now() + left,
        left: Number.isFinite(Number(payload.left)) ? Number(payload.left) : null,
        remainingMs: left
      };
      outgoing = { ...payload, remainingMs: left };
    } else if (payload.type === 'hold') {
      countdown = { active: false, held: true, heldMs: remainingMs(payload), left: 0 };
    } else if (payload.type === 'abort' || payload.type === 'ignition') {
      countdown = { active: false, endsAtServer: null, left: 0 };
    }
    this.#update({ countdown, lastEvent: newerEvent(this.state.lastEvent, outgoing) });
    this.emit(outgoing);
    this.emitState();
    return { status: 200, body: { ok: true, clients: this.clients.size } };
  }
}

function remainingMs({ leftMs, left, seconds, endsAt }) {
  if (leftMs != null && Number.isFinite(Number(leftMs))) return Math.max(0, Number(leftMs));
  const fromSeconds = Number(left || seconds) * 1000;
  if (fromSeconds > 0) return fromSeconds;
  return Math.max(0, Number(endsAt) - Date.now()) || 0;
}
