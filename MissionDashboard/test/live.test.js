import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupLaunches } from '../public/js/launch/launch-log.js';
import { splitAtGaps } from '../public/js/lib/line-chart.js';
import { TelemetryBuffer } from '../public/js/live/telemetry-buffer.js';
import { launchTimeline } from '../public/js/live/timeline.js';

test('a pause or a missing value stays a gap', () => {
  const points = [0, 100, 200, 5000, 5100].map(x => ({ x, y: 1 }));
  assert.deepEqual(splitAtGaps(points, 1000).map(s => s.length), [3, 2]);
  assert.deepEqual(splitAtGaps([{ x: 0, y: 1 }, { x: 1, y: -999 }, { x: 2, y: 1 }], 1000).length, 2);
});

test('the live buffer drops old values and does not show stale ones', () => {
  const buffer = new TelemetryBuffer(['h']);
  buffer.add({ h: 1 }, 0);
  buffer.add({ h: null }, 1000);
  buffer.add({ h: '5' }, 2000);
  assert.deepEqual(buffer.points('h').map(p => p.y), [1, 5]);
  assert.equal(buffer.latest('h', 3000, 4000), 5);
  assert.equal(buffer.latest('h', 3000, 9000), null);
  assert.equal(buffer.valueAt('h', 1500), 1);
  buffer.add({ h: 9 }, 20 * 60000);
  assert.deepEqual(buffer.points('h').map(p => p.y), [9]);
});

test('the timeline ignores a flight phase from before the ignition', () => {
  const done = options => launchTimeline({ armed: false, clockPhase: 'idle', ...options }).filter(step => step.done).map(step => step.label);
  assert.deepEqual(done({ rocketPhase: 'LANDED' }), []);
  assert.deepEqual(done({ clockPhase: 'flight', rocketPhase: 'APOGEE' }), ['Armed', 'Countdown', 'Ignition', 'Liftoff', 'Apogee']);
  assert.deepEqual(done({ clockPhase: 'held' }), []);
});

test('log entries are split into launches', () => {
  const entries = [['armed', 0], ['ignition_sent', 1], ['fired', 2], ['armed', 3], ['abort', 4], ['armed', 40]].map(([type, minute]) => ({ type, at: minute * 60000 }));
  assert.deepEqual(groupLaunches(entries).map(launch => launch.length), [3, 2, 1]);
});
