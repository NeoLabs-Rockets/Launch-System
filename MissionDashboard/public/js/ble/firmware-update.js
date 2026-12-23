// "Check and update" card in the settings. Both devices use it with their own texts.
import { el, on, setText, toggleClasses } from '../lib/dom.js';
import { formatBytes } from '../lib/format.js';

async function fetchFirmware(endpoint, onManifest) {
  const response = await fetch(`${endpoint}/latest`, { cache: 'no-store' });
  const manifest = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(manifest.error || `release lookup failed (${response.status})`);
  if (!onManifest(manifest)) return { manifest, bytes: null };

  const download = await fetch(`${manifest.downloadUrl}?sha256=${manifest.sha256}`, { cache: 'no-store' });
  if (!download.ok) throw new Error((await download.json().catch(() => ({}))).error || `download failed (${download.status})`);
  const bytes = new Uint8Array(await download.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const sha256 = [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== manifest.size || sha256 !== manifest.sha256) throw new Error('the downloaded firmware is damaged');
  return { manifest, bytes };
}

/*
  options: prefix (of the element ids), link, endpoint, installedVersion(), isSafe(),
           texts { offline, unsafe, idle }
*/
export function createFirmwareUpdate({ prefix, link, endpoint, installedVersion, isSafe, texts }) {
  let busy = false, available = '', message = '', failed = false, percent = 0;

  function render() {
    const current = installedVersion();
    setText(`${prefix}-current`, link.connected ? current || 'Reading…' : 'Not connected');
    setText(`${prefix}-available`, available || 'Not checked');
    setText(`${prefix}-update-status`, message || (!link.connected ? texts.offline
      : !link.otaSupported ? 'This device needs one update over USB first. After that, updates work over Bluetooth.'
      : !isSafe() ? texts.unsafe : texts.idle));
    const button = el(`${prefix}-update`);
    button.disabled = busy || !link.connected || !link.otaSupported || !isSafe();
    button.textContent = busy ? 'Updating…' : 'Check and update';
    el(`${prefix}-progress`).hidden = !busy && percent === 0;
    el(`${prefix}-progress-fill`).style.width = `${percent}%`;
    toggleClasses(el(`${prefix}-update-card`), { updating: busy, error: failed });
  }

  function show(text) { message = text; render(); }

  async function run() {
    if (busy || !link.connected || !link.otaSupported || !isSafe()) return;
    busy = true; failed = false; percent = 0;
    show('Looking for new firmware…');
    try {
      const { manifest, bytes } = await fetchFirmware(endpoint, found => {
        available = found.version;
        const isNew = installedVersion() !== found.version;
        if (isNew) show(`Downloading ${formatBytes(found.size)}…`);
        return isNew;
      });
      if (!bytes) { percent = 100; message = 'The firmware is already up to date.'; return; }
      // Things may have changed during the download, for example someone armed it.
      if (!isSafe()) throw new Error(texts.unsafe);
      show('Starting the installation…');
      await link.installFirmware(manifest, bytes);
      await link.waitForFirmwareVersion(manifest.version);
      percent = 100;
      message = `Updated to ${manifest.version}.`;
    } catch (error) {
      failed = true;
      message = `Update failed: ${error?.message || error}`;
    } finally {
      busy = false;
      render();
    }
  }

  link.on('ota-status', ({ state, received, total }) => {
    if (!busy) return;
    if (total > 0) percent = Math.min(100, Math.round(received / total * 100));
    if (state === 'ready') message = 'Transferring firmware…';
    else if (state === 'receiving') message = `Installing… ${percent}%`;
    else if (state === 'complete') message = 'Firmware checked, restarting…';
    render();
  });
  on(`${prefix}-update`, 'click', run);
  return { render, get busy() { return busy; } };
}
