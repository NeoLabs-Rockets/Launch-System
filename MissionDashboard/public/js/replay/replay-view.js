// Replay of a flight from the rocket's memory card. All of it stays in this browser.
import { el, escapeHtml, on, setText, toggleClasses } from '../lib/dom.js';
import { downloadBlob, downloadJson } from '../lib/download.js';
import { formatBytes, formatPosition } from '../lib/format.js';
import { clamp } from '../lib/math.js';
import { parseFlightPlan } from '../rocket/flight-plan.js';
import { createCharts } from './charts.js';
import { renderEvents, renderFacts, renderMarkers } from './details.js';
import { Flight, hasReading } from './flight.js';
import { FLIGHT_PHASES, MISSION_STATES } from './parsers.js';
import { Player } from './player.js';
import { loadFiles, readDrop, readFiles } from './sources.js';
import { exportFlightVideo } from './video-export.js';

function setStatus(id, text, tone = '') {
  setText(id, text);
  toggleClasses(el(id), { ok: tone === 'ok', warn: tone === 'warn', bad: tone === 'bad' });
}

/** currentPlan(): flight plan of the selected rocket, or null. */
export function createReplayView({ currentPlan }) {
  const player = new Player(el('fv-canvas'));
  const seek = ms => player.seek(ms);
  const charts = createCharts({ onSeek: seek });
  let ownPlan; // chosen for this flight: a plan, null for none, undefined for the rocket's own
  let exportRun = null;

  /* ── Opening ── */

  async function open(read) {
    setStatus('fv-drop-status', 'Reading…');
    el('fv-choose-list').hidden = true;
    try {
      const flights = await read();
      if (!flights.size) throw new Error('No flight found. A flight folder contains video.mjpg or telemetry.bin.');
      if (flights.size > 1) return choose(flights);
      await show(...flights.entries().next().value);
    } catch (error) {
      console.error('[replay]', error);
      setStatus('fv-drop-status', error.message, 'bad');
    }
  }

  function choose(flights) {
    setStatus('fv-drop-status', '');
    const box = el('fv-choose-list');
    box.innerHTML = `<div class="fv-choose-title">${flights.size} flights found. Choose one:</div>${[...flights].map(([name, files]) =>
      `<button type="button" class="fv-choose-item" data-name="${escapeHtml(name)}"><strong>${escapeHtml(name)}</strong><span>${Object.keys(files).join(' · ')}</span></button>`).join('')}`;
    box.hidden = false;
    box.onclick = ({ target }) => {
      const name = target.closest('.fv-choose-item')?.dataset.name;
      if (name) open(async () => new Map([[name, flights.get(name)]]));
    };
  }

  async function show(name, files) {
    setStatus('fv-drop-status', `Loading ${name}…`);
    if (!files['video.mjpg'] && !files['telemetry.bin']) throw new Error(`${name} has neither video nor measurements.`);
    exportRun?.abort();
    const flight = new Flight(name, await loadFiles(files));
    // The charts take their size from the page, so it has to be visible first.
    el('fv-app').hidden = false;
    el('fv-canvas-empty').hidden = flight.video.frames.length > 0;
    player.load(flight);
    ownPlan = undefined;
    renderEvents(el('fv-event-list'), flight, seek);
    renderMarkers(el('fv-scrub-events'), flight);
    renderPlan();
    setStatus('fv-drop-status', '');
  }

  /* ── Planned flight ── */

  function renderPlan() {
    const { flight } = player;
    if (!flight) return;
    const plan = ownPlan === undefined ? currentPlan() : ownPlan;
    charts.show(flight, plan);
    renderPosition();
    renderFacts(el('fv-summary'), flight, plan);
    setText('fv-plan-status', !plan ? 'No planned flight to compare with.'
      : !plan.curve ? 'This plan has no curve to draw.'
      : flight.zeroMs == null ? 'The moment of liftoff is unknown, so the plan cannot be lined up.'
      : `Compared with the plan for ${plan.rocket.name}${plan.motor.designation ? `, ${plan.motor.designation}` : ''}.`);
    el('fv-plan-remove').hidden = !plan;
  }

  async function choosePlan({ target }) {
    const [file] = target.files;
    target.value = '';
    if (!file) return;
    try {
      ownPlan = parseFlightPlan(await file.text());
      renderPlan();
    } catch (error) {
      setText('fv-plan-status', error.message);
    }
  }

  /* ── Playing ── */

  function renderPosition() {
    const { flight, ms } = player;
    const share = flight.durationMs ? ms / flight.durationMs : 0;
    el('fv-scrub-fill').style.width = el('fv-scrub-playhead').style.left = `${share * 100}%`;
    charts.movePlayhead(share);
    setText('fv-time', `${formatPosition(ms)} / ${formatPosition(flight.durationMs)}`);

    const record = flight.recordAt(ms);
    const hud = el('fv-hud');
    hud.hidden = !record || player.overlay || !el('fv-hud-toggle').checked;
    if (hud.hidden) return;
    hud.innerHTML = [
      ['MISSION', MISSION_STATES[record.missionState] ?? record.missionState], ['PHASE', FLIGHT_PHASES[record.flightPhase] ?? record.flightPhase],
      ['ALTITUDE', `${(record.altitudeM - flight.groundM).toFixed(1)} m`], ['VERTICAL SPEED', `${record.vertVelMs.toFixed(1)} m/s`],
      ['ACCELERATION', `${record.accelMag.toFixed(1)} m/s²`], ['AIR', hasReading(record.tempBmpC) ? `${record.tempBmpC.toFixed(1)} °C` : '—']
    ].map(([label, value]) => `<span>${label} <b>${escapeHtml(value)}</b></span>`).join('');
  }

  function wireScrubbing() {
    const track = el('fv-scrub');
    const move = event => {
      const box = track.getBoundingClientRect();
      player.seek(clamp((event.clientX - box.left) / box.width, 0, 1) * player.flight.durationMs);
    };
    track.addEventListener('pointerdown', event => { player.pause(); track.setPointerCapture(event.pointerId); move(event); });
    track.addEventListener('pointermove', event => { if (track.hasPointerCapture(event.pointerId)) move(event); });
  }

  /* ── Export ── */

  async function exportVideo() {
    const { flight } = player;
    const overlay = el('fv-export-overlay').value === 'on';
    player.pause();
    exportRun = new AbortController();
    el('fv-export-start').disabled = true;
    el('fv-export-cancel').hidden = el('fv-export-progress-wrap').hidden = false;
    setStatus('fv-export-status', 'Creating the video. Keep this page visible.');
    try {
      const result = await exportFlightVideo(flight, {
        overlay, rate: Number(el('fv-export-rate').value), signal: exportRun.signal,
        onProgress(share, text) { el('fv-export-progress-fill').style.width = `${share * 100}%`; setText('fv-export-progress-text', text); }
      });
      if (result) {
        const name = `${flight.name}_${overlay ? 'overlay' : 'plain'}.${result.extension}`;
        downloadBlob(result.blob, name);
        setStatus('fv-export-status', `Saved ${name} (${formatBytes(result.blob.size)}).`, 'ok');
      } else setStatus('fv-export-status', 'Export cancelled.', 'warn');
    } catch (error) {
      setStatus('fv-export-status', error.message, 'bad');
    }
    exportRun = null;
    el('fv-export-start').disabled = false;
    el('fv-export-cancel').hidden = el('fv-export-progress-wrap').hidden = true;
  }

  /* ── Wiring ── */

  const drop = el('fv-drop');
  const pick = id => event => { event.stopPropagation(); el(id).click(); };
  drop.addEventListener('click', () => el('fv-file-zip').click());
  drop.addEventListener('keydown', event => {
    if (event.target === drop && [' ', 'Enter'].includes(event.key)) { event.preventDefault(); el('fv-file-zip').click(); }
  });
  on('fv-choose-list', 'click', event => event.stopPropagation());
  on('fv-pick-zip', 'click', pick('fv-file-zip'));
  on('fv-pick-dir', 'click', pick('fv-file-dir'));
  for (const id of ['fv-file-zip', 'fv-file-dir']) {
    on(id, 'click', event => event.stopPropagation());
    on(id, 'change', ({ target }) => {
      const files = [...target.files]; // clearing the input empties its own list
      target.value = '';
      if (files.length) open(() => readFiles(files));
    });
  }
  drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('dragover'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('dragover');
    open(() => readDrop(event.dataTransfer));
  });

  player.on('time', renderPosition);
  player.on('state', () => el('fv-play').querySelector('use').setAttribute('href', player.playing ? '#i-pause' : '#i-play'));
  on('fv-play', 'click', () => { if (!exportRun) player.toggle(); });
  on('fv-step-back', 'click', () => player.step(-1));
  on('fv-step-fwd', 'click', () => player.step(1));
  on('fv-rate', 'change', ({ target }) => { player.rate = Number(target.value); });
  on('fv-hud-toggle', 'change', renderPosition);
  on('fv-overlay-toggle', 'change', ({ target }) => { player.setOverlay(target.checked); renderPosition(); });
  wireScrubbing();

  on('fv-plan-import', 'click', () => el('fv-plan-file').click());
  on('fv-plan-file', 'change', choosePlan);
  on('fv-plan-remove', 'click', () => { ownPlan = null; renderPlan(); });
  on('fv-export-start', 'click', exportVideo);
  on('fv-export-cancel', 'click', () => exportRun?.abort());
  on('fv-export-json', 'click', () => downloadJson(player.flight.toJson(), `${player.flight.name}_clean.json`));

  const redraw = () => { if (player.flight && el('view-replay').classList.contains('active')) { charts.render(); renderPosition(); } };
  let resizeTimer;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(redraw, 150); });
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', redraw);
  return { onShow: renderPlan, onHide: () => player.pause() };
}
