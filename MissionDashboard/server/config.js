import './env.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

export const config = {
  port: Math.min(65535, Math.max(1, Number(env.PORT) || 3456)),
  publicDir: path.join(root, 'public'),
  modulesDir: path.join(root, 'node_modules'),
  dataDir: env.DATA_DIR || path.join(root, 'data'),
  controllerFirmware: {
    repository: env.FIRMWARE_GITHUB_REPOSITORY || 'NeoLabs-Rockets/Launch-System',
    tag: env.FIRMWARE_RELEASE_TAG || 'firmware-latest',
    environment: 'esp32dev',
    maxBytes: 0x140000 // launch controller OTA slot
  },
  // Rocket computer (XIAO ESP32-S3 Sense), released from the NL-1-Pioneer repo.
  rocketFirmware: {
    repository: env.RC_FIRMWARE_GITHUB_REPOSITORY || env.FIRMWARE_GITHUB_REPOSITORY_RC || 'NeoLabs-Rockets/NL-1-Pioneer',
    tag: env.RC_FIRMWARE_RELEASE_TAG || 'rc-firmware-latest',
    environment: 'xiao_esp32s3_sense',
    maxBytes: 0x330000 // XIAO Sense default_8MB app slot
  }
};
