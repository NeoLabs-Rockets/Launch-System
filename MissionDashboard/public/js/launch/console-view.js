// The launch console: connect, check, arm, launch. Each step opens once the one before is done.
import { el, on, setDisabled, setText, toggleClasses } from '../lib/dom.js';
import { interlocks, interlocksPass } from './controller-status.js';
import { renderController, renderControllerButtons } from './controller-view.js';

const LAST_STEP = 3;
const VERDICT_WARNING = {
  nogo: 'The dashboard says NO-GO. Launch conditions are not met.',
  marginal: 'The dashboard says HOLD. Some conditions need a closer look.'
};

export function createConsoleView({ session, clock, actions, conditions, rocket, wakeLock }) {
  const overlay = el('launch-modal');
  const checkboxes = [...document.querySelectorAll('.ble-check')];
  const pips = [...document.querySelectorAll('.lc-pip')];
  const supported = session.link.constructor.supported();
  let step = 0;

  const checklistDone = () => checkboxes.every(box => box.checked);

  function stepDone(n) {
    if (n === 0) return session.linked;
    if (n === 1) return checklistDone() && interlocksPass(session.status);
    return n === 2 && !!session.status.armed;
  }
  const firstOpenStep = () => [0, 1, 2].find(n => !stepDone(n)) ?? LAST_STEP;
  // Whoever opens the console during a countdown must reach Hold and Abort at once.
  const canEnter = n => session.counting || (session.status.armed && n === 2) || n <= firstOpenStep();

  function goTo(n) {
    step = session.counting ? LAST_STEP : canEnter(n) ? Math.max(0, Math.min(LAST_STEP, n)) : firstOpenStep();
    render();
  }

  function open() {
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    goTo(firstOpenStep());
    el('lc-close').focus();
  }
  function close() {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
  }

  function note() {
    const { status, linked } = session;
    if (!supported && !linked) return 'Connecting to the controller needs Chrome or Edge, over HTTPS or localhost.';
    if (session.reconnecting) return 'Connection lost. It reconnects by itself, then you can continue.';
    if (status.locked) return 'The controller is locked after too many wrong codes. Restart it to continue.';
    if (status.armed || session.counting) {
      if (session.owns && wakeLock.unavailable) return 'Keep this page visible and the screen on. This browser cannot do that by itself.';
      if (!session.owns && session.shared.host?.visibility === 'hidden') return 'The device connected to the controller is in the background. Keep the app visible there.';
    }
    if (step === 0) return linked ? 'Controller connected. Continue with Next.' : 'Connect the launch controller to continue.';
    if (step === 1) {
      if (session.held) return 'On hold. Go through the list again, then arm to continue.';
      const { igniter, temperature } = interlocks(status);
      if (temperature === 'bad') return 'You can’t arm yet: the controller must cool down.';
      return igniter === 'bad' ? 'You can’t arm yet: the igniter is not connected.' : 'Tick every item to continue.';
    }
    if (step === 2) {
      if (!status.armed) return rocket.connected ? 'Arming also starts recording on the rocket.' : 'If your rocket has a computer, connect it before arming.';
      return rocket.connected && !rocket.recording ? 'Armed, but the rocket computer is not recording yet.' : 'Armed. Continue to launch.';
    }
    return session.counting ? 'Hold stops the clock and disarms. Abort ends the launch.'
      : 'Wait until the area and the sky are clear, then start the countdown.';
  }

  function renderCountdown() {
    const seconds = Math.ceil(clock.leftMs / 1000);
    const [big, small] = {
      counting: [`T-${seconds}`, 'Countdown running'],
      held: [`T-${seconds}`, 'On hold, the controller is disarmed'],
      flight: [`T+${Math.floor(clock.elapsedMs / 1000)}`, 'Ignition command sent'],
      idle: ['Idle', 'No countdown running']
    }[clock.phase];
    setText('ble-countdown', big);
    setText('ble-countdown-sub', small);
    el('count-length-field').hidden = session.held;
  }

  /** Only ever a reason for more distance, so it says nothing about what is enough. */
  function renderChuteNote() {
    const chute = conditions.model.plan?.launchLimits?.chuteClosed;
    el('lc-chute-note').hidden = !chute;
    if (!chute) return;
    setText('lc-chute-note', `If the parachute stays closed, the rocket can land up to ${Math.ceil(chute.distanceM)} m away at ${Math.round(chute.speedMps * 3.6)} km/h in the simulation. Stay farther away than that, and never closer than usual.`);
  }

  function render() {
    if (session.counting) step = LAST_STEP;
    else if (!canEnter(step) || (session.held && step === LAST_STEP && !session.status.armed)) step = firstOpenStep();
    renderController(session);
    renderControllerButtons(session, { checklistDone: checklistDone(), supported });
    renderCountdown();
    renderChuteNote();

    for (const panel of document.querySelectorAll('.lc-panel')) panel.classList.toggle('active', Number(panel.dataset.panel) === step);
    for (const pip of pips) {
      const n = Number(pip.dataset.step);
      toggleClasses(pip, { active: n === step, done: stepDone(n), locked: !canEnter(n) });
    }
    setDisabled('lc-back', step === 0 || session.counting);
    el('lc-next').style.visibility = step === LAST_STEP ? 'hidden' : '';
    setDisabled('lc-next', step === LAST_STEP || !canEnter(step + 1));

    const { verdict } = conditions.summary();
    const warning = el('lc-nogo-warn');
    warning.hidden = verdict === 'go' || step < 2;
    warning.className = `lc-nogo-warn ${verdict === 'nogo' ? 'nogo' : 'hold'}`;
    warning.textContent = VERDICT_WARNING[verdict] || '';
    setText('ble-note', note());
  }

  // After a stop people may walk to the rocket, so the list has to be gone through again.
  session.on('event', ({ type }) => {
    if (['hold', 'abort', 'ignition'].includes(type)) checkboxes.forEach(box => { box.checked = false; });
  });

  on('lc-next', 'click', () => goTo(step + 1));
  on('lc-back', 'click', () => goTo(step - 1));
  on('lc-close', 'click', close);
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  addEventListener('keydown', event => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) close(); });
  for (const pip of pips) pip.addEventListener('click', () => { if (canEnter(Number(pip.dataset.step))) goTo(Number(pip.dataset.step)); });
  for (const box of checkboxes) box.addEventListener('change', render);
  for (const button of document.querySelectorAll('[data-open-launch]')) button.addEventListener('click', open);

  on('ble-connect', 'click', () => session.connect());
  on('ble-disconnect', 'click', () => session.disconnect());
  on('ble-arm', 'click', actions.arm);
  on('ble-disarm', 'click', actions.disarm);
  on('ble-launch', 'click', () => actions.startCountdown(el('ble-count-seconds').value));
  on('ble-hold', 'click', actions.hold);
  on('ble-abort', 'click', actions.abort);
  for (const id of ['ble-continuity-override', 'ds-continuity-override']) on(id, 'click', () => actions.toggleOverride('continuity'));
  for (const id of ['ble-temperature-override', 'ds-temperature-override', 'lc-temperature-override']) on(id, 'click', () => actions.toggleOverride('temperature'));

  session.on('change', render);
  session.on('event', render);
  rocket.on('change', render);
  conditions.on('change', render);
  render();
  return { checklistDone };
}
