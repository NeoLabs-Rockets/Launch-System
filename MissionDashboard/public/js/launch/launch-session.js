/*
  The launch itself: who holds the controller, its status, and the countdown.

  One device owns the Bluetooth link. Its session runs the countdown and sends the
  commands; the sessions on all other devices follow it through the server and pass
  their commands to it. This class touches no page elements, so tests can run it with
  a fake link.

  Safety rules it keeps:
    - The controller stops by itself 3 s after the last heartbeat, and at once when the
      connection drops. A countdown is therefore never continued after a drop.
    - A hold disarms the controller. Resuming means checking and arming again.
    - Ignition is announced only after the controller accepted the command.

  Events:
    'change'  something visible changed
    'event'   { type: countdown_start | countdown_tick | hold | abort | ignition | sync_lost, … }
    'log'     { type, text, data? } for the launch log, sent only by the owner
*/
import { Emitter } from '../lib/emitter.js';
import { makeId } from '../lib/id.js';
import { clamp } from '../lib/math.js';
import { describeControllerError, isControllerFault, parseControllerStatus } from './controller-status.js';

const HEARTBEAT_MS = 650;
const TICK_MS = 150;
const RELAY_TICK_MS = 950;
const STATUS_SETTLE_MS = 1500;
const SHARED_STALE_MS = 8000;
const IDLE = Object.freeze({ active: false, endsAt: 0, heldMs: null });
export const COUNTDOWN_SECONDS = { min: 5, max: 60, resumeMin: 10 };

const COMMAND_ERRORS = {
  no_ble_owner: 'No device is connected to the controller',
  owner_unreachable: 'The device that is connected to the controller has closed the app',
  ble_owner_is_this_device: 'This device lost the controller and is reconnecting. Try again in a moment'
};

export class LaunchSession extends Emitter {
  /** rocket: the rocket computer, which mirrors arming and the countdown. authorize: asks for the launch code. */
  constructor({ link, sync, rocket, authorize, hostInfo = () => null }) {
    super();
    Object.assign(this, { link, sync, rocket, authorize, hostInfo });
    this.ownStatus = null;
    this.shared = {};
    this.sharedAt = 0;
    this.viewers = 1;
    this.countdown = IDLE;
    this.message = { text: 'Not connected', tone: '' };

    this.lastEvent = null;
    this.seenEvents = new Set();
    this.tickTimer = this.heartbeatTimer = this.leaseTimer = null;
    this.tickRelayedAt = 0;
    this.countdownStartedAt = 0;
    this.stopRequestedAt = 0;
    this.firing = null; // while an ignition command is under way
    this.authAnswer = null;
    this.commandQueue = Promise.resolve();
    this.restoredAt = this.reclaimedAt = 0;
    this.#listen();
  }

  /* ── What the views ask ── */

  get owns() { return this.link.connected; }
  get reconnecting() { return this.link.state === 'reconnecting'; }
  get linked() { return this.owns || !!this.shared.ownerActive; }
  get status() { return (this.owns ? this.ownStatus : this.shared.ownerActive && this.shared.status) || {}; }
  /** Another device holds the controller. */
  get foreignOwner() { return !!this.shared.ownerActive && !this.shared.youAreOwner && !this.owns; }
  /** The lease is ours but the Bluetooth link is down, so no command can get through. */
  get cutOff() { return !!this.shared.youAreOwner && !this.owns; }
  get counting() { return this.countdown.active || !!this.status.countdown; }
  get held() { return this.countdown.heldMs != null; }
  get leftMs() { return Math.max(0, this.countdown.endsAt - Date.now()); }
  get deviceName() { return this.owns || this.reconnecting ? this.link.deviceName : this.shared.ownerName || ''; }
  /** Seconds a held countdown continues with. */
  get resumeSeconds() { return clamp(Math.ceil(this.countdown.heldMs / 1000), COUNTDOWN_SECONDS.resumeMin, COUNTDOWN_SECONDS.max); }

  say(text, tone = '') {
    this.message = { text, tone };
    this.emit('change');
  }

  #log(type, text, data) { this.emit('log', { type, text, data }); }

  /* ── Connecting ── */

