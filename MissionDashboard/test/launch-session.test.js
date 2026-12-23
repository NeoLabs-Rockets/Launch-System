import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { LaunchSession } from '../public/js/launch/launch-session.js';
import { Emitter } from '../public/js/lib/emitter.js';
import { SimulatedController } from './helpers/simulated-controller.js';

class FakeLink extends Emitter {
  static supported() { return true; }
  state = 'idle';
  deviceName = 'NeoLabs Test';
  controller = new SimulatedController();
  failSends = false;
  constructor() {
    super();
    this.controller.onStatus = status => { if (this.connected) this.emit('status', status); };
  }
  get connected() { return this.state === 'connected'; }
  setPingSuspended() {}
  set(state, detail = {}) { this.state = state; this.emit('state', { state, ...detail }); }
  async restoreGranted() { return false; }
  async send(message) {
    if (!this.connected || this.failSends) throw new Error('not connected');
    this.controller.command(message);
  }
  disconnect() { this.set('idle', { reason: 'user' }); }
}

class FakeSync extends Emitter {
  relayed = [];
  commands = [];
  start() {}
  async claimOwner() { return { ok: true, conflict: false, state: { youAreOwner: true, ownerActive: true } }; }
  releaseOwner() {}
  async fetchState() { return null; }
  async relay(message) { this.relayed.push(message); return { status: 200 }; }
  async sendCommand(name, args) { this.commands.push([name, args]); }
}

let link, sync, session, events, log, mirrored, loop;

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
async function pass(ms) {
  for (let t = 0; t < ms; t += 50) { mock.timers.tick(50); await flush(); }
}
const types = () => events.filter(e => e.type !== 'countdown_tick').map(e => e.type);

beforeEach(async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
  link = new FakeLink();
  sync = new FakeSync();
  mirrored = [];
  const rocket = Object.fromEntries(['arm', 'disarm', 'countdownStart', 'countdownUpdate', 'abort', 'ignition'].map(name => [name, () => { mirrored.push(name); }]));
  session = new LaunchSession({ link, sync, rocket, authorize: async () => true });
  events = []; log = [];
  session.on('event', event => events.push(event));
  session.on('log', entry => log.push(entry));
  loop = setInterval(() => link.controller.loop(), 100);
  await session.start();
  link.set('connected');
  link.controller.report();
  await flush();
});
afterEach(() => { clearInterval(loop); mock.timers.reset(); });

test('a full launch fires exactly once and is logged in order', async () => {
  await session.arm();
  assert.equal(session.status.armed, true);
  await session.startCountdown(5);
  await pass(4900);
  assert.equal(link.controller.outputs, 0, 'must not fire early');
  await pass(400);
  assert.equal(link.controller.outputs, 1);
  await pass(5000);
  assert.equal(link.controller.outputs, 1);
  assert.deepEqual(types(), ['countdown_start', 'ignition']);
  assert.deepEqual(log.map(entry => entry.type), ['armed', 'countdown_start', 'ignition_sent', 'fired']);
  assert.ok(mirrored.includes('ignition'));
});

test('hold disarms at once, never fires, and needs arming before it continues', async () => {
  await session.arm();
  await session.startCountdown(20);
  await pass(5000);
  await session.hold();
  assert.equal(session.status.armed, false);
  assert.equal(session.held, true);
  assert.equal(link.controller.received.at(-1).reason, 'hold');
  await pass(60000);
  assert.equal(link.controller.outputs, 0);
  assert.equal(session.resumeSeconds, 15);

  await session.arm();
  assert.equal(session.held, true, 'arming keeps the held time');
  await session.startCountdown(session.resumeSeconds);
  assert.equal(session.held, false);
  await pass(15500);
  assert.equal(link.controller.outputs, 1);
  assert.deepEqual(types(), ['countdown_start', 'hold', 'countdown_start', 'ignition']);
});

test('a hold close to ignition continues with at least 10 seconds', async () => {
  await session.arm();
  await session.startCountdown(5);
  await pass(3000);
  await session.hold();
  assert.equal(session.resumeSeconds, 10);
});

test('hold stops the countdown even when the message cannot be sent', async () => {
  await session.arm();
  await session.startCountdown(10);
  await pass(1000);
  link.failSends = true;
  await assert.rejects(session.hold());
  await pass(4000);
  assert.equal(link.controller.state.a, 0, 'the controller stops without a heartbeat');
  assert.equal(link.controller.state.e, 'heartbeat_lost');
  assert.equal(link.controller.outputs, 0);
});

test('abort stops the countdown and disarms', async () => {
  await session.arm();
  await session.startCountdown(10);
  await pass(2000);
  await session.abort();
  await pass(20000);
  assert.equal(link.controller.outputs, 0);
  assert.equal(session.status.armed, false);
  assert.equal(session.held, false);
  assert.deepEqual(types(), ['countdown_start', 'abort']);
});

test('a dropped connection ends the countdown and reconnecting does not continue it', async () => {
  await session.arm();
  await session.startCountdown(10);
  await pass(2000);
  link.set('reconnecting', { attempt: 1 });
  assert.equal(session.countdown.active, false);
  link.controller.safeStop('owner_lost');
  await pass(1000);
  link.set('connected');
  await pass(20000);
  assert.equal(link.controller.outputs, 0);
  assert.deepEqual(types(), ['countdown_start', 'abort']);
});

test('an igniter that comes loose stops the countdown', async () => {
  await session.arm();
  await session.startCountdown(10);
  await pass(1000);
  link.controller.state.q = 0;
  await pass(300);
  assert.equal(session.countdown.active, false);
  assert.match(session.message.text, /igniter circuit opened/);
});

test('no ignition is announced when the controller refuses', async () => {
  await session.arm();
  await session.startCountdown(5);
  await pass(4950);
  link.controller.state.a = 0; // as if it had disarmed without telling anyone
  await pass(300);
  assert.deepEqual(types(), ['countdown_start', 'abort']);
});

test('another device passes its commands on and follows the countdown', async () => {
  link.set('idle', { reason: 'user' });
  await flush();
  events.length = 0;
  sync.emit('shared_state', { ownerActive: true, ownerName: 'iPad', connected: true, status: { armed: true, continuity: true, countdown: true }, countdown: { active: true, remainingMs: 8000 }, lastEvent: null });
  assert.equal(session.foreignOwner, true);
  assert.equal(session.counting, true);
  assert.equal(session.leftMs, 8000);
  await session.hold();
  assert.deepEqual(sync.commands, [['hold', {}]]);
  sync.emit('launch_event', { type: 'hold', leftMs: 6000, eventId: 'a' });
  sync.emit('launch_event', { type: 'hold', leftMs: 6000, eventId: 'a' });
  assert.equal(session.held, true);
  assert.deepEqual(types(), ['hold'], 'the same event counts once');
  await pass(10000);
  assert.equal(session.linked, false, 'without news the shared state expires');
});

test('ignoring the igniter check works from another device', async () => {
  link.controller.state.q = 0;
  link.controller.report();
  sync.emit('remote_command', { commandId: 'c1', command: 'continuity_override', args: { enabled: true } });
  await pass(1200);
  assert.equal(link.controller.state.b, 1);
  const answer = sync.relayed.find(message => message.type === 'command_result');
  assert.equal(answer.ok, true);
  assert.equal(answer.status.continuityOverride, true);
});
