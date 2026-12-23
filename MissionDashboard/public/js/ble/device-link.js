/*
  Web Bluetooth connection to one NeoLabs device. The launch controller and the
  rocket computer extend this class and add only what differs between them.

  States: idle → connecting → connected ⇄ reconnecting → idle

  Events:
    'state'       { state, reason?, attempt?, error? }
    'ota-status'  { state, received, total, error, version }
    'health'      { staleMs }, once a second while connected
    'parseerror'  a notification that was not valid JSON
    plus one event for each JSON channel, e.g. 'status' and 'telemetry'
*/
import { sleep, withTimeout } from '../lib/async.js';
import { Emitter } from '../lib/emitter.js';
import { makeId } from '../lib/id.js';

const CONNECT_TIMEOUT_MS = 10000;
const WRITE_TIMEOUT_MS = 4000;
const PING_INTERVAL_MS = 2000;
const RECONNECT_DELAYS_MS = [300, 700, 1500, 3000, 6000, 10000];
const MAX_RECONNECT_ATTEMPTS = 20;
const OTA_CHUNK_BYTES = 160;
const OTA_WINDOW_CHUNKS = 16;
const OTA_ACK_TIMEOUT_MS = 10000;

const encode = payload => new TextEncoder().encode(JSON.stringify(payload));

export class DeviceLink extends Emitter {
  static supported() { return typeof navigator !== 'undefined' && !!navigator.bluetooth; }

