/*
  Plays a flight: keeps the clock and draws the video frame that belongs to it.
  Events: 'time' after every move, 'state' when it starts or stops.
*/
import { Emitter } from '../lib/emitter.js';
import { clamp } from '../lib/math.js';
import { drawFlightOverlay } from './overlay.js';

const CACHED_FRAMES = 24;

export class Player extends Emitter {
  #frames = new Map(); // decoded frames, oldest first
  #shown = -1;
  #lastTick = null;

  constructor(canvas) {
    super();
    Object.assign(this, { canvas, flight: null, ms: 0, playing: false, rate: 1, overlay: false });
    document.addEventListener('visibilitychange', () => { this.#lastTick = null; });
  }

  load(flight) {
    this.pause();
    for (const bitmap of this.#frames.values()) bitmap.close();
    this.#frames.clear();
    this.#shown = -1;
    this.flight = flight;
    this.seek(0);
  }

  seek(ms) {
    if (!this.flight) return;
    this.ms = clamp(ms, 0, this.flight.durationMs);
    this.#showFrame();
    this.emit('time');
  }

  play() {
    if (!this.flight || this.playing) return;
    if (this.ms >= this.flight.durationMs) this.ms = 0;
    this.playing = true;
    this.#lastTick = null;
    this.emit('state');
    requestAnimationFrame(now => this.#tick(now));
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.emit('state');
  }

  toggle() { if (this.playing) this.pause(); else this.play(); }

  step(direction) {
    const { frames } = this.flight?.video ?? { frames: [] };
    if (!frames.length) return;
    this.pause();
    this.seek(this.flight.toMs(frames[clamp(this.#shown + direction, 0, frames.length - 1)].monoUs));
  }

  setOverlay(on) {
    this.overlay = on;
    this.#shown = -1;
    this.#showFrame();
  }

  #tick(now) {
    if (!this.playing) return;
    // A tab in the background gets no ticks. The limit keeps it from jumping afterwards.
    if (this.#lastTick != null) this.ms += Math.min(250, now - this.#lastTick) * this.rate;
    this.#lastTick = now;
    const ended = this.ms >= this.flight.durationMs;
    this.seek(this.ms);
    if (ended) this.pause();
    else requestAnimationFrame(next => this.#tick(next));
  }

  async #showFrame() {
    const { flight } = this;
    const index = flight?.frameIndexAt(this.ms) ?? -1;
    if (index < 0 || index === this.#shown) return;
    this.#shown = index;
    const frame = flight.video.frames[index];
    const bitmap = await this.#decode(index, frame.blob);
    // Another frame or flight may have been chosen while this one was decoded.
    if (!bitmap || this.flight !== flight || this.#shown !== index) return;
    const { canvas } = this;
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    if (this.overlay) drawFlightOverlay(ctx, canvas.width, canvas.height, flight, flight.toMs(frame.monoUs));
  }

  async #decode(index, blob) {
    if (this.#frames.has(index)) return this.#frames.get(index);
    const { flight } = this;
    const bitmap = await createImageBitmap(blob).catch(() => null);
    if (!bitmap || this.flight !== flight) return null;
    this.#frames.set(index, bitmap);
    if (this.#frames.size > CACHED_FRAMES) {
      const [oldest, old] = this.#frames.entries().next().value;
      this.#frames.delete(oldest);
      old.close();
    }
    return bitmap;
  }
}
