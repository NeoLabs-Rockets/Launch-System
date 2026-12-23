// The newest firmware of one device, read from its rolling GitHub release.
import crypto from 'node:crypto';

const RELEASE_TTL_MS = 60 * 1000;
const BINARY_TTL_MS = 5 * 60 * 1000;

export function validateManifest(value, { environment, maxBytes }) {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const matches = (text, pattern) => typeof text === 'string' && pattern.test(text);
  check(value?.schemaVersion === 1, 'unsupported_manifest_schema');
  check(matches(value.version, /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,62}$/), 'invalid_firmware_version');
  check(matches(value.commit, /^[0-9a-f]{40}$/), 'invalid_firmware_commit');
  check(value.environment === environment, 'wrong_firmware_environment');
  check(Number.isSafeInteger(value.size) && value.size > 0 && value.size <= maxBytes, 'invalid_firmware_size');
  check(matches(value.sha256, /^[0-9a-f]{64}$/), 'invalid_firmware_sha256');
  check(value.asset === 'firmware.bin', 'invalid_firmware_asset');
  check(typeof value.publishedAt === 'string' && Number.isFinite(Date.parse(value.publishedAt)), 'invalid_firmware_timestamp');
  const { schemaVersion, version, commit, size, sha256, asset, publishedAt, target = null } = value;
  return { schemaVersion, version, commit, environment, size, sha256, asset, publishedAt, target };
}

async function githubFetch(url) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'NeoLabs-Mission-Dashboard',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`github_${response.status}`);
  return response;
}

export class FirmwareRelease {
  constructor(options) {
    this.options = options;
    this.release = null;
    this.binary = null;
  }

  async latest() {
    if (this.release?.expiresAt > Date.now()) return this.release;
    const { repository, tag } = this.options;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('invalid_firmware_repository_configuration');
    if (!/^[\w.-]+$/.test(tag)) throw new Error('invalid_firmware_tag_configuration');
    const release = await (await githubFetch(`https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`)).json();
    const asset = name => release.assets?.find(item => item.name === name);
    const manifestAsset = asset('manifest.json');
    const binaryAsset = asset('firmware.bin');
    if (!manifestAsset?.browser_download_url || !binaryAsset?.browser_download_url) throw new Error('firmware_release_assets_missing');
    const manifest = validateManifest(await (await githubFetch(manifestAsset.browser_download_url)).json(), this.options);
    if (Number(binaryAsset.size) !== manifest.size) throw new Error('firmware_release_size_mismatch');
    if (this.binary?.sha256 !== manifest.sha256) this.binary = null;
    this.release = { manifest, binaryUrl: binaryAsset.browser_download_url, expiresAt: Date.now() + RELEASE_TTL_MS };
    return this.release;
  }

  async download(expectedSha) {
    const { manifest, binaryUrl } = await this.latest();
    if (expectedSha !== manifest.sha256) throw new Error('firmware_release_changed');
    if (this.binary?.expiresAt > Date.now()) return { manifest, buffer: this.binary.buffer };
    const buffer = Buffer.from(await (await githubFetch(binaryUrl)).arrayBuffer());
    if (buffer.length !== manifest.size) throw new Error('firmware_binary_size_mismatch');
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    if (sha256 !== manifest.sha256) throw new Error('firmware_binary_sha_mismatch');
    this.binary = { sha256, buffer, expiresAt: Date.now() + BINARY_TTL_MS };
    return { manifest, buffer };
  }
}
