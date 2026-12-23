/*
  Reads the files a rocket computer writes to its memory card. Formats and names follow
  the firmware (NL-1-Pioneer: storage.cpp, main.cpp, crc16.cpp, types.h). Pure functions.
*/
export const MISSION_STATES = ['BOOT', 'SELF_TEST', 'IDLE', 'CONNECTED', 'ARMED', 'RECORDING', 'COUNTDOWN',
  'IGNITION_EXPECTED', 'ASCENT', 'COAST', 'APOGEE', 'DESCENT', 'LANDED', 'ABORTED', 'ERROR'];
export const RECORDING_STATES = ['IDLE', 'PREPARING', 'ACTIVE', 'POST_LANDING', 'STOPPING', 'STOPPED', 'FAILED'];
export const FLIGHT_PHASES = ['PRELAUNCH', 'LIFTOFF', 'POWERED_ASCENT', 'COAST', 'APOGEE', 'DESCENT', 'IMPACT', 'LANDED'];

const TELEMETRY_MAGIC = 0x4E4C3154; // "NL1T"
const RECORD_SIZE = 106;
const VIDEO_HEADER_SIZE = 16; // time (8 bytes), frame number (4), length (4)
const MAX_FRAME_BYTES = 5_000_000;

const decode = buffer => new TextDecoder().decode(buffer);

/** CRC-16/CCITT: polynomial 0x1021, start value 0xFFFF. */
export function crc16(bytes) {
  let crc = 0xFFFF;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1) & 0xFFFF;
  }
  return crc;
}

export function parseMetadata(buffer) {
  if (!buffer) return null;
  try { return JSON.parse(decode(buffer)); } catch { return { unreadable: true }; }
}

export function parseEvents(buffer) {
  const events = [];
  let badLines = 0;
  for (const line of buffer ? decode(buffer).split('\n') : []) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { badLines++; }
  }
  events.sort((a, b) => (a.mono_us || 0) - (b.mono_us || 0));
  return { events, badLines };
}

function readRecord(view, bytes, at) {
  const f32 = offset => view.getFloat32(at + offset, true);
  const u8 = offset => view.getUint8(at + offset);
  const u16 = offset => view.getUint16(at + offset, true);
  const u32 = offset => view.getUint32(at + offset, true);
  return {
    monoUs: Number(view.getBigUint64(at + 8, true)),
    ax: f32(32), ay: f32(36), az: f32(40), gx: f32(44), gy: f32(48), gz: f32(52),
    accelMag: f32(56), pressurePa: f32(60), altitudeM: f32(64), vertVelMs: f32(68),
    tempBmpC: f32(72), tempImuC: f32(76), tempMcuC: f32(80),
    missionState: u8(84), recordingState: u8(85), flightPhase: u8(86), flags: u8(87),
    frameCount: u32(88), actualFpsX10: u16(92), droppedFrames: u16(94), freeSdKb: u32(96), seq: u32(100),
    crcOk: crc16(bytes.subarray(at, at + 104)) === u16(104)
  };
}

export function parseTelemetry(buffer = new ArrayBuffer(0)) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer), end = buffer.byteLength;
  const records = [];
  let crcErrors = 0, resyncs = 0, at = 0;
  while (at + 8 <= end) {
    if (view.getUint32(at, true) !== TELEMETRY_MAGIC) {
      resyncs++;
      do at++; while (at + 4 <= end && view.getUint32(at, true) !== TELEMETRY_MAGIC);
      continue;
    }
    // Newer firmware may append fields, so the record's own size decides where the next begins.
    const declared = view.getUint16(at + 6, true);
    const size = declared >= RECORD_SIZE && declared <= 512 ? declared : RECORD_SIZE;
    if (at + size > end) break; // cut off while writing
    const record = readRecord(view, bytes, at);
    if (!record.crcOk) crcErrors++;
    records.push(record);
    at += size;
  }
  return { records, crcErrors, resyncs };
}

export function parseVideo(buffer = new ArrayBuffer(0)) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer), end = buffer.byteLength;
  const frames = [];
  let corrupt = 0, truncated = false, at = 0;
  while (at + VIDEO_HEADER_SIZE <= end) {
    const length = view.getUint32(at + 12, true), start = at + VIDEO_HEADER_SIZE;
    if (!length || length > MAX_FRAME_BYTES || start + length > end) { truncated = start < end; break; }
    const jpeg = bytes.subarray(start, start + length);
    if (length < 4 || jpeg[0] !== 0xFF || jpeg[1] !== 0xD8 || jpeg.at(-2) !== 0xFF || jpeg.at(-1) !== 0xD9) corrupt++;
    frames.push({ monoUs: Number(view.getBigUint64(at, true)), index: view.getUint32(at + 8, true), blob: new Blob([jpeg], { type: 'image/jpeg' }) });
    at = start + length;
  }
  return { frames, truncated, corrupt };
}
