// Launch camera: preview with overlay, recording and downloads.
import { el, on, setBanner, setText } from '../lib/dom.js';
import { downloadBlob } from '../lib/download.js';
import { fileStamp, formatBytes, formatClock, formatTenths } from '../lib/format.js';
import { clamp } from '../lib/math.js';
import { openCamera, openMicrophone, stopStream } from './camera-stream.js';
import { createCountdownCues } from './countdown-cues.js';
import { drawCameraOverlay } from './overlay.js';
import { Recording } from './recording.js';
import { drawStatsImage } from './stats-image.js';

const KEY_GREEN = '#00ff00';
const showStatus = (title, detail, tone) => setBanner('cam-banner', 'cam-status', 'cam-detail', { title, detail, tone });

/** Fills the picture without distorting the camera image. */
function drawCover(ctx, video, w, h) {
  const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
  const sw = w / scale, sh = h / scale;
  ctx.drawImage(video, (video.videoWidth - sw) / 2, (video.videoHeight - sh) / 2, sw, sh, 0, 0, w, h);
}

export function createCameraView({ session, clock, conditions }) {
  const video = el('cam-source'), canvas = el('cam-canvas'), greenCanvas = el('cam-green-canvas');
  const cues = createCountdownCues();
  let camera = null, microphone = null, recording = null, green = null;
  let drawing = null;
  let opening = 0; // counts openings, so an older one that finishes late is dropped
  let endedFlight = null; // ignition time of a launch whose recording was stopped

  function settings() {
    const [width, height] = el('cam-quality').value.split('x').map(Number);
    return { width, height, fps: clamp(Number(el('cam-fps').value), 24, 60), facingMode: el('cam-facing').value, lens: Number(el('cam-lens').value) };
  }

  /* ── Picture ── */

  /** The countdown as this camera shows it: shifted by the offset that was set. */
  function shownClock() {
    const offset = clamp(Number(el('cam-sync-offset').value), -5000, 5000);
    const { phase, elapsedMs, totalMs } = clock;
    const hidden = phase === 'flight' && clock.ignitionAt === endedFlight;
    return { offset, phase: hidden ? 'idle' : phase, elapsedMs, totalMs, leftMs: clock.leftMs + (phase === 'counting' ? offset : 0) };
  }

  function overlayState() {
    const details = el('cam-telemetry').value !== 'off';
    const { offset, ...shown } = shownClock();
    return {
      title: el('cam-title').value.trim(), site: el('cam-site').value || 'Launch Site', mission: el('cam-mission').value || 'Flight Test',
      recordingSeconds: recording?.active ? recording.seconds : null,
      clock: shown, offsetMs: offset, status: session.status, linked: session.linked, microphone: !!microphone,
      weather: details ? conditions.current : null, model: details ? conditions.model : null
    };
  }

  function draw() {
    const { width: w, height: h } = canvas, state = overlayState();
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0a0f0c';
    ctx.fillRect(0, 0, w, h);
    if (video.readyState >= 2) drawCover(ctx, video, w, h);
    drawCameraOverlay(ctx, w, h, state);
    // Editors can put this copy over other footage.
    if (!recording?.active) return;
    const keyed = greenCanvas.getContext('2d');
    keyed.fillStyle = KEY_GREEN;
    keyed.fillRect(0, 0, w, h);
    drawCameraOverlay(keyed, w, h, state, { greenScreen: true });
  }

  function startDrawing() {
    cancelAnimationFrame(drawing);
    (function next() { draw(); drawing = requestAnimationFrame(next); })();
  }

  function resize() {
    const { width, height } = settings();
    for (const target of [canvas, greenCanvas]) Object.assign(target, { width, height });
  }

  /* ── Camera ── */

  function close() {
    stopStream(camera);
    stopStream(microphone);
    camera = microphone = null;
    el('cam-record').disabled = true;
  }

  async function open() {
    if (recording?.active) return;
    const run = ++opening;
    close();
    showStatus('Opening camera', 'Allow access if your browser asks.', 'warn');
    try {
      const opened = await openCamera(settings());
      const sound = el('cam-audio').value === 'on' ? await openMicrophone() : null;
      if (run !== opening) { stopStream(opened.stream); stopStream(sound); return; }
      camera = opened.stream;
      microphone = sound;
      setText('cam-audio-state', sound ? 'On' : el('cam-audio').value === 'on' ? 'Not allowed' : 'Off');
      video.srcObject = camera;
      await video.play();
      resize();
      startDrawing();
      el('cam-record').disabled = false;
      showStatus('Camera ready', opened.detail, opened.applied ? 'ok' : 'warn');
    } catch {
      if (run !== opening) return;
      close();
      setText('cam-audio-state', 'Unavailable');
      showStatus('Camera unavailable', navigator.mediaDevices
        ? 'Allow the camera in your browser, then tap the picture to try again.'
        : 'The camera needs HTTPS or localhost.', 'bad');
    }
  }

  /* ── Recording ── */

  async function start() {
    if (!camera || recording?.active) return;
    el('cam-record').disabled = true;
    const sound = await cues.track(microphone?.getAudioTracks()[0]);
    if (!camera || recording?.active) return; // the view was left in the meantime
    dropGreen();
    el('cam-download-stats').hidden = true;
    const { fps } = settings();
    const withSound = source => new MediaStream([...source.captureStream(fps).getVideoTracks(), ...(sound ? [sound] : [])]);
    try {
      recording = new Recording({ main: withSound(canvas), green: withSound(greenCanvas) });
    } catch (error) {
      el('cam-record').disabled = false;
      showStatus('Cannot record', error.message, 'bad');
      return;
    }
    el('cam-stop').disabled = false;
    setText('cam-download', 'Recording');
    showStatus('Recording', microphone ? 'Picture, overlay and microphone.' : 'Picture and overlay, without microphone.', 'bad');
  }

  async function stop() {
    if (!recording?.active) return;
    const finished = recording;
    endedFlight = clock.ignitionAt;
    el('cam-stop').disabled = true;
    showStatus('Saving', 'Sending the last pieces and preparing the file.', 'warn');
    const { main, green: greenFile, cached } = await finished.stop();
    el('cam-record').disabled = !camera;
    if (!main.size) {
      setText('cam-download', 'None');
      showStatus('Nothing was recorded', 'The browser delivered no video. Try again with other camera settings.', 'bad');
      return;
    }
    const stamp = fileStamp();
    downloadBlob(main, `neolabs-launch-${stamp}.${finished.extension}`);
    if (cached) finished.forget('main');
    green = { recording: finished, blob: greenFile, cached, name: `neolabs-launch-green-screen-${stamp}.${finished.extension}` };
    el('cam-download-green').hidden = el('cam-download-stats').hidden = false;
    setText('cam-download', formatBytes(main.size));
    showStatus('Recording saved', 'The download has started. The green-screen version and a stats image are ready too.', cached ? 'ok' : 'warn');
  }

  /** Browsers block a second automatic download, so the green copy has its own button. */
  function downloadGreen() {
    if (!green) return;
    downloadBlob(green.blob, green.name);
    dropGreen();
  }

  function dropGreen() {
    if (green?.cached) green.recording.forget('green');
    green = null;
    el('cam-download-green').hidden = true;
  }

  function downloadStats() {
    const { title, mission, site } = overlayState();
    const target = el('cam-stats-canvas');
    drawStatsImage(target, { title, mission, site, weather: conditions.current, model: conditions.model, temperatureC: session.status.temperatureC });
    target.toBlob(blob => { if (blob) downloadBlob(blob, `neolabs-flight-stats-${fileStamp()}.png`); }, 'image/png');
  }

  /* ── State beside the picture ── */

  function renderState() {
    const { phase, leftMs, elapsedMs } = shownClock();
    setText('cam-count-state', { counting: leftMs > 0 ? `T-${formatTenths(leftMs)}` : 'Ignition', held: `On hold at T-${Math.ceil(leftMs / 1000)}`,
      flight: `T+${formatClock(elapsedMs / 1000)}`, idle: clock.outcome }[phase]);
    setText('cam-ble-state', session.linked ? session.owns ? session.deviceName || 'Connected' : 'Through another device' : 'Offline');
    if (recording?.active) setText('cam-duration', formatClock(recording.seconds));
    if (phase === 'counting') cues.play(leftMs);
  }

  session.on('event', ({ type }) => {
    if (type === 'countdown_start') cues.reset();
    if (type === 'ignition') cues.play(0);
  });
  setInterval(renderState, 250);

  on('cam-record', 'click', start);
  on('cam-stop', 'click', stop);
  on('cam-download-green', 'click', downloadGreen);
  on('cam-download-stats', 'click', downloadStats);
  canvas.addEventListener('click', () => { if (!camera) open(); });
  for (const id of ['cam-quality', 'cam-facing', 'cam-audio', 'cam-fps', 'cam-lens']) on(id, 'change', () => { if (camera) open(); });

  return {
    onShow() {
      if (camera) return startDrawing();
      resize();
      draw();
      open();
    },
    onHide() {
      // The recording takes its pictures from this drawing, so it must go on.
      if (recording?.active) return;
      cancelAnimationFrame(drawing);
      opening++;
      close();
    }
  };
}
