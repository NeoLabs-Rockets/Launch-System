// Link to the launch controller. Its status is explained in launch/controller-status.js.
import { DeviceLink } from './device-link.js';

const uuid = n => `8f3a000${n}-7b2f-4f8a-9d0e-0c5b6f0a1000`;

export class ControllerLink extends DeviceLink {
  constructor() {
    super({
      label: 'Launch controller',
      nameKey: 'neolabs.ble.deviceName',
      namePrefix: 'NeoLabs',
      service: uuid(1), command: uuid(2), otaControl: uuid(4), otaData: uuid(5), otaStatus: uuid(6),
      channels: [{ event: 'status', uuid: uuid(3), required: true }],
      staleMs: 8000,
      ping: 'status'
    });
  }

  // The rocket computer's name starts with NeoLabs too, so it must be ruled out.
  chooseGranted(devices) {
    const controllers = devices.filter(device => !/rocket/i.test(device.name || ''));
    return controllers.find(device => device.name && device.name === this.lastKnownName)
      || controllers.find(device => /^NeoLabs/i.test(device.name || '')) || null;
  }

  envelope(payload) { return { ...payload, seq: Date.now() }; }
}
