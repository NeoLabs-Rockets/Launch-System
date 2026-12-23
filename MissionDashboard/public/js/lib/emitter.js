/** Named events. A failing listener never stops the others. */
export class Emitter {
  #listeners = new Map();

  /** Returns a function that removes the listener. */
  on(event, listener) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set());
    this.#listeners.get(event).add(listener);
    return () => this.#listeners.get(event).delete(listener);
  }

  emit(event, detail) {
    for (const listener of this.#listeners.get(event) || []) {
      try { listener(detail); } catch (error) { console.error(`[${event}] listener failed:`, error); }
    }
  }
}
