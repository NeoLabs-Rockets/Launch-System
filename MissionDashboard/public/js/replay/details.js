// Facts, events and problems of a recorded flight.
import { escapeHtml } from '../lib/dom.js';
import { formatPosition } from '../lib/format.js';
import { maxOf } from '../lib/math.js';

const MARKED_EVENTS = new Set(['LIFTOFF', 'APOGEE', 'LANDING', 'ABORT', 'STORAGE_FAULT', 'CAMERA_FAULT', 'SENSOR_FAULT']);

async function cameraResolution({ video, metadata }) {
  const expected = metadata?.camera_settings;
  if (!expected || !video.frames.length) return null;
  const bitmap = await createImageBitmap(video.frames[0].blob).catch(() => null);
  if (!bitmap) return null;
  const { width, height } = bitmap;
  bitmap.close();
  return width === expected.w && height === expected.h
    ? ['Picture size', `${width} × ${height}`]
    : ['Picture size', `${width} × ${height}, but ${expected.w} × ${expected.h} was set`, 'bad'];
}

/** [label, value, tone] for each fact. */
function facts(flight, plan) {
  const { metadata: m, video, telemetry, events } = flight;
  const rows = [['Flight', flight.name], ['Length', formatPosition(flight.durationMs)]];
  const add = (condition, ...row) => { if (condition) rows.push(row); };
  if (telemetry.records.length) {
    const highest = maxOf(telemetry.records, r => r.altitudeM) - flight.groundM;
    const planned = plan?.curve ? maxOf(plan.curve.altM) : null;
    rows.push(['Highest altitude', `${highest.toFixed(1)} m${planned ? `, planned ${planned.toFixed(1)} m` : ''}`]);
    rows.push(['Top vertical speed', `${(maxOf(telemetry.records, r => Math.abs(r.vertVelMs)) * 3.6).toFixed(0)} km/h`]);
  }
  add(m?.unreadable, 'Flight information', 'metadata.json is damaged', 'bad');
  add(m?.incomplete, 'Recording', 'Not closed properly', 'warn');
  add(m?.firmware_version, 'Firmware', m?.firmware_version);
  add(m?.board, 'Board', m?.board);
  if (video.frames.length) {
    const seconds = (video.frames.at(-1).monoUs - video.frames[0].monoUs) / 1e6;
    rows.push(['Video', `${video.frames.length} pictures${seconds > 0 ? `, ${((video.frames.length - 1) / seconds).toFixed(1)} per second` : ''}`]);
    add(video.corrupt, 'Damaged pictures', video.corrupt, 'bad');
    add(video.truncated, 'Video file', 'Cut off at the end', 'warn');
  } else rows.push(['Video', 'Not in this flight', 'warn']);
  if (telemetry.records.length) {
    rows.push(['Measurements', telemetry.records.length]);
    add(telemetry.crcErrors, 'Damaged measurements', telemetry.crcErrors, 'bad');
    add(telemetry.resyncs, 'Damaged sections', telemetry.resyncs, 'bad');
  } else rows.push(['Measurements', 'Not in this flight', 'warn']);
  add(flight.badLines, 'Event list', `${flight.badLines} unreadable lines`, 'warn');
  const outside = events.filter(e => { const ms = flight.toMs(e.mono_us || 0); return ms < -1000 || ms > flight.durationMs + 1000; }).length;
  add(outside, 'Events outside the recording', outside);
  return rows;
}

export async function renderFacts(node, flight, plan) {
  const rows = facts(flight, plan);
  const resolution = await cameraResolution(flight);
  if (resolution) rows.push(resolution);
  node.innerHTML = rows.map(([label, value, tone]) =>
    `<div><span>${escapeHtml(label)}</span><strong class="${tone ? `fv-sum-${tone}` : ''}">${escapeHtml(value)}</strong></div>`).join('');
}

export function renderEvents(node, flight, onSeek) {
  // Commands such as pings make up most of the list and say nothing about the flight.
  const visible = flight.events.filter(event => event.type !== 'COMMAND');
  node.innerHTML = visible.length ? '' : '<div class="fv-event-empty">No events in this flight</div>';
  for (const event of visible) {
    const ms = flight.toMs(event.mono_us || 0);
    const detail = event.msg && event.msg !== event.type ? event.msg : event.detail || event.cause || '';
    const row = document.createElement('div');
    row.className = `fv-event ${String(event.type || '').toLowerCase().replace(/[^a-z]+/g, '-')}`;
    row.innerHTML = `<span class="fv-ev-t">${ms < 0 ? '-' : ''}${formatPosition(Math.abs(ms))}</span><span class="fv-ev-type">${escapeHtml(event.type || 'EVENT')}</span>
      ${detail ? `<div class="fv-ev-detail">${escapeHtml(detail)}</div>` : ''}`;
    row.addEventListener('click', () => onSeek(ms));
    node.append(row);
  }
}

export function renderMarkers(node, flight) {
  node.replaceChildren(...flight.events.filter(event => MARKED_EVENTS.has(event.type)).flatMap(event => {
    const ms = flight.toMs(event.mono_us || 0);
    if (ms < 0 || ms > flight.durationMs || !flight.durationMs) return [];
    const mark = document.createElement('div');
    mark.className = `fv-scrub-event ${{ LIFTOFF: 'liftoff', LANDING: 'landed' }[event.type] || ''}`;
    mark.style.left = `${ms / flight.durationMs * 100}%`;
    mark.title = `${event.type} at ${formatPosition(ms)}`;
    return [mark];
  }));
}
