import crypto from 'node:crypto';
import { Router } from 'express';
import { REMOTE_COMMANDS } from '../launch-hub.js';

export function launchRoutes({ hub, sessions, log }) {
  const router = Router();

  router.get('/launch-stream', (req, res) => {
    const clientId = String(req.query.clientId || '');
    if (!clientId) return res.status(400).json({ error: 'client_id_required' });
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();
    hub.addClient(res, clientId);
    req.on('close', () => hub.removeClient(res));
  });

  router.get('/launch-state', (req, res) => res.json(hub.stateFor(String(req.query.clientId || ''))));

  router.post('/launch-event', (req, res) => {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') return res.status(400).json({ error: 'bad payload' });
    let result;
    if (payload.type === 'owner_heartbeat' || payload.type === 'ble_state') result = hub.heartbeat(payload);
    else if (hub.ownerAlive() && !hub.isOwner(payload.clientId) && !sessions.valid(req)) {
      result = { status: 401, body: { error: 'launch_code_required' } };
    } else if (payload.type === 'command_result') result = hub.commandResult(payload);
    else result = hub.launchEvent(payload);
    res.status(result.status).json(result.body);
  });

  router.post('/launch-command', (req, res) => {
    const { clientId, args = {} } = req.body || {};
    const command = String(req.body?.command || '');
    if (!hub.ownerAlive()) return res.status(503).json({ error: 'no_ble_owner' });
    // From the owner itself this means its link is down. Relaying the command
    // would only bring it straight back to the same browser.
    if (clientId && clientId === hub.ownerId) return res.status(409).json({ error: 'ble_owner_is_this_device' });
    // Say so at once when the owner's page is closed, instead of a long timeout.
    if (!hub.ownerOnline()) return res.status(503).json({ error: 'owner_unreachable' });
    if (!REMOTE_COMMANDS.has(command)) return res.status(400).json({ error: 'invalid_command' });
    const commandId = String(req.body.commandId || crypto.randomUUID()).slice(0, 100);
    hub.emit({ type: 'remote_command', commandId, command, args, ownerId: hub.ownerId }, hub.ownerId);
    res.status(202).json({ ok: true, commandId });
  });

  router.get('/launch-log', (req, res) => res.set('Cache-Control', 'no-store').json({ entries: log.list() }));

  router.post('/launch-log', (req, res) => {
    const entries = req.body?.entries;
    if (!Array.isArray(entries) || entries.length > 200) return res.status(400).json({ error: 'invalid_log_entries' });
    try {
      const added = log.add(entries);
      if (added.length) hub.emit({ type: 'launch_log' });
      res.json({ ok: true, added: added.length });
    } catch (error) {
      console.error('[launch-log] write failed:', error);
      res.status(500).json({ error: 'log_write_failed' });
    }
  });

  return router;
}
