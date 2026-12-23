// Broadcast overlay of the launch camera.
import { COLORS, drawBrand, drawCorners, drawScrims, drawText, drawTiles } from '../lib/broadcast.js';
import { formatClock, formatTenths } from '../lib/format.js';
import { clamp, compassPoint } from '../lib/math.js';

function launchState({ phase, leftMs, status, linked }) {
  if (phase === 'flight') return ['LIFTOFF', COLORS.green];
  if (phase === 'counting') return leftMs > 0 ? ['COUNTDOWN', COLORS.amber] : ['IGNITION', COLORS.green];
  if (phase === 'held') return ['ON HOLD', COLORS.amber];
  if (!linked) return ['NO DATA', COLORS.amber];
  if (status.locked) return ['LOCKED', COLORS.red];
  return status.armed ? ['ARMED', COLORS.amber] : ['SAFE', COLORS.green];
}

function drawCountdown(ctx, w, h, pad, u, { phase, leftMs, elapsedMs, totalMs }) {
  const r = Math.round(130 * u);
  const x = w - pad - r - Math.round(18 * u), y = h - pad - Math.round(100 * u) - r;
  const flying = phase === 'flight', held = phase === 'held';
  const color = flying ? COLORS.green : held ? COLORS.amber : leftMs > 10000 ? COLORS.ink : leftMs > 3000 ? COLORS.amber : COLORS.red;
  ctx.fillStyle = 'rgba(10,15,12,.55)';
  ctx.beginPath(); ctx.arc(x, y, r + Math.round(14 * u), 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = Math.max(3, 7 * u);
  ctx.strokeStyle = 'rgba(234,194,114,.15)';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  const share = flying ? 1 : clamp(leftMs / totalMs, 0, 1);
  ctx.beginPath(); ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2); ctx.stroke();
  ctx.lineCap = 'butt';

  const [text, size, label] = flying ? [`T+${formatTenths(elapsedMs)}`, 72, 'SINCE IGNITION']
    : leftMs > 0 ? [`T-${formatTenths(leftMs)}`, 72, held ? 'ON HOLD' : 'LIVE COUNTDOWN'] : ['IGNITION', 56, ''];
  // The text has to fit inside the ring.
  drawText(ctx, text, x, y + Math.round(18 * u), { weight: 900, size: size * 0.75 * u, color: '#fff', align: 'center' });
  if (label) drawText(ctx, label, x, y + r + Math.round(40 * u), { size: 17 * u, color: COLORS.gold, align: 'center' });
}

/**
 * state: { title, site, mission, recordingSeconds (null when idle), clock { phase, leftMs, elapsedMs, totalMs },
 *          status, linked, microphone, offsetMs, weather, model }, weather and model may be null.
 * greenScreen leaves out the dark bands, they would spoil the key colour.
 */
export function drawCameraOverlay(ctx, w, h, state, { greenScreen = false } = {}) {
  const u = w / 1920, pad = Math.round(60 * u);
  const { title, mission, site, recordingSeconds, clock, weather, model } = state;
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  if (!greenScreen) drawScrims(ctx, w, h);
  drawCorners(ctx, w, h, pad, u);
  drawBrand(ctx, pad, u, `${title ? `${title.toUpperCase()} · ` : ''}${mission} / ${site}`);

  drawText(ctx, new Date().toLocaleTimeString(), w - pad, pad + Math.round(24 * u), { size: 24 * u, align: 'right' });
  const recording = recordingSeconds != null;
  const label = recording ? `REC ${formatClock(recordingSeconds)}` : 'STANDBY';
  drawText(ctx, label, w - pad, pad + Math.round(54 * u), { weight: 800, size: 22 * u, color: recording ? COLORS.red : COLORS.gold, align: 'right' });
  if (recording) {
    ctx.fillStyle = Math.floor(Date.now() / 500) % 2 ? 'rgba(232,112,90,.25)' : COLORS.red;
    ctx.beginPath();
    ctx.arc(w - pad - ctx.measureText(label).width - Math.round(16 * u), pad + Math.round(46 * u), Math.round(7 * u), 0, Math.PI * 2);
    ctx.fill();
  }

  if (clock.phase !== 'idle') drawCountdown(ctx, w, h, pad, u, clock);

  const tiles = [
    ['LAUNCH STATE', ...launchState({ ...clock, status: state.status, linked: state.linked })],
    ['AUDIO', state.microphone ? 'MIC ON' : 'MIC OFF', state.microphone ? COLORS.ink : COLORS.amber]
  ];
  if (weather) {
    tiles.push(['WIND', `${Math.round(weather.wind_speed_10m)} km/h ${compassPoint(weather.wind_direction_10m)}`, COLORS.gold]);
    tiles.push(['TEMP', `${Math.round(weather.temperature_2m)}°C`, COLORS.ink]);
  }
  if (model) tiles.push(['TARGET APOGEE', `${Math.round(model.apogeeM)} m`, COLORS.gold]);
  if (state.offsetMs) tiles.push(['SYNC', `${state.offsetMs} ms`, COLORS.gold]);
  drawTiles(ctx, h, pad, u, tiles);
  ctx.restore();
}