  /*
    options:
      label         name used in error messages
      nameKey       where the last device name is stored
      namePrefix    filter for the browser's device picker
      service, command, otaControl, otaData, otaStatus   UUIDs
      channels      [{ event, uuid, required }] with JSON notifications
      staleMs       silence after which the link counts as dead
      ping          command that proves the link is alive
  */
  constructor(options) {
    super();
    this.options = options;
    this.state = 'idle';
    this.device = null;
    this.lastKnownName = '';
    try { this.lastKnownName = localStorage.getItem(options.nameKey) || ''; } catch { /* storage blocked */ }
    // The controller ties arming to this id, so it must survive reconnects.
    this.sessionId = makeId();
    this.lastActivityAt = 0;
    this.lastParseError = null;

    this.gatt = null; // characteristics of the live connection
    this.writeChain = Promise.resolve();
    this.writeFailures = 0;
    this.pingSuspended = false;
    this.timers = [];
    this.connectSeq = 0;
    this.reconnectToken = 0;
    this.wakeReconnect = null;
    this.parseFailures = {};

    this.ota = { active: false, expectReboot: false, status: null, waiters: new Set() };
    this.onGattDisconnected = () => this.#drop('gatt_disconnected');
    // One fixed listener per channel, so connecting again never adds a second one.
    this.notify = {};
    for (const event of ['ota-status', ...options.channels.map(channel => channel.event)]) {
      this.notify[event] = e => this.#onNotification(event, e);
    }

    // Coming back to the tab retries at once instead of waiting out a long pause.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.retryNow();
    });
  }

  get connected() { return this.state === 'connected'; }
  get deviceName() { return this.device?.name || this.lastKnownName; }
  get otaSupported() { return !!this.gatt?.otaControl; }
  get otaInProgress() { return this.ota.active || this.ota.expectReboot; }

  /* ── What the devices do differently ── */

  /** Picks the device to reconnect to from those the browser already allows. */
  chooseGranted() { return null; }
  /** Adds the fields each command needs. */
  envelope(payload) { return payload; }
  /** Called after each successful connect. */
  async onConnected() { await this.send({ cmd: 'status' }); }
  firmwareVersion(status) { return status?.v; }

  /* ── Connecting ── */

  async connectViaChooser() {
    await this.connectDevice(await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: this.options.namePrefix }],
      optionalServices: [this.options.service]
    }));
  }

  /** Reconnects without the browser's picker. Resolves to false if no known device is there. */
  async restoreGranted() {
    const device = this.chooseGranted(await navigator.bluetooth?.getDevices?.() || []);
    if (!device) return false;
    await this.connectDevice(device);
    return true;
  }

  async connectDevice(device) {
    this.#cancelReconnect();
    this.device = device;
    if (device.name) {
      this.lastKnownName = device.name;
      try { localStorage.setItem(this.options.nameKey, device.name); } catch { /* storage blocked */ }
    }
    device.addEventListener('gattserverdisconnected', this.onGattDisconnected); // adding it twice has no effect
    this.#setState('connecting');
    try {
      await this.#establish(device);
    } catch (error) {
      this.#teardown('BLE disconnected');
      this.#setState('idle', { reason: 'connect_failed', error: String(error?.message || error) });
      throw error;
    }
  }

  async #establish(device) {
    const { service: serviceId, command, channels, otaControl, otaData, otaStatus, label } = this.options;
    const seq = ++this.connectSeq;
    const step = (promise, name) => withTimeout(promise, CONNECT_TIMEOUT_MS, `${label} ${name}`);
    const ensureCurrent = () => { if (seq !== this.connectSeq) throw new Error('connection attempt superseded'); };

    const server = await step(device.gatt.connect(), 'connect');
    const service = await step(server.getPrimaryService(serviceId), 'service discovery');
    const gatt = { command: await step(service.getCharacteristic(command), 'command lookup') };
    const listeners = [];
    for (const { event, uuid, required } of channels) {
      const lookup = step(service.getCharacteristic(uuid), `${event} lookup`);
      const characteristic = required ? await lookup : await lookup.catch(() => null);
      if (characteristic) listeners.push([characteristic, this.notify[event]]);
    }
    try {
      const [control, data, status] = await Promise.all([otaControl, otaData, otaStatus].map(id => service.getCharacteristic(id)));
      Object.assign(gatt, { otaControl: control, otaData: data });
      listeners.push([status, this.notify['ota-status']]);
    } catch {
      // Older firmware has no Bluetooth update. Everything else still works.
    }
    ensureCurrent();
    for (const [characteristic, listener] of listeners) {
      characteristic.addEventListener('characteristicvaluechanged', listener);
      await step(characteristic.startNotifications(), 'notifications');
    }
    ensureCurrent();

    this.gatt = gatt;
    this.ota.status = null;
    this.writeChain = Promise.resolve();
    this.writeFailures = 0;
    this.lastActivityAt = Date.now();
    this.#startTimers();
    this.#setState('connected');
    this.onConnected().catch(() => {});
  }

  /* ── Dropping and reconnecting ── */

  #drop(reason) {
    if (this.state !== 'connected') return;
    this.#teardown(this.ota.expectReboot ? 'Device restarting' : 'BLE disconnected');
    this.#reconnect(reason);
  }

  async #reconnect(firstReason) {
    const token = ++this.reconnectToken;
    const reason = () => this.ota.expectReboot ? 'ota_reboot' : firstReason;
    for (let attempt = 1; attempt <= MAX_RECONNECT_ATTEMPTS; attempt++) {
      this.#setState('reconnecting', { reason: reason(), attempt });
      const wait = RECONNECT_DELAYS_MS[Math.min(attempt - 1, RECONNECT_DELAYS_MS.length - 1)];
      await Promise.race([sleep(wait), new Promise(resolve => { this.wakeReconnect = resolve; })]);
      if (token !== this.reconnectToken) return;
      try {
        await this.#establish(this.device);
        return;
      } catch {
        if (token !== this.reconnectToken) return;
        this.#closeGatt();
      }
    }
    this.#teardown('BLE disconnected');
    this.#setState('idle', { reason: 'gave_up' });
  }

  retryNow() { if (this.state === 'reconnecting') this.wakeReconnect?.(); }

  disconnect() {
    this.ota.expectReboot = false;
    this.#cancelReconnect();
    this.connectSeq++;
    this.state = 'idle'; // first, so closing the connection is not taken for a drop
    this.#teardown('BLE disconnected');
    this.#setState('idle', { reason: 'user' });
  }

  #cancelReconnect() {
    this.reconnectToken++;
    this.wakeReconnect?.();
  }

  #closeGatt() { try { this.device?.gatt?.disconnect(); } catch { /* already closed */ } }

  #teardown(message) {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.gatt = null;
    if (this.state === 'connected') this.state = 'reconnecting';
    this.#closeGatt();
    for (const waiter of this.ota.waiters) waiter.reject(new Error(message));
    this.ota.waiters.clear();
  }

  #setState(state, detail = {}) {
    this.state = state;
    this.emit('state', { state, ...detail });
  }

  /* ── Commands. Written one after another; the browser allows only one write at a time ── */

  send(payload) {
    const { label } = this.options;
    if (!this.connected) return Promise.reject(new Error(`${label} ${this.state === 'reconnecting' ? 'reconnecting' : 'not connected'}`));
    const body = encode(this.envelope({ ...payload, sid: this.sessionId }));
    const run = this.writeChain.catch(() => {}).then(async () => {
      if (!this.connected) throw new Error(`${label} not connected`);
      try {
        await withTimeout(this.gatt.command.writeValueWithResponse(body), WRITE_TIMEOUT_MS, `${label} write`);
        this.writeFailures = 0;
        this.onWritten();
      } catch (error) {
        this.writeFailures++;
        const silent = Date.now() - this.lastActivityAt > 5000;
        if (!this.device?.gatt?.connected || (this.writeFailures >= 3 && silent)) this.#drop('write_failed');
        throw error;
      }
    });
    this.writeChain = run;
    return run;
  }

  /** Hook for devices whose write confirmation already proves the link. */
  onWritten() {}

  /** The countdown heartbeat and updates prove the link themselves and need the bandwidth. */
  setPingSuspended(suspended) { this.pingSuspended = !!suspended; }

  #startTimers() {
    this.timers = [
      setInterval(() => {
        if (this.connected && !this.pingSuspended) this.send({ cmd: this.options.ping }).catch(() => {});
      }, PING_INTERVAL_MS),
      setInterval(() => {
        const staleMs = Date.now() - this.lastActivityAt;
        this.emit('health', { staleMs });
        if (staleMs > this.options.staleMs) this.#drop('stale');
      }, 1000)
    ];
  }

  #onNotification(event, { target }) {
    const raw = new TextDecoder().decode(target.value);
    let message;
    try { message = JSON.parse(raw); } catch { this.#reportParseError(event, raw); return; }
    // Only a valid answer proves the device works, so only that counts as activity.
    this.lastActivityAt = Date.now();
    if (event === 'ota-status') this.#onOtaStatus(message);
    this.emit(event, message);
  }

  // JSON that starts well but has no end was cut off: the firmware sent more than one
  // notification can hold. Silence here would look like missing data.
  #reportParseError(kind, raw) {
    const count = this.parseFailures[kind] = (this.parseFailures[kind] || 0) + 1;
    const truncated = raw.startsWith('{') && !raw.trimEnd().endsWith('}');
    this.lastParseError = { kind, truncated, at: Date.now() };
    if (count === 1 || count % 50 === 0) {
      console.error(`[${this.options.label}] unreadable ${kind} message (${count}x)${truncated ? ', cut off by the Bluetooth size limit' : ''}:`, raw.slice(0, 120));
    }
    this.emit('parseerror', this.lastParseError);
  }

  /* ── Firmware update ── */

  async installFirmware(manifest, bytes) {
    if (!this.connected) throw new Error(`${this.options.label} not connected`);
    if (!this.otaSupported) throw new Error('This device needs one update over USB first');
    if (this.ota.active) throw new Error('A firmware update is already running');
    if (bytes.byteLength !== manifest.size) throw new Error('Firmware size does not match');

    this.ota.active = true;
    this.ota.status = null;
    this.setPingSuspended(true);
    try {
      await this.#otaCommand({ cmd: 'begin', size: manifest.size, sha256: manifest.sha256, version: manifest.version });
      await this.#otaAnswer(status => status.state === 'ready');
      for (let offset = 0; offset < bytes.byteLength;) {
        const windowEnd = Math.min(bytes.byteLength, offset + OTA_CHUNK_BYTES * OTA_WINDOW_CHUNKS);
        while (offset < windowEnd) {
          const end = Math.min(windowEnd, offset + OTA_CHUNK_BYTES);
          await this.#otaChunk(offset, bytes.subarray(offset, end));
          offset = end;
        }
        await this.#otaCommand({ cmd: 'status' });
        await this.#otaAnswer(status => Number(status.received) >= offset);
      }
      this.ota.expectReboot = true;
      await this.#otaCommand({ cmd: 'finish' });
      await this.#otaAnswer(status => status.state === 'complete');
    } catch (error) {
      this.ota.expectReboot = false;
      await this.#otaCommand({ cmd: 'abort' }).catch(() => {});
      throw error;
    } finally {
      this.ota.active = false;
      this.setPingSuspended(false);
    }
  }

  /** Resolves once the device is back and reports the new version. */
  async waitForFirmwareVersion(version, timeoutMs = 60000) {
    let stop;
    const updated = new Promise(resolve => {
      stop = this.on('status', status => { if (this.firmwareVersion(status) === version) resolve(); });
    });
    if (this.connected) this.send({ cmd: 'status' }).catch(() => {});
    try {
      await withTimeout(updated, timeoutMs, 'Restart with the new firmware');
    } finally {
      stop();
      this.ota.expectReboot = false;
    }
  }

  #otaChunk(offset, data) {
    const packet = new Uint8Array(4 + data.length);
    new DataView(packet.buffer).setUint32(0, offset, true);
    packet.set(data, 4);
    const target = this.gatt?.otaData;
    if (!target) throw new Error('BLE disconnected during the update');
    return withTimeout(
      target.writeValueWithoutResponse ? target.writeValueWithoutResponse(packet) : target.writeValueWithResponse(packet),
      WRITE_TIMEOUT_MS, 'Firmware transfer');
  }

  async #otaCommand(payload) {
    if (!this.gatt?.otaControl) throw new Error('Firmware update channel is gone');
    await withTimeout(this.gatt.otaControl.writeValueWithResponse(encode(payload)), WRITE_TIMEOUT_MS, 'Firmware command');
  }

  /** Waits for a matching answer. An error report from the device rejects. */
  async #otaAnswer(matches) {
    const done = status => status.state === 'error' || matches(status);
    let { status } = this.ota;
    if (!status || !done(status)) {
      let waiter;
      const answer = new Promise((resolve, reject) => { waiter = { done, resolve, reject }; });
      this.ota.waiters.add(waiter);
      try {
        status = await withTimeout(answer, OTA_ACK_TIMEOUT_MS, 'Firmware confirmation');
      } finally {
        this.ota.waiters.delete(waiter);
      }
    }
    if (status.state === 'error') throw new Error(status.error || 'The device rejected the firmware');
  }

  #onOtaStatus(status) {
    this.ota.status = status;
    for (const waiter of [...this.ota.waiters]) if (waiter.done(status)) waiter.resolve(status);
  }
}
