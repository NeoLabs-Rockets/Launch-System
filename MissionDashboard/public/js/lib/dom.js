// Small DOM helpers shared by every view.
export const el = id => document.getElementById(id);

export function on(id, event, handler) { el(id)?.addEventListener(event, handler); }

export function setText(id, value) {
  const node = el(id);
  if (node) node.textContent = value;
}

export function setDisabled(id, disabled) {
  const node = el(id);
  if (node) node.disabled = !!disabled;
}

/** Turns each named class on or off: toggleClasses(node, { armed: true, linked: false }). */
export function toggleClasses(node, classes) {
  if (node) for (const [name, active] of Object.entries(classes)) node.classList.toggle(name, !!active);
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ENTITIES[char]);

/** Line icon from the sprite at the top of index.html. */
export const icon = name => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;

export const cssColor = token => getComputedStyle(document.documentElement).getPropertyValue(token).trim();

/** Status line used by the finder and the camera: coloured dot, title, detail. */
export function setBanner(bannerId, titleId, detailId, { title, detail, tone = 'warn' }) {
  const banner = el(bannerId);
  if (banner) banner.className = `net-banner ${tone}`;
  setText(titleId, title);
  setText(detailId, detail);
}

const shownNumbers = new WeakMap();

/** Counts a number up or down to its new value. */
export function animateNumber(id, value, { suffix = '' } = {}) {
  const node = el(id);
  if (!node) return;
  if (!Number.isFinite(value)) { node.textContent = '—'; return; }
  const from = shownNumbers.get(node) ?? 0;
  shownNumbers.set(node, value);
  if (from === value || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    node.textContent = value.toFixed(0) + suffix;
    return;
  }
  const duration = Math.min(900, 320 + Math.abs(value - from) * 4);
  const start = performance.now();
  requestAnimationFrame(function step(now) {
    if (shownNumbers.get(node) !== value) return; // a newer value took over
    const progress = Math.max(0, Math.min(1, (now - start) / duration));
    node.textContent = (from + (value - from) * (1 - (1 - progress) ** 3)).toFixed(0) + suffix;
    if (progress < 1) requestAnimationFrame(step);
  });
}
