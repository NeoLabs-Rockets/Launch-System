// Launch controller in the header, on the dashboard card and in the launch console.
import { el, setDisabled, setText, toggleClasses } from '../lib/dom.js';
import { MAX_TEMPERATURE_C, interlocks, isTooHot } from './controller-status.js';

const TONES = ['ok', 'warn', 'bad'];

/** [tone, text] of the badge: the most important fact first. */
function badge(session, igniter, temperature) {
  const { status, linked, reconnecting, link } = session;
  if (link.otaInProgress) return ['marginal', 'Updating'];
  if (reconnecting) return ['marginal', 'Reconnecting'];
  if (!linked) return ['idle', 'Offline'];
  if (status.locked) return ['nogo', 'Locked'];
  if (temperature === 'bad') return ['nogo', 'Too hot'];
  if (status.armed) return ['nogo', 'ARMED'];
  if (igniter === 'bad') return ['nogo', 'No igniter'];
  return igniter === 'ignored' || temperature === 'ignored' ? ['marginal', 'Check ignored'] : ['go', 'Safe'];
}

const IGNITER = {
  unknown: ['Unknown', 'Waiting for controller', 'The igniter is checked once the controller is connected.'],
  ok: ['Connected', 'Igniter connected', 'The controller measures a closed circuit.'],
  ignored: ['Ignored', 'Igniter check ignored', 'Ignored for this launch only.'],
  bad: ['Not connected', 'Igniter not connected', 'Connect the igniter. You can only arm once the circuit is closed.']
};
const TEMPERATURE = {
  unknown: ['', 'Waiting for controller', 'The temperature is checked once the controller is connected.'],
  ok: ['', 'Temperature normal', 'The controller is within its limit.'],
  ignored: ['Limit ignored for this launch', 'Temperature limit ignored', 'Ignored for this launch only.'],
  bad: [`Too hot to arm, limit is ${MAX_TEMPERATURE_C} °C`, 'Controller too hot', `Limit is ${MAX_TEMPERATURE_C} °C. Let the controller cool down.`]
};

function renderCheck(cardIds, state) {
  for (const id of cardIds) {
    toggleClasses(el(id), {
      'continuity-ok': state === 'ok', 'continuity-bypassed': state === 'ignored',
      'continuity-bad': state === 'bad', 'continuity-unknown': state === 'unknown'
    });
  }
}

function renderOverride(ids, { visible, active, disabled, again }) {
  for (const id of ids) {
    const button = el(id);
    button.hidden = !visible;
    button.disabled = disabled;
    button.textContent = active ? again : 'Ignore';
    button.classList.toggle('active', active);
  }
}

