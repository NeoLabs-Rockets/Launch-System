// Rocket computer in the header, on the dashboard and in the launch console.
import { el, on, setDisabled, setText, toggleClasses } from '../lib/dom.js';
import { describeCamera, describeHealth, describeRecording, isRecorderReady, isStatusKnown } from './rocket-status.js';

const number = (value, unit, digits = 1) => value == null || !Number.isFinite(Number(value)) || Number(value) <= -900
  ? '—' : `${Number(value).toFixed(digits)} ${unit}`;

/** [tone, text] of the badge on the card. */
function badge({ status, link, connected, inFlight, recording, outOfRange }) {
  if (status?.e?.trim?.()) return ['nogo', 'Error'];
  if (outOfRange) return ['marginal', 'Out of range'];
  if (connected && inFlight) return ['nogo', 'In flight'];
  if (connected && recording) return ['nogo', 'Recording'];
  if (connected && isRecorderReady(status)) return ['go', 'Ready'];
  if (connected && isStatusKnown(status)) return ['marginal', 'Not ready'];
  return connected || link.state !== 'idle' ? ['marginal', 'Connecting'] : ['idle', 'Optional'];
}

function linkText({ link, connected, outOfRange }) {
  if (connected) return 'Connected';
  if (outOfRange) return 'Out of range (normal)';
  return { connecting: 'Connecting…', reconnecting: 'Reconnecting…' }[link.state] || 'Not connected';
}

function note({ status, problem, connected, recording, outOfRange }) {
  const trouble = status?.e?.trim?.() || problem || status?.w?.trim?.();
  if (trouble) return [trouble, 'warn'];
  if (outOfRange) return ['Losing contact after liftoff is normal. The rocket keeps recording until 30 s after landing.', ''];
  if (connected && recording) return ['Recording to the memory card.', 'ok'];
  if (connected) return ['Video and telemetry start recording when you arm.', ''];
  return ['Optional. Only for rockets with onboard electronics.', ''];
}

/** Advice only, it never blocks arming. A status that never came is not shown as a fault. */
function readiness({ link, status, connected }) {
  if (!connected) return ['unknown', 'Rocket computer not connected', 'Optional. Does not block arming.'];
  if (!isStatusKnown(status)) {
    return ['unknown', 'Rocket computer connected, no status yet', link.lastParseError?.truncated
      ? 'Its status arrives cut off, so its state is unknown.' : 'Waiting for the first status.'];
  }
  return isRecorderReady(status)
    ? ['ok', 'Rocket computer ready', 'Memory card and camera are ready. Recording starts when you arm.']
    : ['bad', 'Check the rocket’s memory card and camera', describeHealth(status)];
}

export function createRocketView(rocket) {
  const { link } = rocket;

  function render() {
    const { status, telemetry, connected, recording, inFlight, outOfRange } = rocket;
    const s = status || {}, t = telemetry || {};
    const busy = link.state === 'connecting' || link.state === 'reconnecting';
    const connection = linkText(rocket);

    setText('rc-link', connection);
    setText('rc-last-contact', link.lastActivityAt ? `${Math.max(0, Math.round((Date.now() - link.lastActivityAt) / 1000))} s ago` : '—');
    setText('rc-mission', s.m || '—');
    setText('rc-phase', s.ph || '—');
    setText('rc-recording', describeRecording(status));
    const fps = Number(s.fps ?? t.fps);
    setText('rc-camera', connected && fps ? `${describeCamera(status)} · ${fps.toFixed(0)} fps` : describeCamera(status));
    setText('rc-amag', number(t.g ?? s.amag, 'm/s²'));
    setText('rc-alt', number(t.h ?? s.alt, 'm'));
    setText('rc-vz', number(t.vz ?? s.vz, 'm/s'));
    setText('rc-pressure', number(t.p ?? s.p, '', 0));
    setText('rc-temp-bmp', number(s.tb, '°C'));
    el('rc-telem-row').hidden = !connected && !rocket.lossExpected;

    const [tone, label] = badge(rocket);
    el('rc-go-badge').className = `go-badge link-badge ${tone}`;
    setText('rc-go-label', label);
    toggleClasses(el('rocket-computer-card'), { linked: connected, recording, 'in-flight': inFlight || outOfRange, 'expected-rf': outOfRange });
    toggleClasses(el('rc-recording-item'), { 'is-recording': recording });
    const [text, noteTone] = note(rocket);
    setText('rc-note', text);
    toggleClasses(el('rc-note'), { ok: noteTone === 'ok', warn: noteTone === 'warn' });

    setText('pill-rc-val', connected ? 'Connected' : outOfRange ? 'Out of range' : busy ? 'Connecting' : 'Offline');
    toggleClasses(el('pill-rc'), { online: connected, warn: busy, flight: outOfRange });
    toggleClasses(el('pill-rc-dot'), { pulse: recording });

    setText('lc-rc-link', connected ? link.deviceName || 'Connected' : rocket.problem || connection);
    setText('lc-rc-armed-rec', !connected ? 'No rocket computer' : recording ? 'Active' : s.m || 'Idle');
    setText('lc-rc-badge', connected ? (recording ? 'Recording' : 'Connected') : outOfRange ? 'Out of range' : 'Optional');
    toggleClasses(el('lc-rc-badge'), { ok: connected && !recording, rec: recording });
    const [state, title, detail] = readiness(rocket);
    toggleClasses(el('lc-rocket-check'), { 'continuity-ok': state === 'ok', 'continuity-bad': state === 'bad', 'continuity-unknown': state === 'unknown' });
    setText('lc-rocket-title', title);
    setText('lc-rocket-detail', detail);
    setText('lc-cd-rc', connected ? (recording ? `Recording · ${s.ph || s.m || 'active'}` : s.m || 'Connected')
      : outOfRange ? 'Out of range, still recording' : 'Not connected (optional)');

    for (const id of ['rc-connect', 'lc-rc-connect']) {
      el(id).hidden = connected;
      setDisabled(id, link.state === 'connecting');
      setText(id, link.state === 'reconnecting' ? 'Try again' : link.state === 'connecting' ? 'Connecting…' : 'Connect');
    }
    for (const id of ['rc-disconnect', 'lc-rc-disconnect']) setDisabled(id, link.state === 'idle');
    for (const id of ['rc-arm', 'rc-start-rec', 'rc-abort']) setDisabled(id, !connected);
    // A flight must stay recorded, so nothing may stop it in the air.
    for (const id of ['rc-disarm', 'rc-stop-rec']) setDisabled(id, !connected || inFlight);
    setDisabled('rc-ground-test', !connected || inFlight || recording);
  }

  for (const id of ['rc-connect', 'lc-rc-connect']) on(id, 'click', () => rocket.connect());
  for (const id of ['rc-disconnect', 'lc-rc-disconnect']) on(id, 'click', () => rocket.disconnect());
  const BUTTONS = {
    'rc-arm': { cmd: 'arm' }, 'rc-disarm': { cmd: 'disarm' },
    'rc-start-rec': { cmd: 'start_recording' }, 'rc-stop-rec': { cmd: 'stop_recording' },
    'rc-abort': { cmd: 'abort', reason: 'ui' }, 'rc-ground-test': { cmd: 'ground_test', scenario: 'full_flight' }
  };
  for (const [id, payload] of Object.entries(BUTTONS)) on(id, 'click', () => rocket.command(payload));

  rocket.on('change', render);
  setInterval(render, 1000); // "last contact" counts up
  render();
}
