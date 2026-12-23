// Launch controller with the rules of ESP32_AP_Trigger.ino: heartbeat limit, igniter
// circuit, temperature limit, hold. Times come from Date.now(), so tests can control them.
const IGNITION_MS = 1000;

export class SimulatedController {
  constructor() {
    this.state = { a: 0, f: 0, c: 0, l: 0, q: 1, b: 0, t: 21.5, p: 0, e: '', v: '1.0.0-test' };
    this.received = [];
    this.onStatus = () => {};
    this.lastHeartbeat = 0;
  }

  get outputs() { return this.received.filter(({ cmd }) => cmd === 'trigger').length; }

  report() { this.onStatus({ ...this.state }); }

  safeStop(reason) {
    Object.assign(this.state, { a: 0, f: 0, c: 0, b: 0, p: 0, e: reason });
    this.report();
  }

  #blocked() {
    if (this.state.t >= 40 && !this.state.p) return 'over_temperature';
    return this.state.q || this.state.b ? '' : 'no_continuity';
  }

  /** Runs regularly, like loop() on the device. */
  loop() {
    if (this.state.f && Date.now() - this.firedAt > IGNITION_MS) { this.state.f = 0; this.report(); }
    if (this.state.c && Date.now() - this.lastHeartbeat > 3000) this.safeStop('heartbeat_lost');
    if (this.state.a && this.#blocked()) this.safeStop(this.#blocked() === 'no_continuity' ? 'continuity_lost' : 'over_temperature');
  }

  command(message) {
    const { state } = this;
    this.received.push(message);
    state.e = '';
    switch (message.cmd) {
      case 'arm':
        if (this.#blocked()) { state.e = this.#blocked(); break; }
        state.a = 1;
        break;
      case 'disarm': return this.safeStop(state.c && message.reason === 'hold' ? 'hold' : '');
      case 'abort': return this.safeStop('');
      case 'continuity_override': state.b = message.enabled; break;
      case 'temperature_override': state.p = message.enabled; break;
      case 'countdown_start':
        if (!state.a) { state.e = 'not_armed'; break; }
        state.c = 1;
        this.lastHeartbeat = Date.now();
        break;
      case 'heartbeat': this.lastHeartbeat = Date.now(); break;
      case 'trigger':
        if (!state.a) { state.e = 'not_armed'; break; }
        if (this.#blocked()) return this.safeStop(this.#blocked());
        if (!state.c || Date.now() - this.lastHeartbeat > 3000) return this.safeStop('heartbeat_lost');
        this.firedAt = Date.now();
        Object.assign(state, { a: 0, c: 0, f: 1, b: 0, p: 0 });
        break;
    }
    this.report();
  }
}
