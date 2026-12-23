/*
  Safety copy of camera recordings. The browser uploads its video in chunks while it
  records. A variant is deleted only after the browser confirmed the full download.
*/
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';

const VARIANTS = ['main', 'green'];

export function recordingRoutes(dataDir) {
  const router = Router();
  const root = path.join(dataDir, 'recording-cache');
  const recordingDir = id => path.join(root, id);
  const manifestFile = id => path.join(root, id, 'manifest.json');
  const chunkFile = (id, variant, index) => path.join(root, id, variant, `${String(index).padStart(6, '0')}.part`);
  const readManifest = id => JSON.parse(fs.readFileSync(manifestFile(id), 'utf8'));

  router.param('id', (req, res, next, id) => (
    /^[a-zA-Z0-9_-]{12,100}$/.test(id) ? next() : res.status(400).json({ error: 'invalid_recording' })));
  router.param('variant', (req, res, next, variant) => (
    VARIANTS.includes(variant) ? next() : res.status(400).json({ error: 'invalid_recording' })));

  router.put('/:id/:variant/chunks/:index', express.raw({ type: 'application/octet-stream', limit: '20mb' }), (req, res) => {
    const index = Number(req.params.index);
    if (!Number.isSafeInteger(index) || index < 0 || index > 100000) return res.status(400).json({ error: 'invalid_recording_chunk' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'empty_chunk' });
    try {
      const target = chunkFile(req.params.id, req.params.variant, index);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temp = `${target}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(temp, req.body);
      fs.renameSync(temp, target);
      res.json({ ok: true, index, bytes: req.body.length });
    } catch (error) {
      console.error('[recordings] chunk write failed:', error);
      res.status(500).json({ error: 'chunk_write_failed' });
    }
  });

  router.post('/:id/complete', (req, res) => {
    const { id } = req.params;
    const counts = req.body?.chunks || {};
    if (!VARIANTS.every(variant => Number.isSafeInteger(counts[variant]) && counts[variant] >= 1 && counts[variant] <= 100001)) {
      return res.status(400).json({ error: 'invalid_recording_manifest' });
    }
    try {
      const variants = {};
      for (const variant of VARIANTS) {
        let bytes = 0;
        for (let i = 0; i < counts[variant]; i++) {
          const file = chunkFile(id, variant, i);
          if (!fs.existsSync(file)) return res.status(409).json({ error: 'chunks_missing', variant });
          bytes += fs.statSync(file).size;
        }
        variants[variant] = { chunks: counts[variant], bytes, acknowledged: false };
      }
      const recording = {
        id,
        completedAt: new Date().toISOString(),
        mimeType: String(req.body?.mimeType || 'video/webm').slice(0, 100),
        variants
      };
      fs.writeFileSync(manifestFile(id), JSON.stringify(recording));
      res.json({ ok: true, recording });
    } catch (error) {
      console.error('[recordings] finalize failed:', error);
      res.status(500).json({ error: 'recording_finalize_failed' });
    }
  });

  router.get('/:id/:variant', async (req, res) => {
    const { id, variant } = req.params;
    try {
      const manifest = readManifest(id);
      const info = manifest.variants?.[variant];
      if (!info) return res.status(404).json({ error: 'recording_not_complete' });
      res.set({
        'Content-Type': manifest.mimeType || 'video/webm',
        'Content-Length': info.bytes,
        'Cache-Control': 'no-store'
      });
      for (let i = 0; i < info.chunks; i++) {
        for await (const chunk of fs.createReadStream(chunkFile(id, variant, i))) {
          if (!res.write(chunk)) await new Promise(resolve => res.once('drain', resolve));
        }
      }
      res.end();
    } catch (error) {
      if (res.headersSent) res.destroy(error);
      else res.status(error.code === 'ENOENT' ? 404 : 500).json({ error: 'recording_read_failed' });
    }
  });

  router.delete('/:id/:variant', (req, res) => {
    const { id, variant } = req.params;
    try {
      const manifest = readManifest(id);
      if (!manifest.variants?.[variant]) return res.status(409).json({ error: 'recording_not_complete' });
      fs.rmSync(path.join(recordingDir(id), variant), { recursive: true, force: true });
      manifest.variants[variant].acknowledged = true;
      const recordingDeleted = Object.values(manifest.variants).every(item => item.acknowledged);
      if (recordingDeleted) fs.rmSync(recordingDir(id), { recursive: true, force: true });
      else fs.writeFileSync(manifestFile(id), JSON.stringify(manifest));
      res.json({ ok: true, cacheDeleted: variant, recordingDeleted });
    } catch (error) {
      res.status(error.code === 'ENOENT' ? 404 : 500).json({ error: 'recording_cleanup_failed' });
    }
  });

  return router;
}
