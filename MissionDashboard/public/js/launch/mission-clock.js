/*
  Time before and after ignition, for every view that shows it.
  phase: idle, counting, held, flight
*/
export class MissionClock {
  constructor(session) {
    this.session = session;
    this.ignitionAt = null;
    this.totalMs = 0;
    this.outcome = 'Idle';
    session.on('event', event => this.#follow(event));
    // Arming for the next launch ends the T+ clock of the last one.
    session.on('change', () => { if (this.ignitionAt && session.status.armed && !session.status.firing && this.elapsedMs > 5000) this.reset(); });
  }

  #follow({ type, leftMs }) {
    if (type === 'countdown_start') {
      this.ignitionAt = null;
      this.totalMs = Math.max(1000, leftMs);
    } else if (type === 'ignition') this.ignitionAt = Date.now();
    else if (type !== 'countdown_tick') this.ignitionAt = null;
    this.outcome = { abort: 'Aborted', sync_lost: 'Contact lost, outcome unknown' }[type] || 'Idle';
  }

  reset() { this.ignitionAt = null; this.outcome = 'Idle'; }

  get phase() {
    if (this.ignitionAt) return 'flight';
    return this.session.countdown.active ? 'counting' : this.session.held ? 'held' : 'idle';
  }
  get elapsedMs() { return this.ignitionAt ? Date.now() - this.ignitionAt : 0; }
  /** Milliseconds until ignition. */
  get leftMs() { return this.session.held ? this.session.countdown.heldMs : this.session.leftMs; }
}
