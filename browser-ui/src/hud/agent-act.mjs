// @ts-check
/**
 * agent-act.mjs
 *
 * Supervised agent actions on real tabs (`browser.agent.act`, see
 * docs/API.md "Agents on real tabs"). An agent asks the launcher; the HUD's
 * background picks the request up with a long poll on the daemon's
 * `POST /rpc` ({@link createAgentLoop}), the content script of the target
 * tab asks the user (m10 opt-in and confirmation prompts) and applies what
 * was allowed ({@link applyAction}); the answer goes back with
 * `browser.agent.done`.
 *
 * Only the HUD knows the per-launch secret (from `storage.managed`), so an
 * agent can neither pick requests up nor answer for the user.
 */

import { redactSecrets } from "../capabilities/m10-agent-tab-pilot/index.mjs";

/** How long one `browser.agent.next` poll waits on the launcher. */
export const AGENT_POLL_MS = 25000;
/** Pause after a failed poll (launcher closed, network error). */
export const AGENT_RETRY_MS = 5000;
/**
 * Agents whose requests run at once (side by side; one agent's requests run
 * one after the other): an agent waiting for the user on its page must not
 * hold up an outside program's confirmation.
 */
export const AGENT_MAX_RUNNING = 4;
/** Longest text returned for one `read` action. */
export const READ_MAX_CHARS = 4000;
/** How long a page opened for an agent may take to load. */
export const OPEN_TIMEOUT_MS = 20000;

/**
 * The live nodes of a tree captured with `{ keepElements: true }`, indexed
 * like m10's node ids (`n0`, `n1`…): the same pre-order walk as m10's
 * `flattenTree`.
 * @param {object | null} tree
 * @returns {Array<object | null>}
 */
export function elementsByIndex(tree) {
  const out = [];
  const stack = tree ? [tree] : [];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object" || Array.isArray(node)) continue;
    out.push(node.element ?? null);
    const kids = Array.isArray(node.children) ? node.children : [];
    // Reversed onto the stack, so the first child is walked first.
    stack.push(...[...kids].reverse());
  }
  return out;
}

/**
 * The index in {@link elementsByIndex} of an m10 node id (`"n12"` → 12).
 * @param {unknown} id
 * @returns {number} -1 when malformed
 */
export function targetIndex(id) {
  const match = /^n(\d{1,6})$/.exec(String(id ?? ""));
  return match ? Number(match[1]) : -1;
}

/**
 * Indices of the actions that wait for the user in an m10 result
 * (`confirm_secret`, `confirm_important`, `confirm_injection`,
 * `confirm_site`).
 * @param {{ dispatched?: Array<{ index: number, reason?: string }> } | null} result
 * @returns {number[]}
 */
export function pendingConfirmations(result) {
  return (result?.dispatched ?? []).filter((d) => String(d.reason ?? "").startsWith("confirm_")).map((d) => d.index);
}

/** Text of an element, whitespace collapsed, secrets masked, bounded. */
function readableText(element) {
  const raw = String(element?.innerText ?? element?.textContent ?? element?.value ?? "");
  return redactSecrets(raw.replace(/\s+/g, " ").trim()).slice(0, READ_MAX_CHARS);
}

/** How many typings a page remembers for `undoTyping` (the oldest go first). */
export const UNDO_LIMIT = 50;

/** Fire a bubbling `type` event on `element` with the page's own `Event`. */
function fireOn(element, type, win) {
  const EventImpl = win?.Event ?? globalThis.Event;
  if (typeof EventImpl === "function" && typeof element.dispatchEvent === "function") {
    element.dispatchEvent(new EventImpl(type, { bubbles: true }));
  }
}

/** The text a field holds (null: the element takes no text). */
function typedText(element) {
  if (element.isContentEditable) return String(element.textContent ?? "");
  if ("value" in element) return String(element.value ?? "");
  return null;
}

function setTypedText(element, text) {
  if (element.isContentEditable) element.textContent = text;
  else element.value = text;
}

/**
 * I08: put back, newest first, the text every remembered agent typing
 * replaced, and forget them. A field the page has removed since is
 * counted as gone; one the user changed after the agent is left alone.
 * Clicks cannot be undone.
 * @param {{ element: any, before: string, typed: string | null }[]} undo filled by `applyAction`
 * @param {any} win the page's window (for `Event`)
 * @returns {{ restored: number, gone: number, kept: number }}
 */
export function undoTyping(undo, win) {
  const out = { restored: 0, gone: 0, kept: 0 };
  while (undo.length) {
    const { element, before, typed } = undo.pop();
    if (element.isConnected === false) {
      out.gone += 1;
      continue;
    }
    // Someone typed in the field after the agent: their text stays.
    if (typedText(element) !== typed) {
      out.kept += 1;
      continue;
    }
    setTypedText(element, before);
    fireOn(element, "input", win);
    fireOn(element, "change", win);
    out.restored += 1;
  }
  return out;
}