  async start() {
    this.sync.start();
    setInterval(() => this.#checkShared(), 1000);
    const state = await this.sync.fetchState().catch(() => null);
    if (state) this.#receiveState(state);
    if (this.foreignOwner) return;
    if (!this.link.constructor.supported()) return this.say('This browser has no Bluetooth. Use Chrome or Edge', 'bad');
    if (this.link.state === 'idle') await this.#restore('Looking for the controller…');
  }

  async connect() {
    if (this.reconnecting) return this.link.retryNow();
    this.say('Choose the controller…', 'warn');
    try {
      const state = await this.sync.fetchState().catch(() => null);
      if (state) this.#receiveState(state);
      if (this.foreignOwner) throw new Error('Another device is already connected to the controller');
      await this.link.connectViaChooser();
    } catch (error) {
      // Closing the browser's device list is a choice, not a fault.
      if (error.name === 'NotFoundError') this.say('Not connected');
      else this.say(`Could not connect: ${error.message}`, 'bad');
    }
  }

  async disconnect() {
    if (this.countdown.active || this.status.armed) await this.abort('Disconnected').catch(() => {});
    this.link.disconnect();
  }

  async #restore(text) {
    if (Date.now() - this.restoredAt < 15000) return;
    this.restoredAt = Date.now();
    this.say(text, 'warn');
    try {
      if (!await this.link.restoreGranted()) this.say('Not connected');
    } catch {
      this.say('Could not reconnect. Open the console to try again', 'warn');
    }
  }

  /** Called when the page closes, so another device can take over at once. */
  leave() { if (this.owns || this.reconnecting) this.sync.releaseOwner(); }

  #listen() {
    const { link, sync } = this;
    link.on('state', detail => this.#onLinkState(detail));
    link.on('status', raw => this.#onStatus(parseControllerStatus(raw)));
    link.on('health', ({ staleMs }) => {
      const silent = staleMs > 3500;
      if (silent !== !!this.silent) this.#announceLink(this.silent = silent);
    });
    sync.on('shared_state', state => this.#receiveState(state));
    sync.on('client_count', ({ clients }) => { this.viewers = clients; this.emit('change'); });
    sync.on('launch_event', message => { if (!this.owns) this.#follow(message); });
    sync.on('remote_command', message => {
      // One at a time, so each answer carries the status that belongs to its command.
      if (this.owns) this.commandQueue = this.commandQueue.then(() => this.#runRemote(message));
    });
    sync.on('auth_request', async ({ requestId, code }) => {
      if (this.owns) sync.answerAuth(requestId, await this.#checkCode(code));
    });
    sync.on('stream', ({ open }) => {
      if (!open && !this.owns) this.say('Reconnecting to the server…', 'warn');
      else if (open) this.#announceLink();
    });
  }

  #announceLink(silent = false) {
    if (silent) this.say('The controller is not answering', 'warn');
    else if (this.owns) this.say(`Connected to ${this.link.deviceName || 'controller'}`, 'ok');
    else if (this.linked) this.say(this.shared.reconnecting ? 'The connected device is looking for the controller…' : `Connected through ${this.shared.ownerName || 'another device'}`, this.shared.reconnecting ? 'warn' : 'ok');
    else if (this.message.text.startsWith('Reconnecting to the server')) this.say('Not connected');
  }

  #onLinkState({ state, reason, attempt, error }) {
    if (state === 'connecting') this.say(`Connecting to ${this.link.deviceName || 'controller'}…`, 'warn');
    else if (state === 'connected') this.#takeOwnership();
    else if (state === 'reconnecting') {
      if (attempt === 1) this.#onLinkLost();
      this.say(reason === 'ota_reboot' ? 'New firmware installed, waiting for the restart…' : `Connection lost, trying again (${attempt})…`, 'warn');
      this.#publishLease();
    } else {
      this.#onLinkLost();
      clearInterval(this.leaseTimer);
      this.sync.releaseOwner();
      this.shared = {};
      this.countdown = IDLE;
      if (reason === 'gave_up') this.say('Could not reconnect. Check power and distance, then connect again', 'bad');
      else if (reason === 'connect_failed') this.say(`Could not connect: ${error}`, 'bad');
      else this.say('Not connected');
    }
  }

  /** The controller has already stopped itself. Make this side agree with it. */
  #onLinkLost() {
    if (this.countdown.active) this.#stop('abort', { reason: 'The Bluetooth connection was lost' });
    else if (this.ownStatus?.armed) this.#log('link_lost', 'Connection lost while armed. The controller disarms itself');
    this.ownStatus = null;
  }

  async #takeOwnership() {
    this.silent = false;
    this.#announceLink();
    const claim = await this.sync.claimOwner({ deviceName: this.link.deviceName, status: this.ownStatus });
    if (!this.owns) return;
    if (claim.conflict) {
      this.link.disconnect();
      if (claim.state) this.#receiveState(claim.state);
      this.say('Another device is already connected to the controller', 'bad');
      return;
    }
    if (claim.state) this.shared = claim.state;
    if (!claim.ok) this.say('Connected, but other devices cannot follow: the server is not reachable', 'warn');
    clearInterval(this.leaseTimer);
    this.leaseTimer = setInterval(() => this.#publishLease(), 1000);
    this.#publishLease();
  }

  async #publishLease() {
    if (!this.owns && !this.reconnecting) return;
    const { active, heldMs } = this.countdown;
    const response = await this.sync.relay({
      type: 'owner_heartbeat',
      connected: this.owns,
      reconnecting: this.reconnecting,
      deviceName: this.link.deviceName,
      status: this.owns ? this.ownStatus : null,
      countdown: active ? { active, left: Math.ceil(this.leftMs / 1000), leftMs: this.leftMs } : { active, held: this.held, heldMs },
      lastEvent: this.lastEvent,
      host: this.hostInfo()
    });
    // The server gave the lease to someone else although the link is here. Ask again.
    if (response?.status !== 409 || !this.owns || Date.now() - this.reclaimedAt < 10000) return;
    this.reclaimedAt = Date.now();
    const claim = await this.sync.claimOwner({ deviceName: this.link.deviceName, status: this.ownStatus });
    if (!claim.ok) this.say('Another dashboard claims the controller. This device still controls it', 'warn');
  }

  /* ── Status from the controller ── */

  #onStatus(status) {
    const before = this.ownStatus;
    this.ownStatus = status;
    if (status.error.startsWith('auth_')) this.authAnswer?.(status.error === 'auth_ok');
    if (this.firing) this.#checkFiring(status);

    if (this.countdown.active && !status.countdown) {
      // The last message from before the start can still arrive late. A fault is never old:
      // each command clears it.
      const settled = Date.now() - this.countdownStartedAt > STATUS_SETTLE_MS;
      if (settled || isControllerFault(status.error)) {
        this.#stop('abort', { reason: status.error ? describeControllerError(status.error) : 'The controller stopped the countdown' });
      }
    }
    if (status.armed && !before?.armed) this.#log('armed', 'Controller armed', { igniterIgnored: status.continuityOverride, temperatureIgnored: status.temperatureOverride });
    if (before?.armed && !status.armed && !status.firing && Date.now() - this.stopRequestedAt > 3000) {
      this.#log('disarmed', status.error ? describeControllerError(status.error) : 'Controller disarmed itself');
    }
    if (isControllerFault(status.error) && status.error !== before?.error) this.say(describeControllerError(status.error), 'warn');
    this.emit('change');
  }

  /** Asks for a status and waits for it, at most one second. */
  async #freshStatus() {
    const before = this.ownStatus;
    await this.link.send({ cmd: 'status' });
    for (let i = 0; i < 40 && this.ownStatus === before; i++) await new Promise(resolve => setTimeout(resolve, 25));
  }

