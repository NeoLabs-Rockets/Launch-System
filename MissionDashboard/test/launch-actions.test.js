import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLaunchActions } from '../public/js/launch/launch-actions.js';

const GO = { verdict: 'go', problems: [], ignored: [] };
const WINDY = { verdict: 'nogo', problems: [{ name: 'Wind', value: '40 km/h, limit 20' }], ignored: [] };

function setup({ summary = GO, answers = [], ...changes } = {}) {
  const calls = [], log = [], questions = [];
  const session = {
    linked: true, reconnecting: false, foreignOwner: false, held: false,
    status: { armed: true, continuity: true },
    say() {}, emit() {},
    arm: async () => calls.push('arm'), startCountdown: async s => calls.push(`start ${s}`), hold: async () => calls.push('hold'),
    ...changes.session
  };
  const actions = createLaunchActions({
    session, rocket: { connected: true }, conditions: { recheck: async () => { calls.push('recheck'); return summary; } },
    checklistDone: () => true, authorize: async () => { calls.push('authorize'); return true; },
    confirm: async question => { questions.push(question); return answers.shift() ?? false; },
    wakeLock: { request() {}, release() {} }, speech: { prime() {} }, log: (type, text, data) => log.push({ type, text, data }),
    ...changes.parts
  });
  return { actions, calls, log, questions };
}

test('the GO check runs again when the countdown starts', async () => {
  const { actions, calls, log } = setup();
  await actions.startCountdown(10);
  assert.deepEqual(calls, ['recheck', 'start 10']);
  assert.equal(log[0].type, 'go_check');
});

test('a NO-GO at the start asks, and Cancel means no countdown', async () => {
  const { actions, calls, log, questions } = setup({ summary: WINDY, answers: [false] });
  await actions.startCountdown(10);
  assert.deepEqual(calls, ['recheck']);
  assert.deepEqual(questions[0].items, ['Wind: 40 km/h, limit 20']);
  assert.deepEqual(log.map(entry => entry.type), ['go_check', 'cancelled']);
});

test('continuing despite a warning is logged', async () => {
  const { actions, calls, log } = setup({ summary: WINDY, answers: [true] });
  await actions.startCountdown(10);
  assert.deepEqual(calls, ['recheck', 'start 10']);
  assert.deepEqual(log.map(entry => entry.type), ['go_check', 'warning_confirmed']);
});

test('nothing starts when the controller disarmed while the question was open', async () => {
  const session = { status: { armed: true, continuity: true } };
  const { actions, calls } = setup({ summary: WINDY, session, parts: { confirm: async () => { session.status.armed = false; return true; } } });
  await actions.startCountdown(10);
  assert.deepEqual(calls, ['recheck']);
});

test('arming needs the whole checklist', async () => {
  const { actions, calls } = setup({ parts: { checklistDone: () => false } });
  await actions.arm();
  assert.deepEqual(calls, []);
});

test('a second device gives the launch code before its check', async () => {
  const { actions, calls } = setup({ session: { foreignOwner: true } });
  await actions.arm();
  assert.deepEqual(calls, ['authorize', 'recheck', 'arm']);
});

test('hold works while another action is still waiting', async () => {
  const { actions, calls } = setup({ parts: { conditions: { recheck: () => new Promise(() => {}) } } });
  actions.startCountdown(10);
  await actions.hold();
  assert.deepEqual(calls, ['hold']);
});
