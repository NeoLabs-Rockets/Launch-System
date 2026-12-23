import path from 'node:path';
import express from 'express';
import { LaunchHub } from './launch-hub.js';
import { LaunchLog } from './launch-log.js';
import { Sessions } from './sessions.js';
import { UpstreamCache } from './upstream-cache.js';
import { aircraftRoutes } from './routes/aircraft.js';
import { authRoutes, requireSession } from './routes/auth.js';
import { finderRoutes } from './routes/finder.js';
import { firmwareRoutes } from './routes/firmware.js';
import { launchRoutes } from './routes/launch.js';
import { recordingRoutes } from './routes/recordings.js';

// Fonts come from node_modules, so the page also looks right without internet.
const FONTS = {
  inter: '@fontsource-variable/inter',
  fraunces: '@fontsource-variable/fraunces',
  'plex-mono': '@fontsource/ibm-plex-mono'
};

export function createApp(config) {
  const hub = new LaunchHub();
  const sessions = new Sessions(hub);
  const cache = new UpstreamCache(config.dataDir);
  const log = new LaunchLog(config.dataDir);
  cache.load();
  log.load();

  const app = express();
  app.use(express.json({ limit: '256kb' }));
  for (const [name, pkg] of Object.entries(FONTS)) {
    app.use(`/vendor/${name}`, express.static(path.join(config.modulesDir, pkg), { maxAge: '1d' }));
  }
  app.use(express.static(config.publicDir));

  const api = express.Router();
  api.use('/auth', authRoutes({ hub, sessions }));
  api.use('/firmware', firmwareRoutes(config.controllerFirmware, '/api/firmware'));
  api.use('/rc-firmware', firmwareRoutes(config.rocketFirmware, '/api/rc-firmware', { target: 'rocket-computer' }));
  api.use(requireSession({ hub, sessions }));
  api.get('/health', (req, res) => res.json({ ok: true, instanceId: hub.instanceId, now: new Date().toISOString() }));
  api.use(launchRoutes({ hub, sessions, log }));
  api.use('/aircraft', aircraftRoutes(cache));
  api.use(finderRoutes(cache));
  api.use('/recordings', recordingRoutes(config.dataDir));
  // Unknown API paths answer in JSON instead of the page's HTML.
  api.use((req, res) => res.status(404).json({ error: 'unknown endpoint' }));
  app.use('/api', api);

  // /finder.html, /camera.html and so on are views of the one page. A missing file
  // must stay a 404, or the browser would load HTML as a script.
  app.get('*', (req, res) => {
    if (/\.(?!html$)[a-z0-9]+$/i.test(req.path)) return res.status(404).type('text').send('Not found');
    res.sendFile(path.join(config.publicDir, 'index.html'));
  });

  const timers = [
    setInterval(() => {
      if (hub.expireOwner()) hub.emitState();
      sessions.cleanUp();
    }, 2000),
    // Lets browsers notice a stream that is open but dead.
    setInterval(() => hub.emit({ type: 'heartbeat' }), 10000)
  ];
  timers.forEach(timer => timer.unref());

  function close() {
    timers.forEach(clearInterval);
    cache.save();
    hub.closeAll();
  }

  return { app, hub, log, close };
}
