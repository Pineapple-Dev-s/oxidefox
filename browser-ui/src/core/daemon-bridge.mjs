// @ts-check
/**
 * daemon-bridge.mjs
 *
 * Thin transport between the browser HUD and the OxideFox Rust daemon.
 *
 * The workbench (and the tests) use the in-process transport; the HUD inside
 * the browser talks to the daemon through `src/hud/daemon-client.mjs`
 * instead. The bridge is transport-agnostic: anything implementing
 * {@link DaemonTransport} works.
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
      const err = /** @type {Error & { code?: number }} */ (new Error(response.error.message || "daemon error"));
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