export function renderController(session) {
  const { status, linked, reconnecting, counting, cutOff } = session;
  const armed = !!status.armed;
  const checks = linked ? interlocks(status) : { igniter: 'unknown', temperature: 'unknown' };

  const [tone, label] = badge(session, checks.igniter, checks.temperature);
  for (const id of ['ble-go-badge', 'ds-go-badge']) el(id).className = `go-badge link-badge ${tone}`;
  for (const id of ['ble-go-label', 'ds-go-label']) setText(id, label);
  for (const id of ['lc-link-state', 'ds-link']) {
    setText(id, session.message.text);
    toggleClasses(el(id), Object.fromEntries(TONES.map(name => [`tone-${name}`, name === session.message.tone])));
  }

  const [igniterText, igniterTitle, igniterDetail] = IGNITER[checks.igniter];
  for (const id of ['ds-continuity', 'ble-continuity']) setText(id, igniterText);
  setText('lc-continuity-title', igniterTitle);
  setText('lc-continuity-detail', igniterDetail);
  renderCheck(['ds-continuity-item', 'lc-continuity-check'], checks.igniter);

  const [temperatureNote, temperatureTitle, temperatureDetail] = TEMPERATURE[checks.temperature];
  const measured = linked && status.temperatureC != null;
  for (const id of ['ds-temperature', 'ble-temperature']) setText(id, measured ? `${status.temperatureC.toFixed(1)} °C` : '—');
  for (const id of ['ds-temperature-sub', 'ble-temperature-sub']) setText(id, linked && !measured ? 'Sensor gives no reading (GPIO35)' : temperatureNote);
  setText('lc-temperature-title', temperatureTitle);
  setText('lc-temperature-detail', temperatureDetail);
  renderCheck(['lc-temperature-check'], checks.temperature);
  for (const item of document.querySelectorAll('.temperature-item')) item.classList.toggle('temperature-hot', checks.temperature === 'bad');

  const disabled = reconnecting || cutOff || !!status.firing || counting;
  renderOverride(['ble-continuity-override', 'ds-continuity-override'],
    { visible: linked && !status.continuity, active: checks.igniter === 'ignored', disabled, again: 'Use check again' });
  renderOverride(['ble-temperature-override', 'ds-temperature-override', 'lc-temperature-override'],
    { visible: linked && isTooHot(status), active: checks.temperature === 'ignored', disabled, again: 'Use limit again' });

  setText('ds-armed', status.locked ? 'Locked' : armed ? 'Yes' : 'No');
  setText('ble-armed', armed ? 'Yes' : 'No');
  setText('ds-countdown', counting ? 'Running' : session.held ? 'On hold' : 'Idle');
  setText('ds-clients', session.viewers);
  setText('ble-control-mode', session.owns ? 'Bluetooth, this device' : reconnecting ? 'Reconnecting' : linked ? 'Through another device' : 'Offline');
  setText('lc-m-link', linked ? session.deviceName || 'Connected' : 'Offline');
  setText('lc-cd-ctrl', counting ? 'Counting down' : session.held ? 'On hold, disarmed' : armed ? 'Armed' : linked ? 'Connected' : 'Offline');

  const hot = armed || counting;
  setText('pill-lc-val', reconnecting ? 'Reconnecting' : counting ? 'Countdown' : armed ? 'Armed' : session.held ? 'On hold' : linked ? 'Connected' : 'Offline');
  toggleClasses(el('pill-lc'), { online: linked && !reconnecting, warn: reconnecting, hot });
  toggleClasses(el('pill-lc-dot'), { pulse: hot });
  toggleClasses(el('launch-summary-card'), { linked: linked && !reconnecting, reconnecting, armed: hot });
  toggleClasses(el('lc-device-controller'), { linked, armed: hot });
  setText('lc-ctrl-badge', counting ? 'Countdown' : armed ? 'Armed' : linked ? 'Connected' : 'Required');
  toggleClasses(el('lc-ctrl-badge'), { ok: linked && !hot, rec: hot });
}

/** The buttons that act on the controller. */
export function renderControllerButtons(session, { checklistDone, supported }) {
  const { status, linked, reconnecting, counting, cutOff, foreignOwner, owns, link } = session;
  const updating = link.otaInProgress;
  const connecting = link.state === 'connecting';
  const checks = interlocks(status);
  const usable = linked && !updating && !reconnecting && !cutOff;
  const ready = usable && !status.locked && !Object.values(checks).includes('bad');

  el('ble-connect').hidden = owns;
  setDisabled('ble-connect', !supported || connecting || foreignOwner || updating);
  setText('ble-connect', reconnecting ? 'Try again' : connecting ? 'Connecting…' : foreignOwner ? 'In use on another device'
    : link.lastKnownName ? 'Reconnect' : 'Connect');
  setDisabled('ble-disconnect', updating || link.state === 'idle');
  setDisabled('ble-arm', !ready || status.armed || !checklistDone);
  setDisabled('ble-disarm', !usable || !status.armed);
  setDisabled('ble-launch', !ready || !status.armed || counting);
  setDisabled('ble-hold', !usable || !counting);
  // Abort stays available as long as anything could still happen.
  setDisabled('ble-abort', updating || !linked || !(status.armed || counting || session.held));
  setText('ble-launch', session.held ? `Continue from T-${session.resumeSeconds}` : 'Start countdown');
}
