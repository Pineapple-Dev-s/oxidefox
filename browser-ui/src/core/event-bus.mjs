// @ts-check
/**
 * event-bus.mjs
 *
 * A minimal, dependency-free pub/sub event bus. Used to fan out browser events
 * (console traps, network records, mutations) to the capability slots.
 */

/**
 * A typed-ish event bus. Listeners are stored per topic and invoked with the
 * payload. Errors in one listener never block the others.
 */
export class EventBus {
  constructor() {
    this._listeners = new Map();
  }

  /**
   * Subscribe to a topic.
   * @param {string} topic
   * @param {(payload: unknown) => void} listener
   * @returns {() => void} an unsubscribe function
   */
  on(topic, listener) {
    if (!this._listeners.has(topic)) {
      this._listeners.set(topic, new Set());
    }
    this._listeners.get(topic).add(listener);
    return () => this.off(topic, listener);
  }

  /**
   * Unsubscribe a listener.
   * @param {string} topic
   * @param {(payload: unknown) => void} listener
   */
  off(topic, listener) {
    this._listeners.get(topic)?.delete(listener);
  }

  /**
   * Emit an event. Listener exceptions are swallowed and reported via the
   * optional `onError` hook so one bad slot cannot break the pipeline.
   * @param {string} topic
   * @param {unknown} payload
   */
  emit(topic, payload) {
    const listeners = this._listeners.get(topic);
    if (!listeners) return;
    for (const listener of listeners) {
      try {
        listener(payload);
      } catch (err) {
        if (this._onError) this._onError(err, topic);
      }
    }
  }

  /**
   * Set a global error hook for listener exceptions.
   * @param {(err: Error, topic: string) => void} fn
   */
  setErrorHandler(fn) {
    this._onError = fn;
  }

  /** Number of topics currently subscribed. */
  get size() {
    return this._listeners.size;
  }
}

/** Shared singleton bus for the HUD. */
export const bus = new EventBus();
