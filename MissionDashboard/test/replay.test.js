import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Flight } from '../public/js/replay/flight.js';
import { crc16, parseTelemetry, parseVideo } from '../public/js/replay/parsers.js';
import { groupByFlight } from '../public/js/replay/sources.js';
import { telemetryFile, textFile } from './helpers/flight-files.js';

const records = Array.from({ length: 50 }, (_, i) => ({ monoUs: 1_000_000 + i * 100_000, altitudeM: 200 + i, vertVelMs: 10, flightPhase: i < 10 ? 0 : 1 }));

test('CRC-16 matches the published check value', () => assert.equal(crc16(new TextEncoder().encode('123456789')), 0x29B1));

test('telemetry survives damage', () => {
  const file = new Uint8Array(telemetryFile(records));
  assert.equal(parseTelemetry(file.buffer).records.length, 50);
  file[106 * 3 + 64] ^= 0xFF; // one wrong value
  file[106 * 5] = 0; // one broken start
  const damaged = parseTelemetry(file.buffer);
  assert.equal(damaged.records.length, 49);
  assert.equal(damaged.crcErrors, 1);
  assert.equal(damaged.resyncs, 1);
  assert.equal(parseTelemetry(file.buffer.slice(0, 150)).records.length, 1, 'cut off at the end');
});

test('a video that was cut off keeps its complete pictures', () => {
  const jpeg = [0xFF, 0xD8, 1, 2, 0xFF, 0xD9], bytes = new Uint8Array(16 + 6 + 16 + 2), view = new DataView(bytes.buffer);
  view.setUint32(12, 6, true); bytes.set(jpeg, 16); view.setUint32(22 + 12, 6, true);
  const { frames, truncated, corrupt } = parseVideo(bytes.buffer);
  assert.deepEqual([frames.length, truncated, corrupt], [1, true, 0]);
});

test('liftoff comes from the event, then from the telemetry, then from the countdown', () => {
  const telemetry = telemetryFile(records);
  const event = new Flight('a', { 'telemetry.bin': telemetry, 'events.jsonl': textFile('{"type":"LIFTOFF","mono_us":1500000}\nbroken\n') });
  assert.equal(event.zeroMs, 500);
  assert.equal(event.badLines, 1);
  assert.equal(new Flight('b', { 'telemetry.bin': telemetry }).zeroMs, 1000);
  const ground = telemetryFile(records.map(r => ({ ...r, flightPhase: 0 })));
  assert.equal(new Flight('c', { 'telemetry.bin': ground, 'events.jsonl': textFile('{"type":"COMMAND","mono_us":1000000,"payload":{"cmd":"countdown_start","ignition_mono_ms":3000}}') }).zeroMs, 2000);
  assert.equal(new Flight('d', { 'telemetry.bin': ground }).zeroMs, null);
});

test('missing sensor readings are exported as null and height counts from the ground', () => {
  const [first, second] = new Flight('a', { 'telemetry.bin': telemetryFile(records) }).toJson().telemetry;
  assert.equal(first.tempImuC, null);
  assert.equal(second.altitudeRelM, 1);
});

test('files are grouped into flights', () => {
  const flights = groupByFlight(['flights/F1/video.mjpg', 'flights/F1/telemetry.bin', 'flights/F2/TELEMETRY.BIN', 'notes.txt'].map(path => ({ path })));
  assert.deepEqual([...flights.keys()], ['F1', 'F2']);
});
