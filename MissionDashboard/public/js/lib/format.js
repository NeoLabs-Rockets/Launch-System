export const pad = number => String(number).padStart(2, '0');

export const formatTime = date => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return `${hours}h ${minutes}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

export function formatAge(timestamp, now = Date.now()) {
  if (!timestamp) return 'data';
  const minutes = Math.max(0, Math.round((now - new Date(timestamp).getTime()) / 60000));
  if (minutes < 1) return `at ${formatTime(timestamp)}`;
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

export function formatBytes(bytes) {
  const count = Number(bytes) || 0;
  if (count < 1024) return `${count} B`;
  return count < 1024 * 1024 ? `${(count / 1024).toFixed(1)} KB` : `${(count / 1024 / 1024).toFixed(2)} MB`;
}

/** 125 → 02:05 */
export const formatClock = totalSeconds => `${pad(Math.floor(totalSeconds / 60))}:${pad(Math.floor(totalSeconds % 60))}`;

/** Milliseconds as 00:09.4, rounded up so a countdown never shows less than is left. */
export function formatTenths(ms) {
  const tenths = Math.ceil(Math.max(0, ms) / 100);
  return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor((tenths % 600) / 10))}.${tenths % 10}`;
}

/** Milliseconds as 1:05.25, for positions in a recording. */
export function formatPosition(ms) {
  const hundredths = Number.isFinite(ms) ? Math.max(0, Math.round(ms / 10)) : 0;
  return `${Math.floor(hundredths / 6000)}:${pad(Math.floor((hundredths % 6000) / 100))}.${pad(hundredths % 100)}`;
}

export const fileStamp = () => new Date().toISOString().replace(/[:.]/g, '-');
