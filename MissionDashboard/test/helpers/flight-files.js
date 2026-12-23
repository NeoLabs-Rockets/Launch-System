// Builds the files that the rocket computer writes to its memory card.
import { crc16 } from '../../public/js/replay/parsers.js';

export function telemetryFile(records) {
  const size = 106, buffer = new ArrayBuffer(size * records.length), view = new DataView(buffer), bytes = new Uint8Array(buffer);
  records.forEach((r, i) => {
    const at = i * size;
    view.setUint32(at, 0x4E4C3154, true);
    view.setUint16(at + 6, size, true);
    view.setBigUint64(at + 8, BigInt(r.monoUs), true);
    for (const [offset, value] of [[40, 9.81], [56, r.accelMag ?? 9.81], [60, 101325], [64, r.altitudeM ?? 0], [68, r.vertVelMs ?? 0], [72, 20], [76, -999], [80, 30]]) view.setFloat32(at + offset, value, true);
    view.setUint8(at + 86, r.flightPhase ?? 0);
    view.setUint32(at + 100, i, true);
    view.setUint16(at + 104, crc16(bytes.subarray(at, at + 104)), true);
  });
  return buffer;
}

export const textFile = text => new TextEncoder().encode(text).buffer;
