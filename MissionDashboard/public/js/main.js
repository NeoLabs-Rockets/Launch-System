// Builds the app: creates the parts and connects them. Everything else lives in the parts.
import { ControllerLink } from './ble/controller-link.js';
import { createFirmwareUpdate } from './ble/firmware-update.js';
import { RocketLink } from './ble/rocket-link.js';
import { createCameraView } from './camera/camera-view.js';
import { Conditions } from './conditions/conditions.js';
import { createDashboardView } from './conditions/dashboard-view.js';
import { createFinderView } from './finder/finder-view.js';
import { reserveClientId } from './launch/client-id.js';
import { createConsoleView } from './launch/console-view.js';
import { authorizeDevice } from './launch/join-dialog.js';
import { createLaunchActions } from './launch/launch-actions.js';
import { LaunchLog } from './launch/launch-log.js';
import { LaunchSession } from './launch/launch-session.js';
import { MissionClock } from './launch/mission-clock.js';
import { ServerSync } from './launch/server-sync.js';
import { createSpeech } from './launch/speech.js';
import { createWakeLock } from './launch/wake-lock.js';
import { askConfirm } from './lib/confirm.js';
import { el, setText } from './lib/dom.js';
import { createLiveView } from './live/live-view.js';
import { createLogView } from './live/log-view.js';
import { createNavigation } from './nav.js';
import { createReplayView } from './replay/replay-view.js';
import { PlanStore } from './rocket/plan-store.js';
import { createProfileStore } from './rocket/profiles.js';
import { RocketComputer } from './rocket/rocket-computer.js';
import { createRocketView } from './rocket/rocket-view.js';
import { createSettingsPanel } from './rocket/settings-panel.js';

const LOADER_LIMIT_MS = 12000;

const deviceName = () => /iPad/.test(navigator.userAgent) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone'
  : /Android/.test(navigator.userAgent) ? 'Android' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Windows/.test(navigator.userAgent) ? 'Windows' : 'Browser';

/* ── State ── */

const profiles = createProfileStore();
const plans = new PlanStore();
const conditions = new Conditions({ profiles, plans });
const rocket = new RocketComputer(new RocketLink());
const controller = new ControllerLink();
const clientId = await reserveClientId();
const sync = new ServerSync(clientId);
const log = new LaunchLog(`${deviceName()} ${clientId.slice(-3)}`);
const logEvent = (type, text, data) => log.add(type, text, data);

let wakeLock = null;
const session = new LaunchSession({
  link: controller, sync, rocket, authorize: authorizeDevice,
  hostInfo: () => ({ visibility: document.visibilityState, wakeLockSupported: wakeLock.supported, wakeLockActive: wakeLock.active })
});
const clock = new MissionClock(session);
wakeLock = createWakeLock({
  needed: () => session.owns && (!!session.status.armed || session.counting),
  onChange: () => session.emit('change')
});
const speech = createSpeech();

session.on('log', ({ type, text, data }) => logEvent(type, text, data));
session.on('event', speech.announce);
session.on('event', () => wakeLock.sync());
let wasArmed = false;
session.on('change', () => {
  if (wasArmed === !!session.status.armed) return;
  wasArmed = !wasArmed;
  wakeLock.sync();
});
sync.on('serverlink', link => conditions.setServer(link));

/* ── Views ── */

function toggleCheck(id) {
  const check = conditions.toggleIgnored(id);
  if (!check) return;
  const ignored = conditions.ignored.has(id);
  logEvent(ignored ? 'check_ignored' : 'check_restored', `${check.name}: ${ignored ? 'ignored' : 'used again'} (${check.value})`);
}

let consoleView = null;
const actions = createLaunchActions({
  session, conditions, rocket, authorize: authorizeDevice, confirm: askConfirm, wakeLock, speech, log: logEvent,
  checklistDone: () => consoleView.checklistDone()
});
createDashboardView({ conditions, onToggleCheck: toggleCheck });
consoleView = createConsoleView({ session, clock, actions, conditions, rocket, wakeLock });
createRocketView(rocket);
createSettingsPanel({ profiles, plans });
createLogView(log);

const updates = [
  createFirmwareUpdate({
    prefix: 'firmware', link: controller, endpoint: '/api/firmware',
    installedVersion: () => session.ownStatus?.firmwareVersion || '',
    isSafe: () => !session.status.armed && !session.counting && !session.status.firing,
    texts: { offline: 'Connect the launch controller on this device first.', unsafe: 'Disarm the controller first.', idle: 'Ready to check for an update.' }
  }),
  createFirmwareUpdate({
    prefix: 'rc-firmware', link: rocket.link, endpoint: '/api/rc-firmware',
    installedVersion: () => rocket.link.firmwareVersion(rocket.status),
    isSafe: () => !rocket.inFlight && !rocket.recording && !session.status.armed && !session.counting,
    texts: { offline: 'Connect the rocket computer first.', unsafe: 'Stop the recording and disarm first.', idle: 'Ready to check for an update.' }
  })
];
const renderUpdates = () => updates.forEach(update => update.render());
session.on('change', renderUpdates);
rocket.on('change', renderUpdates);
renderUpdates();

createNavigation({
  live: createLiveView({ session, clock, rocket, conditions, plans, profiles }),
  finder: createFinderView({ knownLocation: () => conditions.location }),
  camera: createCameraView({ session, clock, conditions }),
  replay: createReplayView({ currentPlan: () => plans.get(profiles.selected.id) })
});

/* ── Start ── */

const showTime = () => setText('hdr-clock', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
showTime();
setInterval(showTime, 1000);
addEventListener('pagehide', () => session.leave());

const hideLoader = () => el('loader').classList.add('hide');
setTimeout(hideLoader, LOADER_LIMIT_MS);
log.start(sync);
log.load();
session.start();
if (rocket.link.constructor.supported()) rocket.link.restoreGranted().catch(() => {});
conditions.start().finally(hideLoader);
