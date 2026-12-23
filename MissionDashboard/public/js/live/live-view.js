/*
  Live view: launch clock, steps, speed and altitude, and four charts. Only the device
  that is connected to the rocket gets its flight data.
*/
import { el, escapeHtml, setText } from '../lib/dom.js';
import { drawGauge } from '../lib/broadcast.js';
import { formatClock } from '../lib/format.js';
import { drawLineChart } from '../lib/line-chart.js';
import { MAX_TEMPERATURE_C } from '../launch/controller-status.js';
import { plannedPoints } from '../rocket/flight-plan.js';
import { TelemetryBuffer } from './telemetry-buffer.js';
import { launchTimeline } from './timeline.js';

const WINDOW_MS = 2 * 60000;
const DRAW_MS = 200;
const CHARTS = [
  { id: 'live-altitude', column: 'altitude', planned: 'altM', maxGap: 2500, minSpan: 5, unit: 'm' },
  { id: 'live-speed', column: 'speed', planned: 'vzMps', maxGap: 2500, minSpan: 5, unit: 'm/s' },
  { id: 'live-acceleration', column: 'acceleration', planned: 'accMps2', maxGap: 2500, minSpan: 5, unit: 'm/s²' },
  { id: 'live-temperature', column: 'temperature', maxGap: 6000, minSpan: 5, unit: '°C', limit: MAX_TEMPERATURE_C }
];

export function createLiveView({ session, clock, rocket, conditions, plans, profiles }) {
  const buffer = new TelemetryBuffer(CHARTS.map(chart => chart.column));
  let timer = null;

  // Values are collected all the time, so the charts are full when the view opens.
  rocket.on('telemetry', ({ h, vz, g }) => buffer.add({ altitude: h, speed: vz, acceleration: g }));
  setInterval(() => { if (session.linked && !session.reconnecting) buffer.add({ temperature: session.status.temperatureC }); }, 1000);

  /** Height is shown above the pad: the reading at ignition, or the first one. */
  const groundLevel = () => buffer.valueAt('altitude', clock.ignitionAt ?? 0) ?? 0;
  const plan = () => conditions.model.plan?.used ? plans.get(profiles.selected.id) : null;

  function drawDial(id, options) {
    const canvas = el(id), density = devicePixelRatio || 1, size = canvas.clientWidth;
    canvas.width = canvas.height = size * density;
    const ctx = canvas.getContext('2d');
    ctx.scale(density, density);
    drawGauge(ctx, size / 2, size * 0.46, size * 0.36, options);
  }

  function renderStrip(ground) {
    const flying = clock.phase === 'flight';
    setText('live-clock', flying ? `T+ ${formatClock(clock.elapsedMs / 1000)}`
      : clock.phase === 'idle' ? 'T- --:--' : `T- ${formatClock(Math.ceil(clock.leftMs / 1000))}`);
    setText('live-state', { flight: 'Since ignition', counting: 'Countdown running', held: 'On hold', idle: clock.outcome === 'Idle' ? 'No countdown' : clock.outcome }[clock.phase]);
    setText('live-verdict', el('go-label').textContent);
    el('live-verdict').className = `go-label ${conditions.summary().verdict}`;
    setText('live-controller', el('pill-lc-val').textContent);
    setText('live-rocket', el('pill-rc-val').textContent);

    const steps = launchTimeline({
      armed: !!session.status.armed, clockPhase: clock.phase, rocketPhase: rocket.status?.ph, planned: plan()?.events
    });
    const next = steps.findIndex(step => !step.done);
    el('live-timeline').innerHTML = steps.map((step, i) =>
      `<li class="${step.done ? 'done' : i === next ? 'next' : ''}"><b>${escapeHtml(step.label)}</b><small>${escapeHtml(step.note)}</small></li>`).join('');

    const speed = buffer.latest('speed', 3000), altitude = buffer.latest('altitude', 3000);
    const { burnoutVelocityMps, apogeeM } = conditions.model;
    drawDial('live-speed-dial', {
      value: speed == null ? null : Math.abs(speed) * 3.6, max: Math.max(50, burnoutVelocityMps * 3.6 * 1.2), unit: 'KM/H', label: 'VERTICAL SPEED', color: '#eac272',
      ...(speed != null && Math.abs(speed) > 0.5 && { glyph: speed > 0 ? '▲' : '▼', glyphColor: speed > 0 ? '#74c07c' : '#e1b052' })
    });
    drawDial('live-altitude-dial', { value: altitude == null ? null : altitude - ground, max: Math.max(20, apogeeM * 1.2), unit: 'M', label: 'ALTITUDE', color: '#74c07c' });
  }

  function renderCharts(ground) {
    const now = Date.now();
    const current = plan();
    for (const { id, column, planned, unit, ...options } of CHARTS) {
      const offset = column === 'altitude' ? ground : 0;
      const measured = buffer.points(column).filter(point => point.x >= now - WINDOW_MS).map(({ x, y }) => ({ x, y: y - offset }));
      const series = [{ points: measured, color: '--ok' }];
      if (planned && current && clock.ignitionAt) series.unshift({ points: plannedPoints(current, planned, clock.ignitionAt), color: '--gold', dashed: true });
      const drawn = drawLineChart(el(id), { series, xMin: now - WINDOW_MS, xMax: now, ...options });
      el(id).parentElement.classList.toggle('empty', !drawn);
      const last = measured.at(-1);
      setText(`${id}-value`, last && now - last.x <= options.maxGap ? `${last.y.toFixed(1)} ${unit}` : 'No data');
    }
    el('live-legend').hidden = !current;
  }

  function render() {
    const ground = groundLevel();
    renderStrip(ground);
    renderCharts(ground);
  }

  return {
    buffer,
    onShow() { render(); timer = setInterval(render, DRAW_MS); },
    onHide() { clearInterval(timer); }
  };
}
