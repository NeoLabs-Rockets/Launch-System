// Picture with the facts of a launch, for sharing.
import { COLORS, font } from '../lib/broadcast.js';

const COLUMNS = 3, GAP_X = 420, GAP_Y = 200, START_Y = 580;

function glow(ctx, w, h, x, y, color) {
  const gradient = ctx.createRadialGradient(w * x, h * y, 0, w * x, h * y, w * 0.7);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
}

function write(ctx, text, x, y, { weight, size, color, spacing = 0 }) {
  ctx.letterSpacing = `${spacing}px`;
  ctx.font = font(weight, size);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** state: { title, mission, site, weather, model, temperatureC } */
export function drawStatsImage(canvas, { title, mission, site, weather, model, temperatureC }) {
  const { width: w, height: h } = canvas, ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0e1511';
  ctx.fillRect(0, 0, w, h);
  glow(ctx, w, h, 0.2, 0.3, 'rgba(225,176,82,.25)');
  glow(ctx, w, h, 0.8, 0.8, 'rgba(116,192,124,.1)');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  write(ctx, 'NEOLABS LAUNCH', w / 2, 140, { weight: 800, size: 36, color: COLORS.ink, spacing: 8 });
  write(ctx, (title || 'Launch report').toUpperCase(), w / 2, 260, { weight: 900, size: 110, color: '#fff' });
  write(ctx, `${mission} · ${site}`.toUpperCase(), w / 2, 360, { weight: 600, size: 32, color: COLORS.gold, spacing: 4 });
  ctx.strokeStyle = 'rgba(234,194,114,.3)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(w / 2 - 200, 420); ctx.lineTo(w / 2 + 200, 420); ctx.stroke();

  const stats = [
    weather && ['WEATHER', `${Math.round(weather.temperature_2m)} °C`],
    weather && ['WIND SPEED', `${Math.round(weather.wind_speed_10m)} km/h`],
    weather && ['CLOUD COVER', `${Math.round(weather.cloud_cover)} %`],
    ['TARGET APOGEE', `${Math.round(model.apogeeM)} m`],
    temperatureC != null && ['CONTROLLER', `${temperatureC.toFixed(1)} °C`],
    ['DATE', new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })]
  ].filter(Boolean);
  stats.forEach(([label, value], i) => {
    const row = Math.floor(i / COLUMNS), inRow = Math.min(COLUMNS, stats.length - row * COLUMNS);
    const x = w / 2 + (i % COLUMNS - (inRow - 1) / 2) * GAP_X, y = START_Y + row * GAP_Y;
    ctx.strokeStyle = 'rgba(224,240,224,.3)';
    ctx.lineWidth = 1.5;
    ctx.fillStyle = 'rgba(36,48,41,.5)';
    ctx.beginPath(); ctx.roundRect(x - 190, y - 75, 380, 150, 20); ctx.fill(); ctx.stroke();
    write(ctx, label, x, y - 24, { weight: 700, size: 18, color: COLORS.soft, spacing: 3 });
    write(ctx, value, x, y + 28, { weight: 800, size: 48, color: '#fff' });
  });
}
