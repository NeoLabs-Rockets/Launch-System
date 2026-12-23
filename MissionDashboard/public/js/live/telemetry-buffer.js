// The last minutes of live values, for the charts.
const KEEP_MS = 10 * 60000;

export class TelemetryBuffer {
  constructor(columns) {
    this.columns = Object.fromEntries(columns.map(name => [name, []]));
  }

  /** Values that are missing or not a number leave a gap. */
  add(values, at = Date.now()) {
    for (const [name, points] of Object.entries(this.columns)) {
      const y = values[name] == null ? NaN : Number(values[name]);
      if (!Number.isFinite(y)) continue;
      points.push({ x: at, y });
      if (points[0].x < at - KEEP_MS * 1.2) points.splice(0, points.findIndex(point => point.x >= at - KEEP_MS));
    }
  }

  points(name) { return this.columns[name]; }

  /** Last value, or null when it is older than maxAgeMs. */
  latest(name, maxAgeMs, now = Date.now()) {
    const last = this.columns[name].at(-1);
    return last && now - last.x <= maxAgeMs ? last.y : null;
  }

  /** Value at a moment: the last one before it, or the first one after it. */
  valueAt(name, at) {
    const points = this.columns[name];
    return (points.findLast(point => point.x <= at) ?? points[0])?.y ?? null;
  }
}
