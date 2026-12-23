/** Limits a number to a range. Anything that is not a number becomes the minimum. */
export const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));

/** Like clamp for raw input: text is converted, unusable input becomes the fallback. */
export function clampInput(value, min, max, fallback) {
  const number = value === '' || value == null ? NaN : Number(value);
  return Number.isFinite(number) ? clamp(number, min, max) : fallback;
}

export const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Sum of the usable numbers, or null when there are none. */
export function sumFinite(values) {
  const finite = values.filter(value => value != null).map(Number).filter(Number.isFinite);
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) : null;
}

// Loops instead of Math.min(...values): a flight has too many samples to spread.
export function minOf(items, pick = x => x) {
  let result = Infinity;
  for (const item of items) result = Math.min(result, pick(item));
  return result;
}
export function maxOf(items, pick = x => x) {
  let result = -Infinity;
  for (const item of items) result = Math.max(result, pick(item));
  return result;
}

/** Index of the last item whose key is not above the target. The first one if all are above, -1 if empty. */
export function indexAtOrBefore(sorted, target, key) {
  let low = 0, high = sorted.length - 1, found = sorted.length ? 0 : -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (sorted[middle][key] <= target) { found = middle; low = middle + 1; } else high = middle - 1;
  }
  return found;
}

/** Distance between two coordinates in kilometres. */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compassPoint = degrees => COMPASS[Math.round((degrees || 0) / 22.5) % 16];