/**
 * Apply one allowed action to a live element.
 * @param {any} element
 * @param {{ type: string, text?: string }} action
 * @param {any} win the page's window (for `Event`)
 * @param {{ element: any, before: string, typed: string | null }[]} [undo]
 *   typing is remembered here (the text before and after), for `undoTyping`
 * @returns {{ ok: boolean, text?: string, error?: string }}
 */
export function applyAction(element, action, win, undo) {
  if (!element) return { ok: false, error: "the element is gone (the page changed)" };
  const fire = (type) => fireOn(element, type, win);
  try {
    switch (action?.type) {
      case "read":
        return { ok: true, text: readableText(element) };
      case "focus":
        element.focus?.();
        return { ok: true };
      case "scroll":
        element.scrollIntoView?.({ block: "center", behavior: "instant" });
        return { ok: true };
      case "click":
        element.scrollIntoView?.({ block: "center", behavior: "instant" });
        element.click?.();
        return { ok: true };
      case "type": {
        const text = String(action.text ?? "");
        element.focus?.();
        const before = typedText(element);
        if (before === null) return { ok: false, error: "the element does not take text" };
        setTypedText(element, text);
        if (Array.isArray(undo)) {
          // Read back: a field may reshape what it is given.
          undo.push({ element, before, typed: typedText(element) });
          if (undo.length > UNDO_LIMIT) undo.shift();
        }
        fire("input");
        fire("change");
        return { ok: true };
      }
      default:
        return { ok: false, error: `unsupported action ${String(action?.type)}` };
    }
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err) };
  }
}

/**
 * Call a launcher method over the daemon's `POST /rpc` (a long poll must not
 * hold the HUD's WebSocket, which serves everything else).
 * @param {typeof fetch} fetchImpl
 * @param {number} port
 * @param {string} method
 * @param {object} params
 * @returns {Promise<any>} the result; throws on a JSON-RPC error
 */
export async function httpRpc(fetchImpl, port, method, params) {
  const response = await fetchImpl(`http://127.0.0.1:${port}/rpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const reply = await response.json();
  if (reply?.error) {
    const error = /** @type {Error & { code?: number }} */ (new Error(String(reply.error.message ?? "launcher error")));
    error.code = reply.error.code;
    throw error;
  }
  return reply?.result ?? null;
}

/**
 * The background's side: poll the launcher for agent requests, run each in
 * the right tab, answer.
 * @param {{
 *   call: (method: string, params: object) => Promise<any>,
 *   secret: () => Promise<string | null>,
 *   run: (job: { id: number, agent: string, request: object }) => Promise<object>,
 *   notify?: (agent: string) => void,
 *   sleep?: (ms: number) => Promise<void>,
 * }} deps
 * @returns {{ start: () => Promise<void>, stop: () => void, once: () => Promise<boolean> }}
 */
export function createAgentLoop(deps) {
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let running = false;
  let secret = null;
  /** Jobs taken and not answered yet. */
  const inflight = new Set();
  /** Each agent's last job: the next one of that agent waits for it. */
  const chains = new Map();

  /** One poll: `{ job }`, or `{ again }` (whether to poll right away). */
  async function poll() {
    try {
      const job = await deps.call("browser.agent.next", { secret, waitMs: AGENT_POLL_MS });
      return job ? { job } : { again: true };
    } catch (err) {
      // A wrong secret means another launcher owns the daemon: stop.
      if (err?.code === -32014) running = false;
      return { again: false };
    }
  }

  /** Run one job and answer the launcher. */
  async function handle(job) {
    let result;
    try {
      result = await deps.run(job);
    } catch (err) {
      result = { ok: false, error: String(err?.message ?? err), denied: 0, allowed: 0 };
    }
    const { denied = 0, allowed = 0 } = result ?? {};
    const reply = await deps
      .call("browser.agent.done", { secret, id: job.id, agent: job.agent, result, denied, allowed })
      .catch(() => null);
    if (reply?.blocked) deps.notify?.(job.agent);
  }

  /** Start a job behind the same agent's previous one, without waiting. */
  function dispatch(job) {
    const before = chains.get(job.agent) ?? Promise.resolve();
    const work = before.then(() => handle(job)).catch(() => {});
    chains.set(job.agent, work);
    inflight.add(work);
    work.finally(() => {
      inflight.delete(work);
      if (chains.get(job.agent) === work) chains.delete(job.agent);
    });
  }

  return {
    /** One poll and its job, answered; returns whether to poll right away. */
    async once() {
      const { job, again } = await poll();
      if (!job) return again;
      await handle(job);
      return true;
    },
    async start() {
      if (running) return;
      secret = await deps.secret().catch(() => null);
      if (!secret) return;
      running = true;
      while (running) {
        // Agents with a request running (one agent's next requests wait
        // behind it, at no cost; the launcher keeps 8 pending at most).
        if (chains.size >= AGENT_MAX_RUNNING) {
          await Promise.race(inflight);
          continue;
        }
        const { job, again } = await poll();
        if (job) dispatch(job);
        else if (running && !again) await sleep(AGENT_RETRY_MS);
      }
      await Promise.allSettled([...inflight]);
    },
    stop() {
      running = false;
    },
  };
}
