// Keeps the screen on while the controller is armed. A sleeping device sends no heartbeat.
export function createWakeLock({ needed, onChange }) {
  const supported = !!navigator.wakeLock?.request;
  let lock = null, pending = false, requested = false, failed = false;

  async function sync() {
    const wanted = (requested || needed()) && document.visibilityState === 'visible';
    if (!wanted) { lock?.release().catch(() => {}); lock = null; return; }
    if (lock || pending || !supported) return;
    pending = true;
    try {
      const fresh = await navigator.wakeLock.request('screen');
      lock = fresh;
      failed = false;
      fresh.addEventListener('release', () => { if (lock === fresh) lock = null; onChange(); });
    } catch {
      failed = true;
    }
    pending = false;
    onChange();
  }

  document.addEventListener('visibilitychange', sync);
  return {
    sync,
    /** Holds the screen from the button press on, before the controller reports armed. */
    request() { requested = true; sync(); },
    release() { requested = false; sync(); },
    get active() { return !!lock; },
    get unavailable() { return !supported || failed; },
    get supported() { return supported; }
  };
}
