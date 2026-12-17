// @ts-check
/**
 * daemon-client.mjs
 *
 * The HUD's connection to the OxideFox Rust daemon: a self-healing WebSocket
 * JSON-RPC client with exponential back-off, per-call timeouts, latency
 * measurement, and an in-process fallback built on the UI slot registry so
 * the HUD keeps working (deterministically) while the daemon is down.
 */

/**
 * The UI slot registry, loaded on the first in-process call: it pulls in
 * the fifteen capability modules (about 450 KB of JavaScript), which the
 * background page would otherwise parse at every start while the daemon
 * answers instead (JS05).
 * @returns {Promise<typeof import("../core/slot-registry.mjs")>}
 */
const slots = () => import("../core/slot-registry.mjs");

/**
 * Reconnect delays in milliseconds; the last value repeats. A daemon that
 * stays away costs one failed connection every 30 s, not every 5 s (H13);
 * a call made meanwhile tries again at once (`call`).
 */
export const BACKOFF_MS = Object.freeze([250, 500, 1000, 2000, 5000, 10000, 30000]);

/** Per-call timeout in milliseconds. */
export const CALL_TIMEOUT_MS = 10000;

/**
 * JSON-RPC error codes, mirroring `crates/oxidefox-daemon/src/server.rs`.
 */
export const RPC_ERRORS = Object.freeze({ PARSE: -32700, NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL: -32603 });

/**
 * Answer a JSON-RPC call in-process, with the same methods and result shapes
 * as the daemon's `Server::dispatch`.
 * @param {string} method
 * @param {any} [params]
 * @returns {Promise<unknown>}
 */
export async function localDispatch(method, params = null) {
  if (method === "ping") return "pong";
  const { getCapability, describeAll, slotIds } = await slots();
  const slotOf = () => {
    const id = params && typeof params === "object" ? params.id : undefined;
    const cap = typeof id === "string" ? getCapability(id) : undefined;
    if (!cap) throw Object.assign(new Error("slot not found"), { code: RPC_ERRORS.NOT_FOUND });
    return cap;
  };
  switch (method) {
    case "health.status":
      return {
        daemon_up: false,
        port: null,
        capability_count: slotIds.length,
        memory_mb: 0,
        uptime_secs: 0,
        transports: ["in-process"],
      };
    case "capability.list":
      return describeAll();
    case "capability.describe":
      return slotOf().describe();
    case "capability.ping":
      return slotOf().ping();
    case "capability.execute":
      return await slotOf().executeSample(params ?? {});
    default:
      throw Object.assign(new Error(`unknown method '${method}'`), { code: RPC_ERRORS.NOT_FOUND });
  }
}

/**
 * @typedef {Object} DaemonStatus
 * @property {"connecting" | "online" | "offline"} state
 * @property {string} url
 * @property {number | null} latencyMs  Round trip of the last `ping`.
 * @property {number} reconnects
 * @property {string | null} lastError
 * @property {object | null} health     Last `health.status` result.
 */

/**
 * A resilient WebSocket JSON-RPC client.
 */
