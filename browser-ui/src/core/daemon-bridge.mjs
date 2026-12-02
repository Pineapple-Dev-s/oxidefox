/**
 * daemon-bridge.mjs
 *
 * Thin transport between the browser HUD and the OxideFox Rust daemon.
 *
 * The daemon speaks a line-oriented JSON-RPC protocol over TCP. In a Gecko
 * content/background context we bridge that to a WebSocket; in the standalone
 * workbench (and in tests) we use an in-process transport. The bridge is
 * transport-agnostic: anything implementing {@link DaemonTransport} works.
 */

/**
 * @typedef {Object} DaemonRequest
 * @property {number} id
 * @property {string} method
 * @property {unknown} params
 */

/**
 * A pluggable transport. `send` returns a single response object.
 * @typedef {Object} DaemonTransport
 * @property {(frame: string) => Promise<string>} send
 * @property {() => void} [close]
 */

/**
 * In-process transport used by the workbench and tests. It routes requests
 * straight to a local dispatch function, so no network is required.
 */
export class InProcessTransport {
  /**
   * @param {(req: DaemonRequest) => unknown} dispatch
   */
  constructor(dispatch) {
    this._dispatch = dispatch;
  }

  /** @param {string} frame */
  async send(frame) {
    const req = JSON.parse(frame);
    const result = this._dispatch(req);
    const response = result instanceof Error
      ? { jsonrpc: "2.0", id: req.id, error: { code: -32603, message: result.message } }
      : { jsonrpc: "2.0", id: req.id, result };
    return JSON.stringify(response);
  }

  close() {}
}

/**
 * WebSocket transport for a real daemon at `ws://127.0.0.1:<port>`.
 */
export class WebSocketTransport {
  /**
   * @param {string} url
   */
  constructor(url) {
    this._url = url;
    this._ws = null;
    this._pending = new Map();
    this._seq = 0;
  }

  /** @returns {Promise<void>} */
  async connect() {
    this._ws = new WebSocket(this._url);
    this._ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      const pending = this._pending.get(msg.id);
      if (pending) {
        this._pending.delete(msg.id);
        pending.resolve(msg);
      }
    });
    await new Promise((resolve, reject) => {
      this._ws.addEventListener("open", resolve, { once: true });
      this._ws.addEventListener("error", reject, { once: true });
    });
  }

  /** @param {string} frame */
  async send(frame) {
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
      throw new Error("daemon socket is not open");
    }
    const req = JSON.parse(frame);
    return new Promise((resolve, reject) => {
      this._pending.set(req.id, { resolve, reject });
      this._ws.send(frame);
    });
  }

  close() {
    this._ws?.close();
  }
}

/**
 * High-level bridge exposing named JSON-RPC calls.
 */
export class DaemonBridge {
  /**
   * @param {DaemonTransport} transport
   */
  constructor(transport) {
    this._transport = transport;
    this._seq = 0;
  }

  /**
   * Invoke a method on the daemon.
   * @param {string} method
   * @param {unknown} [params]
   * @returns {Promise<unknown>}
   */
  async call(method, params = null) {
    const id = ++this._seq;
    const frame = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const raw = await this._transport.send(frame);
    const response = JSON.parse(raw);
    if (response.error) {
      const err = new Error(response.error.message || "daemon error");
      err.code = response.error.code;
      throw err;
    }
    return response.result;
  }

  ping() {
    return this.call("ping");
  }

  listCapabilities() {
    return this.call("capability.list");
  }

  describeCapability(id) {
    return this.call("capability.describe", { id });
  }

  executeCapability(id, params) {
    return this.call("capability.execute", { id, ...params });
  }
}
