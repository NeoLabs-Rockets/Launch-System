import crypto from 'node:crypto';
import { Router } from 'express';

const VERIFY_TIMEOUT_MS = 6000;

export function authRoutes({ hub, sessions }) {
  const router = Router();
  const pending = new Map(); // requestId -> resolve, waiting for the controller's answer

  router.get('/status', (req, res) => {
    res.json({ authenticated: sessions.valid(req), codeRequired: hub.ownerAlive() });
  });

  router.post('/login', async (req, res) => {
    if (!hub.ownerAlive()) return res.json({ ok: true, codeRequired: false });
    const code = String(req.body?.code || '');
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'invalid_launch_code_format' });
    const attempt = sessions.beginAttempt(req.ip || req.socket.remoteAddress || 'unknown');
    if (!attempt.finish) return res.status(429).json({ error: 'too_many_attempts', retryAfterMs: attempt.retryAfterMs });

    const { ownerId } = hub;
    const requestId = crypto.randomUUID();
    const valid = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), VERIFY_TIMEOUT_MS);
      pending.set(requestId, result => { clearTimeout(timer); resolve(result); });
      hub.emit({ type: 'auth_request', requestId, code, ownerId }, ownerId);
    });
    pending.delete(requestId);
    const attemptsLeft = attempt.finish(valid);
    if (!valid) return res.status(401).json({ error: 'invalid_launch_code', attemptsLeft });
    sessions.grant(res, ownerId);
    res.json({ ok: true });
  });

  router.post('/result', (req, res) => {
    if (!hub.isOwner(req.body?.clientId)) return res.status(403).json({ error: 'not_ble_owner' });
    const complete = pending.get(String(req.body?.requestId || ''));
    if (!complete) return res.status(404).json({ error: 'auth_request_expired' });
    complete(req.body?.valid === true);
    res.json({ ok: true });
  });

  router.post('/owner', (req, res) => {
    const clientId = String(req.body?.clientId || '');
    if (!clientId) return res.status(400).json({ error: 'client_id_required' });
    if (!hub.claim(clientId, req.body)) return res.status(409).json({ error: 'ble_owner_exists', state: hub.stateFor() });
    sessions.grant(res, clientId);
    res.json({ ok: true, state: hub.stateFor(clientId) });
  });

  // Sent when the owner's page closes, so another device can take over at once.
  router.post('/owner/release', (req, res) => {
    res.json(hub.release(String(req.body?.clientId || '')) ? { ok: true } : { ok: true, ignored: true });
  });

  return router;
}

// Reading the live state and the routes that check ownership themselves stay open,
// because a camera device has no launch code.
const OPEN_PATHS = new Set(['/health', '/launch-state', '/launch-stream', '/launch-event']);

export function requireSession({ hub, sessions }) {
  return (req, res, next) => {
    if (!hub.ownerAlive() || OPEN_PATHS.has(req.path) || sessions.valid(req)) return next();
    res.status(401).json({ error: 'launch_code_required' });
  };
}
