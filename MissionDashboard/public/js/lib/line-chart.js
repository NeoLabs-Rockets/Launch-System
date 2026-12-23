// Line chart on a canvas, used for live data and for replays.
import { cssColor } from './dom.js';
import { minOf, maxOf } from './math.js';

const usable = value => Number.isFinite(value) && value > -900; // the sensors send -999 for "no reading"

/**
 * Cuts points into the stretches that are drawn as one line. A pause longer than
 * maxGap, or a missing value, stays an open gap instead of an invented straight line.
 */
export function splitAtGaps(points, maxGap = Infinity) {
  const stretches = [];
  let current = null, lastX = 0;
  for (const point of points) {
    if (!usable(point.y)) { current = null; continue; }
    if (!current || point.x - lastX > maxGap) stretches.push(current = []);
    current.push(point);
    lastX = point.x;
  }
  return stretches;
}

/**
 * series: [{ points: [{ x, y }], color: '--token', dashed }], limit: a y value to mark.
 * Returns the scale that was used, or null when there was nothing to draw.
 */
export function drawLineChart(canvas, { series, xMin, xMax, maxGap, limit = null, minSpan = 0 }) {
  const { width, height } = canvas.getBoundingClientRect();
  const w = Math.max(1, width), h = Math.max(1, height), density = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * density);
  canvas.height = Math.round(h * density);
  const ctx = canvas.getContext('2d');
  ctx.scale(density, density);

  const lines = series.map(item => ({
    ...item, stretches: splitAtGaps(item.points.filter(p => p.x >= xMin && p.x <= xMax), item.dashed ? Infinity : maxGap)
  }));
  const values = lines.flatMap(line => line.stretches.flat()).map(p => p.y);
  if (!values.length) return null;
  if (limit != null) values.push(limit);
  let yMin = minOf(values), yMax = maxOf(values);
  const missing = Math.max(yMin === yMax ? 2 : 0, minSpan - (yMax - yMin));
  yMin -= missing / 2; yMax += missing / 2;
  const margin = (yMax - yMin) * 0.1;
  yMin -= margin; yMax += margin;
  const X = x => (x - xMin) / (xMax - xMin) * w;
  const Y = y => h - (y - yMin) / (yMax - yMin) * h;

  const rule = (y, color, dash = []) => {
    ctx.strokeStyle = cssColor(color); ctx.lineWidth = 1; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(0, Y(y)); ctx.lineTo(w, Y(y)); ctx.stroke();
  };
  if (yMin < 0 && yMax > 0) rule(0, '--line-2');
  if (limit != null) rule(limit, '--bad', [4, 4]);

  for (const { stretches, color, dashed } of lines) {
    ctx.strokeStyle = ctx.fillStyle = cssColor(color);
    ctx.lineWidth = 1.5;
    ctx.setLineDash(dashed ? [6, 5] : []);
    for (const stretch of stretches) {
      ctx.beginPath();
      // A single sample between two gaps has no line, so it gets a dot.
      if (stretch.length === 1) { ctx.arc(X(stretch[0].x), Y(stretch[0].y), 1.5, 0, Math.PI * 2); ctx.fill(); continue; }
      stretch.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
      ctx.stroke();
    }
  }
  // Highest and lowest measured value, so the curve has a scale.
  const digits = yMax - yMin < 10 ? 1 : 0;
  ctx.fillStyle = cssColor('--ink-3');
  ctx.font = `11px ${cssColor('--mono')}`;
  ctx.strokeStyle = getComputedStyle(canvas).backgroundColor; // keeps the text readable on a curve
  ctx.lineWidth = 4;
  ctx.setLineDash([]);
  for (const [value, y] of [[yMax - margin, 14], [yMin + margin, h - 6]]) {
    const label = value.toFixed(digits).replace(/^-(0(\.0)?)$/, '$1'); // no "-0"
    ctx.strokeText(label, 6, y);
    ctx.fillText(label, 6, y);
  }
  return { xMin, xMax, yMin, yMax };
}
