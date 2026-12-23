import { Router } from 'express';
import { FirmwareRelease } from '../firmware-release.js';

/** Routes for one device. basePath is what the browser needs to build the download link. */
export function firmwareRoutes(options, basePath, extra = {}) {
  const router = Router();
  const releases = new FirmwareRelease(options);

  router.get('/latest', async (req, res) => {
    try {
      const { manifest } = await releases.latest();
      res.set('Cache-Control', 'no-store');
      res.json({ ...manifest, downloadUrl: `${basePath}/latest.bin`, ...extra });
    } catch (error) {
      console.warn(`[firmware] ${options.environment} lookup failed:`, error.message);
      res.status(/^github_(404|403)$/.test(error.message) ? 503 : 502).json({ error: error.message });
    }
  });

  router.get('/latest.bin', async (req, res) => {
    const expectedSha = String(req.query.sha256 || '');
    if (!/^[0-9a-f]{64}$/.test(expectedSha)) return res.status(400).json({ error: 'valid_sha256_required' });
    try {
      const { manifest, buffer } = await releases.download(expectedSha);
      res.set({
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(buffer.length),
        'Cache-Control': 'private, no-store',
        'X-Firmware-Version': manifest.version,
        'X-Firmware-SHA256': manifest.sha256
      });
      res.send(buffer);
    } catch (error) {
      console.warn(`[firmware] ${options.environment} download failed:`, error.message);
      res.status(error.message === 'firmware_release_changed' ? 409 : 502).json({ error: error.message });
    }
  });

  return router;
}
