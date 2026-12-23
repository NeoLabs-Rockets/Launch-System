// Link to the rocket computer. Independent of the launch controller: losing one
// never affects the other.
import { DeviceLink } from './device-link.js';

const uuid = n => `9c4e000${n}-6a2b-4c8d-9e1f-1d6c7a0b2000`;

export class RocketLink extends DeviceLink {
  constructor() {
    super({
      label: 'Rocket computer',
      nameKey: 'neolabs.rocket.ble.deviceName',
      namePrefix: 'NeoLabs Rocket',
      service: uuid(1), command: uuid(2), otaControl: uuid(7), otaData: uuid(8), otaStatus: uuid(9),
      channels: [
        { event: 'status', uuid: uuid(3), required: true },
        { event: 'telemetry', uuid: uuid(4) },
        { event: 'event', uuid: uuid(5) }
      ],
      staleMs: 12000,
      ping: 'ping'
    });
    this.messageCount = 0;
  }

  chooseGranted(devices) { return devices.find(device => /rocket/i.test(device.name || '')) || null; }

  envelope(payload) {
    const seq = ++this.messageCount;
    return { ...payload, seq, msg_id: seq };
  }

  onWritten() { this.lastActivityAt = Date.now(); }

  async onConnected() {
    await this.send({ cmd: 'sync_time', unix_ms: Date.now(), rtt_ms: 0 }).catch(() => {});
    await this.send({ cmd: 'status' }).catch(() => {});
    await this.send({ cmd: 'capabilities' }).catch(() => {});
  }

  firmwareVersion(status) { return status?.ver || (typeof status?.v === 'string' ? status.v : ''); }
}
