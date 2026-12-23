// Charts of a recorded flight, with the planned flight behind the measured one.
import { el, escapeHtml } from '../lib/dom.js';
import { formatPosition } from '../lib/format.js';
import { drawLineChart } from '../lib/line-chart.js';
import { clamp } from '../lib/math.js';
import { plannedPoints } from '../rocket/flight-plan.js';
import { hasReading } from './flight.js';

const MAX_GAP_MS = 1000;
const MEASURED = '--ok';
const CHARTS = [
  { label: 'Altitude above start', unit: 'm', planned: 'altM', series: [{ value: (r, flight) => r.altitudeM - flight.groundM, color: MEASURED }] },
  { label: 'Vertical speed', unit: 'm/s', planned: 'vzMps', series: [{ value: r => r.vertVelMs, color: MEASURED }] },
  { label: 'Acceleration', unit: 'm/s²', planned: 'accMps2', series: [{ value: r => r.accelMag, color: MEASURED }] },
  { label: 'Rotation', unit: '°/s', series: [{ value: r => Math.hypot(r.gx, r.gy, r.gz), color: '--c1' }] },
  { label: 'Air pressure', unit: 'Pa', series: [{ value: r => r.pressurePa, color: '--c2' }] },
  { label: 'Temperature', unit: '°C', series: [
    { value: r => r.tempBmpC, color: '--c2', name: 'air' },
    { value: r => r.tempImuC, color: '--c3', name: 'motion sensor' },
    { value: r => r.tempMcuC, color: '--ink-2', name: 'processor' }
  ] }
];

export function createCharts({ onSeek }) {
  const wrap = el('fv-charts');
  const tooltip = Object.assign(document.createElement('div'), { className: 'fv-chart-tooltip', hidden: true });
  document.body.append(tooltip);
  let flight = null, plan = null;

  const legend = (series, planned) => [
    ...(planned ? [['--ok', 'measured'], ['--gold', 'planned', true]] : []),
    ...series.filter(line => line.name).map(line => [line.color, line.name])
  ].map(([color, name, dashed]) => `<i class="${dashed ? 'dashed' : ''}" style="color:var(${color})"></i>${escapeHtml(name)}`).join('');

  function showTooltip(canvas, chart, event) {
    const box = canvas.getBoundingClientRect();
    const ms = clamp((event.clientX - box.left) / box.width, 0, 1) * flight.durationMs;
    const record = flight.recordAt(ms);
    if (!record) return;
    const values = chart.series.map(({ value, name = '' }) => {
      const y = value(record, flight);
      return `${escapeHtml(name)} <b>${hasReading(y) ? y.toFixed(2) : '—'}</b>`;
    });
    tooltip.innerHTML = `${formatPosition(ms)} · ${values.join(' · ')}`;
    tooltip.style.left = `${event.clientX}px`;
    tooltip.style.top = `${box.top}px`;
    tooltip.hidden = false;
  }

  function render() {
    if (!flight) return;
    const { records } = flight.telemetry;
    if (!records.length) {
      wrap.innerHTML = '<div class="fv-event-empty">No telemetry in this flight</div>';
      return;
    }
    const aligned = plan && flight.zeroMs != null;
    wrap.innerHTML = CHARTS.map(chart => `<div class="fv-chart">
      <div class="fv-chart-head"><span>${chart.label} (${chart.unit})</span><span class="fv-legend">${legend(chart.series, aligned && chart.planned && plan.curve?.[chart.planned])}</span></div>
      <div class="fv-chart-area"><canvas></canvas><div class="fv-chart-playhead"></div></div></div>`).join('');
    wrap.querySelectorAll('canvas').forEach((canvas, i) => {
      const chart = CHARTS[i];
      const series = chart.series.map(({ value, color }) => ({
        color, points: records.map(r => ({ x: flight.toMs(r.monoUs), y: value(r, flight) }))
      }));
      if (aligned && chart.planned) series.unshift({ color: '--gold', dashed: true, points: plannedPoints(plan, chart.planned, flight.zeroMs) });
      drawLineChart(canvas, { series, xMin: 0, xMax: Math.max(1, flight.durationMs), maxGap: MAX_GAP_MS });
      canvas.addEventListener('click', event => onSeek(event.offsetX / canvas.clientWidth * flight.durationMs));
      canvas.addEventListener('mousemove', event => showTooltip(canvas, chart, event));
      canvas.addEventListener('mouseleave', () => { tooltip.hidden = true; });
    });
  }

  return {
    render,
    show(nextFlight, nextPlan) { flight = nextFlight; plan = nextPlan; render(); },
    movePlayhead(share) { for (const line of wrap.querySelectorAll('.fv-chart-playhead')) line.style.left = `${share * 100}%`; }
  };
}
