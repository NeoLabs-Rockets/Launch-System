// JSON in the browser's storage: 'localStorage' or 'sessionStorage'. It can be full or
// blocked, and then even naming it throws, so it is looked up inside the try.
export function readJson(key, storage = 'localStorage') {
  try { return JSON.parse(globalThis[storage].getItem(key)); } catch { return null; }
}
export function writeJson(key, value, storage = 'localStorage') {
  try { globalThis[storage].setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
export function removeKey(key, storage = 'localStorage') {
  try { globalThis[storage].removeItem(key); } catch { /* nothing stored */ }
}
export const openChannel = name => typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(name);