export class HudDaemon {
  /**
   * @param {{
   *   url: string,
   *   WebSocketImpl?: typeof WebSocket,
   *   fallback?: (method: string, params: unknown) => Promise<unknown>,
   *   onStatus?: (status: DaemonStatus) => void,
   *   timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout },
   *   now?: () => number,
   *   timeoutMs?: number,
   * }} options
   */
  constructor(options) {
    this.url = options.url;
    this._WebSocket = options.WebSocketImpl ?? globalThis.WebSocket;
    this._fallback = options.fallback ?? localDispatch;
    this._onStatus = options.onStatus ?? (() => {});
    this._timers = options.timers ?? { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };
    this._now = options.now ?? (() => globalThis.performance?.now() ?? Date.now());
    this._timeoutMs = options.timeoutMs ?? CALL_TIMEOUT_MS;
    this._ws = null;
    this._seq = 0;
    this._pending = new Map();
    this._attempt = 0;
    this._retryTimer = null;
    this._stopped = true;
    /** @type {DaemonStatus} */
    this.status = { state: "offline", url: this.url, latencyMs: null, reconnects: 0, lastError: null, health: null };
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch };
    try {
      this._onStatus(this.status);
    } catch {
      // Status listeners must never break the transport.
    }
  }

  /** Start connecting (and keep reconnecting until {@link stop}). */
  start() {
    if (!this._stopped) return;
    this._stopped = false;
    this._attempt = 0;
    this._connect();
  }

  /**
   * Waiting a long back-off: connect now instead (a call needs the daemon).
   * @returns {boolean} whether a new attempt started
   */
  poke() {
    if (this._stopped || this._retryTimer === null || this._attempt < 5) return false;
    this._timers.clearTimeout(this._retryTimer);
    this._retryTimer = null;
    this._setStatus({ reconnects: this.status.reconnects + 1 });
    this._connect();
    return true;
  }

  /** Close the socket and stop reconnecting. */
  stop() {
    this._stopped = true;
    if (this._retryTimer !== null) this._timers.clearTimeout(this._retryTimer);
    this._retryTimer = null;
    const ws = this._ws;
    this._ws = null;
    ws?.close();
    this._failPending("daemon client stopped");
    this._setStatus({ state: "offline" });
  }

  /**
   * Point the client at another URL (e.g. a new port from the settings).
   * @param {string} url
   */
  retarget(url) {
    this.url = url;
    this._setStatus({ url });
    if (!this._stopped) {
      this.stop();
      this.start();
    }
  }

  _connect() {
    if (this._stopped || typeof this._WebSocket !== "function") {
      if (typeof this._WebSocket !== "function") this._setStatus({ state: "offline", lastError: "WebSocket unavailable" });
      return;
    }
    this._setStatus({ state: "connecting" });
    let ws;
    try {
      ws = new this._WebSocket(this.url);
    } catch (err) {
      this._scheduleRetry(String(err?.message ?? err));
      return;
    }
    this._ws = ws;
    ws.onopen = () => {
      if (this._ws !== ws) return;
      this._attempt = 0;
      this._setStatus({ state: "online", lastError: null });
      this.refreshHealth().catch(() => {});
    };
    ws.onmessage = (event) => this._onMessage(event.data);
    ws.onerror = () => {
      // `onclose` follows and schedules the retry.
    };
    ws.onclose = () => {
      if (this._ws !== ws) return;
      this._ws = null;
      this._failPending("daemon connection closed");
      this._scheduleRetry("daemon unreachable");
    };
  }

  _scheduleRetry(reason) {
    this._setStatus({ state: "offline", lastError: reason, health: null, latencyMs: null });
    if (this._stopped) return;
    const delay = BACKOFF_MS[Math.min(this._attempt, BACKOFF_MS.length - 1)];
    this._attempt += 1;
    this._retryTimer = this._timers.setTimeout(() => {
      this._retryTimer = null;
      this._setStatus({ reconnects: this.status.reconnects + 1 });
      this._connect();
    }, delay);
  }

  _onMessage(data) {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    const pending = this._pending.get(msg?.id);
    if (!pending) return;
    this._pending.delete(msg.id);
    this._timers.clearTimeout(pending.timer);
    if (msg.error) pending.reject(Object.assign(new Error(msg.error.message ?? "daemon error"), { code: msg.error.code }));
    else pending.resolve(msg.result);
  }

  _failPending(reason) {
    for (const [, pending] of this._pending) {
      this._timers.clearTimeout(pending.timer);
      pending.reject(Object.assign(new Error(reason), { code: "ECONNRESET" }));
    }
    this._pending.clear();
  }

  /** @returns {boolean} */
  get online() {
    return this.status.state === "online" && this._ws !== null;
  }

  /**
   * Send one call over the socket (no fallback).
   * @param {string} method
   * @param {unknown} [params]
   * @returns {Promise<unknown>}
   */
  remote(method, params = null) {
    if (!this.online) return Promise.reject(Object.assign(new Error("daemon offline"), { code: "EOFFLINE" }));
    const id = ++this._seq;
    return new Promise((resolve, reject) => {
      const timer = this._timers.setTimeout(() => {
        this._pending.delete(id);
        reject(Object.assign(new Error(`daemon call '${method}' timed out`), { code: "ETIMEDOUT" }));
      }, this._timeoutMs);
      this._pending.set(id, { resolve, reject, timer });
      try {
        this._ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      } catch (err) {
        this._pending.delete(id);
        this._timers.clearTimeout(timer);
        reject(err);
      }
    });
  }

  /**
   * Call the daemon, falling back to the in-process registry when it is
   * offline or the transport fails. JSON-RPC errors from a live daemon are
   * real answers and are never retried locally.
   * @param {string} method
   * @param {unknown} [params]
   * @returns {Promise<{ result: unknown, via: "daemon" | "in-process" }>}
   */
  async call(method, params = null) {
    if (this.online) {
      try {
        return { result: await this.remote(method, params), via: "daemon" };
      } catch (err) {
        if (typeof err?.code === "number") throw err;
      }
    } else {
      // This call goes in-process; the next one finds the daemon if it is
      // back, without waiting out a 10 or 30 s back-off.
      this.poke();
    }
    return { result: await this._fallback(method, params), via: "in-process" };
  }

  /**
   * Ping the daemon and fetch `health.status`, updating the status.
   * @returns {Promise<object | null>}
   */
  async refreshHealth() {
    if (!this.online) return null;
    const started = this._now();
    await this.remote("ping");
    const latencyMs = Math.round((this._now() - started) * 100) / 100;
    const health = await this.remote("health.status");
    this._setStatus({ latencyMs, health });
    return health;
  }
}
