/*
  One recorded flight and what can be derived from it. No page access.
  Times inside a flight are milliseconds since the start of the recording.
*/
import { indexAtOrBefore, maxOf, minOf } from '../lib/math.js';
import { FLIGHT_PHASES, MISSION_STATES, RECORDING_STATES, parseEvents, parseMetadata, parseTelemetry, parseVideo } from './parsers.js';

export const hasReading = value => Number.isFinite(value) && value > -900; // the sensors send -999 for "no reading"

const add = (a, b) => a.map((v, i) => v + b[i]);
const scale = (a, s) => a.map(v => v * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => scale(a, 1 / (Math.hypot(...a) || 1e-9));
const acceleration = record => [record.ax, record.ay, record.az];

/**
 * Which way is up for this rocket, measured while it still stands on the pad. How the
 * board is mounted is never assumed. u and v span the plane across it.
 */
function restingAxes(records) {
  if (!records.length) return null;
  const up = unit(records.slice(0, 10).map(acceleration).reduce(add));
  const u = unit(cross(Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], up));
  return { up, u, v: cross(up, u) };
}

export class Flight {
  constructor(name, files) {
    this.name = name;
    this.metadata = parseMetadata(files['metadata.json']);
    Object.assign(this, parseEvents(files['events.jsonl']));
    this.telemetry = parseTelemetry(files['telemetry.bin']);
    this.video = parseVideo(files['video.mjpg']);
    const { records } = this.telemetry, { frames } = this.video;

    // The Bluetooth link logs events long before and after a flight, so events set the
    // time range only when there is nothing else.
    const tracks = [frames, records].filter(track => track.length);
    this.startUs = tracks.length ? Math.min(...tracks.map(track => track[0].monoUs)) : this.events.length ? minOf(this.events, e => e.mono_us || Infinity) : 0;
    const endUs = tracks.length ? Math.max(...tracks.map(track => track.at(-1).monoUs)) : this.events.length ? maxOf(this.events, e => e.mono_us || 0) : 0;
    this.durationMs = Math.max(0, endUs - this.startUs) / 1000;

    this.zeroMs = this.#findZero();
    this.axes = restingAxes(records);
    this.groundM = records[0]?.altitudeM ?? 0;
    // Dials are sized for this flight. The lower bound keeps a test on the bench readable.
    this.maxAltitudeM = Math.max(10, maxOf(records, r => r.altitudeM - this.groundM));
    this.maxSpeedKmh = Math.max(10, maxOf(records, r => Math.abs(r.vertVelMs) * 3.6));
  }

  toMs(monoUs) { return (monoUs - this.startUs) / 1000; }

  /**
   * Moment of liftoff: the event, else the first sample that says so, else the planned
   * ignition of the last countdown. Null if none is known.
   */
  #findZero() {
    const liftoff = this.events.find(e => e.type === 'LIFTOFF' && Number.isFinite(e.mono_us));
    if (liftoff) return this.toMs(liftoff.mono_us);
    const flying = this.telemetry.records.find(r => r.flightPhase >= FLIGHT_PHASES.indexOf('LIFTOFF'));
    if (flying) return this.toMs(flying.monoUs);
    const synced = this.events.find(e => Number(e.unix_ms) > 0 && Number.isFinite(e.mono_us));
    let zeroUs = null;
    for (const { type, payload } of this.events) {
      if (type !== 'COMMAND' || !['countdown_start', 'countdown_update'].includes(payload?.cmd)) continue;
      const mono = Number(payload.ignition_mono_ms), unix = Number(payload.ignition_unix_ms);
      if (mono > 0) zeroUs = mono * 1000;
      else if (unix > 0 && synced) zeroUs = synced.mono_us + (unix - Number(synced.unix_ms)) * 1000;
    }
    return zeroUs == null ? null : this.toMs(zeroUs);
  }

  recordAt(ms) {
    const { records } = this.telemetry;
    return records[indexAtOrBefore(records, this.startUs + ms * 1000, 'monoUs')] ?? null;
  }

  frameIndexAt(ms) { return indexAtOrBefore(this.video.frames, this.startUs + ms * 1000, 'monoUs'); }

  /**
   * Lean against the resting position, in degrees, and its direction. Thrust disturbs it:
   * the board has no compass and no GPS, so this is an estimate.
   */
  tiltAt(record) {
    if (!record || !this.axes) return null;
    const a = acceleration(record), { up, u, v } = this.axes;
    const along = dot(a, up);
    const across = add(a, scale(up, -along));
    return {
      degrees: Math.acos(Math.max(-1, Math.min(1, along / (Math.hypot(...a) || 1e-9)))) * 180 / Math.PI,
      direction: Math.atan2(dot(across, v), dot(across, u))
    };
  }

  /** Everything as plain data with readable names, for other programs. Pictures are only listed. */
  toJson() {
    const reading = value => hasReading(value) ? value : null;
    return {
      flight: this.name,
      generatedBy: 'NeoLabs Flight Viewer',
      metadata: this.metadata,
      summary: {
        durationMs: this.durationMs,
        zeroReferenceUs: this.zeroMs == null ? null : this.startUs + this.zeroMs * 1000,
        videoFrameCount: this.video.frames.length, videoCorruptFrames: this.video.corrupt, videoTruncated: this.video.truncated,
        telemetryRecordCount: this.telemetry.records.length, telemetryCrcErrors: this.telemetry.crcErrors,
        telemetryMagicErrors: this.telemetry.resyncs, eventCount: this.events.length, eventsUnparseableLines: this.badLines
      },
      telemetry: this.telemetry.records.map(r => ({
        tMs: this.toMs(r.monoUs), monoUs: r.monoUs, ax: r.ax, ay: r.ay, az: r.az, gx: r.gx, gy: r.gy, gz: r.gz,
        accelMagMs2: r.accelMag, pressurePa: r.pressurePa, altitudeM: r.altitudeM, altitudeRelM: r.altitudeM - this.groundM,
        vertVelMs: r.vertVelMs, speedKmh: Math.abs(r.vertVelMs) * 3.6, tiltDeg: this.tiltAt(r)?.degrees ?? null,
        tempBmpC: reading(r.tempBmpC), tempImuC: reading(r.tempImuC), tempMcuC: reading(r.tempMcuC),
        missionState: MISSION_STATES[r.missionState] ?? null, recordingState: RECORDING_STATES[r.recordingState] ?? null,
        flightPhase: FLIGHT_PHASES[r.flightPhase] ?? null, frameCount: r.frameCount, actualFps: r.actualFpsX10 / 10,
        droppedFrames: r.droppedFrames, freeSdKb: r.freeSdKb, seq: r.seq, crcOk: r.crcOk
      })),
      events: this.events.map(e => ({ ...e, tMs: this.toMs(e.mono_us || 0) })),
      videoFrames: this.video.frames.map(f => ({ index: f.index, tMs: this.toMs(f.monoUs) }))
    };
  }
}