  async #checkCode(code) {
    const answer = new Promise(resolve => {
      this.authAnswer = resolve;
      setTimeout(() => resolve(false), 2500);
    });
    try { await this.link.send({ cmd: 'auth', code }); } catch { return false; }
    return answer;
  }

  /* ── Commands. The same calls work on every device ── */

  /** Runs the command here, or passes it to the device that holds the link. */
  async #command(name, args, run) {
    if (this.owns) return run();
    if (this.cutOff) {
      this.#restore('Reconnecting to the controller…');
      throw new Error(COMMAND_ERRORS.ble_owner_is_this_device);
    }
    try {
      await this.sync.sendCommand(name, args, this.authorize);
    } catch (error) {
      throw new Error(COMMAND_ERRORS[error.message] || error.message);
    }
  }

  arm() {
    return this.#command('arm', {}, async () => {
      await this.link.send({ cmd: 'arm' });
      this.#mirror('arm');
    });
  }

  disarm() {
    return this.#command('disarm', {}, async () => {
      this.stopRequestedAt = Date.now();
      await this.link.send({ cmd: 'disarm' });
      this.#mirror('disarm');
      this.#stop('abort', { reason: 'Disarmed', logType: 'disarmed' });
    });
  }

  setOverride(kind, enabled) {
    const name = `${kind}_override`;
    return this.#command(name, { enabled }, async () => {
      await this.link.send({ cmd: name, enabled: enabled ? 1 : 0 });
      const what = kind === 'continuity' ? 'Igniter check' : 'Temperature limit';
      this.#log(enabled ? 'override_on' : 'override_off', `${what} ${enabled ? 'ignored' : 'active again'}`);
    });
  }

  startCountdown(seconds) {
    const length = clamp(Number(seconds), COUNTDOWN_SECONDS.min, COUNTDOWN_SECONDS.max);
    return this.#command('countdown_start', { seconds: length }, async () => {
      if (this.countdown.active) throw new Error('A countdown is already running');
      await this.link.send({ cmd: 'countdown_start', seconds: length });
      const resumed = this.held;
      this.countdownStartedAt = Date.now();
      this.countdown = { active: true, endsAt: Date.now() + length * 1000, heldMs: null };
      this.#publish({ type: 'countdown_start', seconds: length, left: length, leftMs: length * 1000 });
      this.#log('countdown_start', `Countdown ${resumed ? 'resumed' : 'started'}, ${length} s`);
      // The heartbeat comes first: waiting for the rocket could take longer than the
      // controller's 3 s limit.
      this.link.setPingSuspended(true);
      this.#heartbeat();
      this.tickTimer = setInterval(() => this.#tick(), TICK_MS);
      this.#mirror('countdownStart', this.countdown.endsAt);
    });
  }

  hold() {
    return this.#command('hold', {}, async () => {
      if (!this.countdown.active) throw new Error('No countdown is running');
      const leftMs = this.leftMs;
      this.stopRequestedAt = Date.now();
      // First, and even if sending fails: without the heartbeat the controller stops too.
      this.#stop('hold', { leftMs });
      this.#mirror('disarm');
      await this.link.send({ cmd: 'disarm', reason: 'hold' });
    });
  }

  abort(reason = 'Aborted by hand') {
    return this.#command('abort', {}, async () => {
      this.stopRequestedAt = Date.now();
      this.#stop('abort', { reason });
      this.#mirror('abort');
      await this.link.send({ cmd: 'abort' });
    });
  }

  async #runRemote({ commandId, command, args = {} }) {
    const commands = {
      arm: () => this.arm(),
      disarm: () => this.disarm(),
      countdown_start: () => this.startCountdown(args.seconds),
      hold: () => this.hold(),
      abort: () => this.abort('Aborted from another device'),
      continuity_override: () => this.setOverride('continuity', !!args.enabled),
      temperature_override: () => this.setOverride('temperature', !!args.enabled)
    };
    let error = null;
    try {
      if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command: ${command}`);
      await commands[command]();
      await this.#freshStatus();
    } catch (failure) {
      error = failure.message;
    }
    this.sync.relay({ type: 'command_result', commandId, ok: !error, error, status: this.ownStatus });
  }

  /** The rocket computer has its own link. Trouble there must never delay the controller. */
  #mirror(action, ...args) {
    Promise.resolve(this.rocket?.[action]?.(...args)).catch(error => console.warn(`[rocket] ${action}:`, error.message));
  }

  /* ── Running countdown, only on the owner ── */

  async #heartbeat() {
    clearTimeout(this.heartbeatTimer);
    const { countdown } = this;
    if (!countdown.active || !this.owns) return;
    const left = Math.ceil(this.leftMs / 1000);
    await this.link.send({ cmd: 'heartbeat', left }).catch(() => {});
    if (left > 0 && left % 2 === 0 && left !== this.mirroredSecond) {
      this.mirroredSecond = left;
      this.#mirror('countdownUpdate', countdown.endsAt);
    }
    // The next one waits for this write, so slow writes never pile up.
    if (this.countdown === countdown) this.heartbeatTimer = setTimeout(() => this.#heartbeat(), HEARTBEAT_MS);
  }

  #tick() {
    if (!this.countdown.active) return;
    if (this.leftMs <= 0) { this.#ignite(); return; }
    this.#publish({ type: 'countdown_tick', left: Math.ceil(this.leftMs / 1000), leftMs: this.leftMs });
  }

  #endTimers() {
    clearInterval(this.tickTimer);
    clearTimeout(this.heartbeatTimer);
    this.link.setPingSuspended(false);
  }

  /** Ends or holds the countdown on this side and tells everyone. */
  #stop(type, { reason = '', leftMs = null, logType = type } = {}) {
    const wasCounting = this.countdown.active;
    this.#endTimers();
    this.countdown = type === 'hold' ? { ...IDLE, heldMs: leftMs } : IDLE;
    this.#publish({ type, reason, ...(type === 'hold' && { leftMs }) });
    const at = leftMs != null ? ` at T-${Math.ceil(leftMs / 1000)}` : '';
    this.#log(logType, type === 'hold' ? `Countdown on hold${at}, controller disarmed` : reason);
    if (type === 'hold') this.say(`On hold${at}. Check and arm again to continue`, 'warn');
    else if (wasCounting) this.say(`Countdown stopped: ${reason}`, 'bad');
    else this.say(reason, 'warn');
  }

  async #ignite() {
    this.#endTimers();
    this.countdown = IDLE;
    this.firing = { announced: false };
    this.#log('ignition_sent', 'Ignition command sent');
    try {
      // The controller often answers before this write is confirmed.
      await this.link.send({ cmd: 'trigger' });
      this.#announceIgnition();
    } catch (error) {
      if (this.firing && !this.firing.announced) this.#refuseIgnition(`Ignition command failed: ${error.message}`);
    }
  }

  #checkFiring(status) {
    if (status.firing) {
      this.#announceIgnition();
      this.#log('fired', 'Controller confirms: ignition output on');
      this.firing = null;
    } else if (isControllerFault(status.error)) {
      this.#refuseIgnition(`No ignition: ${describeControllerError(status.error)}`);
    }
  }

  #announceIgnition() {
    if (!this.firing || this.firing.announced) return;
    this.firing.announced = true;
    this.#publish({ type: 'ignition' });
    this.say('Ignition', 'ok');
    this.#mirror('ignition');
  }

  #refuseIgnition(reason) {
    this.firing = null;
    this.#stop('abort', { reason });
  }

  /** Tells this page at once and the other devices through the server. */
  #publish(payload) {
    const message = { ...payload, eventId: makeId(), source: 'launch-dashboard', at: Date.now() };
    this.emit('event', message);
    if (payload.type === 'countdown_tick') {
      if (message.at - this.tickRelayedAt < RELAY_TICK_MS) return;
      this.tickRelayedAt = message.at;
    } else this.lastEvent = message;
    this.sync.relay(message);
  }

  /* ── Following another device ── */

  #receiveState(state) {
    const first = !this.sharedAt;
    this.shared = state;
    this.sharedAt = Date.now();
    this.viewers = Number(state.viewers) || this.viewers;
    if (!this.owns) {
      const { ownerActive, countdown, lastEvent } = state;
      if (ownerActive && lastEvent) {
        // A page that opens after the ignition must not start its T+ clock at zero.
        if (first && lastEvent.type === 'ignition') this.#isNew(lastEvent);
        else this.#follow(countdown?.active ? { ...lastEvent, remainingMs: countdown.remainingMs } : lastEvent);
      }
      this.#followCountdown(ownerActive ? countdown : null);
      if (ownerActive && !this.reconnecting) this.#announceLink();
      if (state.youAreOwner && this.link.state === 'idle' && this.link.constructor.supported()) this.#restore('Reconnecting to the controller…');
    }
    this.emit('change');
  }

  #isNew({ eventId }) {
    if (!eventId) return true;
    if (this.seenEvents.has(eventId)) return false;
    this.seenEvents.add(eventId);
    if (this.seenEvents.size > 100) this.seenEvents.delete(this.seenEvents.values().next().value);
    return true;
  }

  #follow(message) {
    if (!this.#isNew(message)) return;
    const leftMs = Number(message.remainingMs ?? message.leftMs);
    if (message.type.startsWith('countdown_')) this.countdown = { active: true, endsAt: Date.now() + leftMs, heldMs: null };
    else this.countdown = message.type === 'hold' ? { ...IDLE, heldMs: leftMs } : IDLE;
    this.emit('event', { ...message, leftMs });
    this.emit('change');
  }

  #followCountdown(countdown) {
    if (countdown?.active) this.countdown = { active: true, endsAt: Date.now() + Number(countdown.remainingMs), heldMs: null };
    else if (countdown?.held) this.countdown = { ...IDLE, heldMs: Number(countdown.heldMs) };
    else {
      const lost = this.countdown.active && !countdown;
      this.countdown = IDLE;
      if (lost) this.emit('event', { type: 'sync_lost', at: Date.now() });
    }
  }

  /** Without news from the server, the shared state is worth nothing. */
  #checkShared() {
    if (!this.owns && this.shared.ownerActive && Date.now() - this.sharedAt > SHARED_STALE_MS) {
      this.shared = {};
      this.#followCountdown(null);
      this.say('Lost contact with the connected device', 'warn');
    }
    this.emit('change');
  }
}
