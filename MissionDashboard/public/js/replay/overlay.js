// Broadcast overlay for a replay. The preview and the exported video use the same drawing.
import { COLORS, drawBrand, drawCorners, drawDialBack, drawGauge, drawScrims, drawText, drawTiles } from '../lib/broadcast.js';
import { formatPosition } from '../lib/format.js';
import { hasReading } from './flight.js';
import { FLIGHT_PHASES, MISSION_STATES } from './parsers.js';

const PHASE_COLOR = { LIFTOFF: COLORS.red, POWERED_ASCENT: COLORS.red, IMPACT: COLORS.red, LANDED: COLORS.green,
  COAST: COLORS.amber, APOGEE: COLORS.amber, DESCENT: COLORS.amber };
const MAX_TILT = 45;

/** Rings with a mark at the direction and size of the lean. */
function drawTilt(ctx, x, y, radius, tilt) {
  drawDialBack(ctx, x, y, radius);
  ctx.strokeStyle = 'rgba(234,194,114,.16)';
  ctx.lineWidth = Math.max(1, radius * 0.02);
  for (const share of [0.34, 0.67, 1]) { ctx.beginPath(); ctx.arc(x, y, radius * share, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath();
  ctx.moveTo(x - radius, y); ctx.lineTo(x + radius, y);
  ctx.moveTo(x, y - radius); ctx.lineTo(x, y + radius);
  ctx.stroke();
  if (tilt) {
    const reach = radius * Math.min(1, tilt.degrees / MAX_TILT);
    const tipX = x + Math.cos(tilt.direction) * reach, tipY = y + Math.sin(tilt.direction) * reach;
    ctx.strokeStyle = ctx.fillStyle = tilt.degrees > 30 ? COLORS.red : tilt.degrees > 12 ? COLORS.amber : COLORS.green;
    ctx.lineWidth = Math.max(1.5, radius * 0.045);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tipX, tipY); ctx.stroke();
    ctx.beginPath(); ctx.arc(tipX, tipY, Math.max(2.5, radius * 0.08), 0, Math.PI * 2); ctx.fill();
  }
  drawText(ctx, tilt ? `${tilt.degrees.toFixed(0)}°` : '—', x, y + radius * 0.14, { weight: 800, size: radius * 0.34, color: '#fff', align: 'center' });
  drawText(ctx, 'TILT', x, y + radius * 1.34, { size: radius * 0.18, color: COLORS.soft, align: 'center' });
}

export function drawFlightOverlay(ctx, w, h, flight, ms) {
  const u = w / 1920, pad = Math.round(60 * u);
  const record = flight.recordAt(ms);
  const phase = record ? FLIGHT_PHASES[record.flightPhase] ?? 'UNKNOWN' : 'NO DATA';
  const phaseColor = PHASE_COLOR[phase] || COLORS.gold;
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  drawScrims(ctx, w, h);
  drawCorners(ctx, w, h, pad, u);
  drawBrand(ctx, pad, u, `${flight.name.toUpperCase()} · REPLAY`);

  const relative = ms - (flight.zeroMs ?? 0);
  drawText(ctx, `T${relative < 0 ? '-' : '+'}${formatPosition(Math.abs(relative))}`, w - pad, pad + Math.round(24 * u), { size: 24 * u, align: 'right' });
  drawText(ctx, phase, w - pad, pad + Math.round(54 * u), { weight: 800, size: 22 * u, color: phaseColor, align: 'right' });

  const tiles = [['MISSION', record ? MISSION_STATES[record.missionState] ?? 'UNKNOWN' : 'NO DATA', phaseColor]];
  if (record) tiles.push(['ACCEL', `${record.accelMag.toFixed(2)} m/s²`, '#e8907a']);
  if (record && hasReading(record.tempBmpC)) tiles.push(['AIR', `${record.tempBmpC.toFixed(1)}°C`, COLORS.ink]);
  drawTiles(ctx, h, pad, u, tiles);

  const radius = h * 0.075, y = h - pad - radius * 1.7;
  const [speedX, altitudeX, tiltX] = [2, 1, 0].map(i => w - pad - radius - i * radius * 2.3);
  const rising = record?.vertVelMs > 0.5;
  drawGauge(ctx, speedX, y, radius, {
    value: record ? Math.abs(record.vertVelMs) * 3.6 : null, max: flight.maxSpeedKmh, unit: 'KM/H', label: 'SPEED (VERT)', color: COLORS.gold,
    ...(record && { glyph: rising ? '▲' : '▼', glyphColor: rising ? COLORS.green : COLORS.amber })
  });
  drawGauge(ctx, altitudeX, y, radius, {
    value: record ? record.altitudeM - flight.groundM : null, max: flight.maxAltitudeM, unit: 'M', label: 'ALTITUDE', color: COLORS.green
  });
  drawTilt(ctx, tiltX, y, radius, flight.tiltAt(record));
  ctx.restore();
}
