/*
  The rocket computer: its latest status and telemetry, and the commands that mirror
  the launch. It never takes part in the decision to launch.
  Events: 'change', 'telemetry' { h, vz, g, p, fps }
*/
import { Emitter } from '../lib/emitter.js';
import { isInFlight, isRecording } from './rocket-status.js';

export class RocketComputer extends Emitter {
  constructor(link) {
    super();
    Object.assign(this, { link, status: null, telemetry: null, problem: '' });
    /** Losing contact is normal from ignition until the recording ends. */
    this.lossExpected = false;
    link.on('state', () => this.emit('change'));
    link.on('health', () => this.emit('change'));
    link.on('status', status => {
      this.status = status;
      this.problem = '';
      this.lossExpected = isInFlight(status) || (this.lossExpected && isRecording(status));
      this.emit('change');
    });
    link.on('telemetry', telemetry => {
      this.telemetry = telemetry;
      this.emit('telemetry', telemetry);
      this.emit('change');
    });
  }

  get connected() { return this.link.connected; }
  get inFlight() { return isInFlight(this.status); }
  get recording() { return isRecording(this.status); }
  get outOfRange() { return this.lossExpected && !this.connected; }

  async connect() {
    if (this.link.state === 'reconnecting') return this.link.retryNow();
    this.problem = '';
    try { await this.link.connectViaChooser(); } catch (error) {
      // Closing the browser's device list is a choice, not a fault.
      if (error.name !== 'NotFoundError') this.problem = error.message;
    }
    this.emit('change');
  }

  disconnect() {
    this.lossExpected = false;
    this.link.disconnect();
    this.emit('change');
  }

  /** A button on the rocket card. Problems are shown there. */
  async command(payload) {
    try { await this.link.send(payload); } catch (error) { this.problem = error.message; }
    this.emit('change');
  }

  /* ── Mirrors the launch. Without a link these do nothing ── */

  async #send(...messages) {
    for (const message of messages) if (this.connected) await this.link.send(message);
  }
  #timeSync() { return { cmd: 'sync_time', unix_ms: Date.now(), rtt_ms: 20 }; }
  static #countdown(cmd, field, ignitionAt) {
    return { cmd, [field]: Math.ceil((ignitionAt - Date.now()) / 1000), ignition_unix_ms: ignitionAt };
  }

  arm() { return this.#send(this.#timeSync(), { cmd: 'arm' }); }
  async disarm() { if (!this.inFlight) await this.#send({ cmd: 'disarm' }); }
  countdownStart(ignitionAt) { return this.#send(this.#timeSync(), RocketComputer.#countdown('countdown_start', 'seconds', ignitionAt)); }
  countdownUpdate(ignitionAt) { return this.#send(RocketComputer.#countdown('countdown_update', 'left', ignitionAt)); }
  abort() { return this.#send({ cmd: 'abort', reason: 'dashboard_abort' }); }
  ignition() { if (this.connected) { this.lossExpected = true; this.emit('change'); } }
}
