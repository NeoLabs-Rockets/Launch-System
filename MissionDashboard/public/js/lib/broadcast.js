/*
  Building blocks of the broadcast overlay. The camera and the replay both draw it,
  so both videos look alike. Sizes are designed for 1920 px width; u is the scale.
*/
import { clamp } from './math.js';

export const COLORS = {
  ink: '#ecefe5', soft: '#aeb7a6', gold: '#eac272', amber: '#e1b052', green: '#74c07c', red: '#e8705a', back: '#0a0f0c'
};

export const font = (weight, size) => `${weight} ${Math.round(size)}px "Inter Variable", system-ui, sans-serif`;

export function drawText(ctx, text, x, y, { weight = 700, size, color = COLORS.ink, align = 'left' }) {
  ctx.textAlign = align;
  ctx.font = font(weight, size);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** Dark bands behind the text, so it stays readable on a bright sky. */
export function drawScrims(ctx, w, h) {
  const band = (top, height, from, to) => {
    const gradient = ctx.createLinearGradient(0, top, 0, top + height);
    gradient.addColorStop(0, `rgba(10,15,12,${from})`);
    gradient.addColorStop(1, `rgba(10,15,12,${to})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, top, w, height);
  };
  band(0, h * 0.22, 0.72, 0);
  band(h * 0.74, h * 0.26, 0, 0.82);
}

export function drawCorners(ctx, w, h, pad, u) {
  const length = Math.round(46 * u), offset = Math.round(pad * 0.55);
  ctx.strokeStyle = 'rgba(234,194,114,.55)';
  ctx.lineWidth = Math.max(1.5, 2.4 * u);
  for (const [x, dx] of [[offset, 1], [w - offset, -1]]) {
    for (const [y, dy] of [[offset, 1], [h - offset, -1]]) {
      ctx.beginPath();
      ctx.moveTo(x, y + dy * length); ctx.lineTo(x, y); ctx.lineTo(x + dx * length, y);
      ctx.stroke();
    }
  }
}

export function drawBrand(ctx, pad, u, subtitle) {
  drawText(ctx, 'NEOLABS LAUNCH', pad, pad + Math.round(26 * u), { weight: 800, size: 34 * u });
  drawText(ctx, subtitle, pad, pad + Math.round(54 * u), { weight: 600, size: 20 * u, color: COLORS.gold });
}

/** Row of label and value pairs along the bottom: [[label, value, color], …]. */
export function drawTiles(ctx, h, pad, u, tiles) {
  const baseline = h - pad - Math.round(8 * u);
  let x = pad;
  for (const [label, value, color] of tiles) {
    drawText(ctx, label, x, baseline - Math.round(26 * u), { size: 15 * u, color: COLORS.soft });
    const labelWidth = ctx.measureText(label).width;
    drawText(ctx, value, x, baseline, { weight: 900, size: 24 * u, color });
    x += Math.max(ctx.measureText(value).width, labelWidth) + Math.round(34 * u);
  }
}

export function drawDialBack(ctx, x, y, radius) {
  ctx.beginPath(); ctx.arc(x, y, radius * 1.14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10,15,12,.6)'; ctx.fill();
  ctx.lineWidth = Math.max(1, radius * 0.02); ctx.strokeStyle = 'rgba(234,194,114,.25)'; ctx.stroke();
}

/** Round gauge that is open at the bottom. glyph is a small mark such as an up arrow. */
export function drawGauge(ctx, x, y, radius, { value, max, unit, label, color, glyph, glyphColor }) {
  const start = Math.PI * 0.75, end = Math.PI * 2.25;
  drawDialBack(ctx, x, y, radius);
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2.5, radius * 0.11);
  ctx.strokeStyle = 'rgba(234,194,114,.16)';
  ctx.beginPath(); ctx.arc(x, y, radius, start, end); ctx.stroke();
  if (value != null) {
    const angle = start + clamp(value / max, 0, 1) * (end - start);
    ctx.strokeStyle = color;
    ctx.beginPath(); ctx.arc(x, y, radius, start, angle); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, Math.max(2, radius * 0.06), 0, Math.PI * 2); ctx.fill();
  }
  ctx.lineCap = 'butt';
  const center = { align: 'center' };
  drawText(ctx, value != null ? value.toFixed(1) : '—', x, y + radius * 0.14, { ...center, weight: 800, size: radius * 0.42, color: '#fff' });
  if (glyph) drawText(ctx, glyph, x + radius * 0.58, y - radius * 0.18, { ...center, weight: 800, size: radius * 0.32, color: glyphColor });
  drawText(ctx, unit, x, y + radius * 0.42, { ...center, size: radius * 0.19, color: COLORS.gold });
  drawText(ctx, label, x, y + radius * 1.34, { ...center, size: radius * 0.18, color: COLORS.soft });
}
