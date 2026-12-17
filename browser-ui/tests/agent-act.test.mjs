import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_MAX_RUNNING, AGENT_RETRY_MS, applyAction, createAgentLoop, elementsByIndex, httpRpc, pendingConfirmations, targetIndex, UNDO_LIMIT, undoTyping } from "../src/hud/agent-act.mjs";

test("the walk skips holes, text and arrays, in m10's pre-order", () => {
  const tree = { element: "a", children: [null, "text", [{ element: "x" }], { element: "b", children: [{ element: "c" }] }, { element: "d" }] };
  assert.deepEqual(elementsByIndex(tree), ["a", "b", "c", "d"]);
  assert.deepEqual(elementsByIndex({ children: [{}] }), [null, null]);
  assert.deepEqual(elementsByIndex(null), []);
});

test("every action answers, and failures say why", () => {
  const seen = [];
  class PageEvent {
    constructor(type, init) {
      this.type = type;
      this.bubbles = init?.bubbles;
    }
  }
  const field = { value: "", focus() {}, dispatchEvent: (e) => seen.push(e) };
  assert.deepEqual(applyAction(field, { type: "type", text: "Ada" }, { Event: PageEvent }), { ok: true });
  assert.ok(seen.every((e) => e instanceof PageEvent), "the page's own Event, not the extension's");
  assert.deepEqual(seen.map((e) => [e.type, e.bubbles]), [["input", true], ["change", true]]);
  // No dispatchEvent (a bare object): the text is still set.
  const bare = { value: "" };
  assert.deepEqual(applyAction(bare, { type: "type", text: "x" }, { Event: PageEvent }), { ok: true });
  assert.equal(bare.value, "x");
  const editable = { isContentEditable: true, textContent: "" };
  assert.deepEqual(applyAction(editable, { type: "type" }, {}), { ok: true });
  assert.equal(editable.textContent, "");
  assert.deepEqual(applyAction({}, { type: "type", text: "x" }, {}), { ok: false, error: "the element does not take text" });
  assert.deepEqual(applyAction({}, { type: "focus" }, {}), { ok: true });
  const scrolled = [];
  assert.deepEqual(applyAction({ scrollIntoView: (o) => scrolled.push(o) }, { type: "scroll" }, {}), { ok: true });
  assert.deepEqual(scrolled, [{ block: "center", behavior: "instant" }]);
  assert.deepEqual(applyAction({}, { type: "drag" }, {}), { ok: false, error: "unsupported action drag" });
  assert.deepEqual(applyAction({}, null, {}), { ok: false, error: "unsupported action undefined" });
  const broken = { click() { throw new Error("boom"); } };
  assert.deepEqual(applyAction(broken, { type: "click" }, {}), { ok: false, error: "boom" });
  const thrower = { click() { throw "plain"; } };
  assert.deepEqual(applyAction(thrower, { type: "click" }, {}), { ok: false, error: "plain" });
});

test("httpRpc posts JSON-RPC to the loopback and turns errors into exceptions", async () => {
  const sent = [];
  const reply = (body) => async (url, init) => (sent.push([url, init]), { json: async () => body });
  assert.equal(await httpRpc(reply({ result: 5 }), 9477, "m", { a: 1 }), 5);
  assert.equal(sent[0][0], "http://127.0.0.1:9477/rpc");
  assert.equal(sent[0][1].method, "POST");
  assert.deepEqual(JSON.parse(sent[0][1].body), { jsonrpc: "2.0", id: 1, method: "m", params: { a: 1 } });
  assert.equal(await httpRpc(reply({}), 1, "m", {}), null);
  await assert.rejects(httpRpc(reply({ error: { code: -32014, message: "no" } }), 1, "m", {}), (e) => e.message === "no" && e.code === -32014);
  await assert.rejects(httpRpc(reply({ error: { code: -1 } }), 1, "m", {}), (e) => e.message === "launcher error");
});

test("the loop sleeps only after a failed poll, never after an empty one or a stop", async () => {
  const sleeps = [];
  const answers = [null, new Error("network down"), Object.assign(new Error("foreign"), { code: -32014 })];
  const loop = createAgentLoop({
    secret: async () => "s",
    call: async () => {
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    run: async () => ({}),
    sleep: async (ms) => sleeps.push(ms),
  });
  await loop.start();
  assert.deepEqual(sleeps, [AGENT_RETRY_MS], "one pause, after the network error only");
});

test("a job that throws is answered as a failure with its message", async () => {
  const done = [];
  let jobs = [{ id: 1, agent: "a", request: {} }];
  const loop = createAgentLoop({
    secret: async () => "s",
    call: async (method, params) => {
      if (method === "browser.agent.done") return done.push(params), {};
      if (!jobs.length) throw Object.assign(new Error("stop"), { code: -32014 });
      return jobs.shift();
    },
    run: async () => {
      throw new Error("tab closed");
    },
    sleep: async () => {},
  });
  await loop.start();
  assert.deepEqual(done[0].result, { ok: false, error: "tab closed", denied: 0, allowed: 0 });
  jobs = [{ id: 2, agent: "b", request: {} }];
  const loop2 = createAgentLoop({
    secret: async () => "s",
    call: async (method, params) => {
      if (method === "browser.agent.done") return done.push(params), {};
      if (!jobs.length) throw Object.assign(new Error("stop"), { code: -32014 });
      return jobs.shift();
    },
    run: async () => {
      throw "gone";
    },
    sleep: async () => {},
  });
  await loop2.start();
  assert.equal(done[1].result.error, "gone");
});

test(`exactly ${AGENT_MAX_RUNNING} agents run at once; the next waits for a free place`, async () => {
  const started = [];
  const release = [];
  let polls = 0;
  const jobs = Array.from({ length: AGENT_MAX_RUNNING + 1 }, (_, i) => ({ id: i, agent: `agent-${i}`, request: {} }));
  const loop = createAgentLoop({
    secret: async () => "s",
    call: async (method) => {
      if (method === "browser.agent.done") return {};
      polls += 1;
      if (jobs.length) return jobs.shift();
      throw Object.assign(new Error("stop"), { code: -32014 });
    },
    run: (job) => new Promise((resolve) => (started.push(job.agent), release.push(resolve))),
    sleep: async () => {},
  });
  const running = loop.start();
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(started.length, AGENT_MAX_RUNNING, "the fifth agent waits");
  assert.equal(polls, AGENT_MAX_RUNNING);
  release.shift()({});
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(started.length, AGENT_MAX_RUNNING + 1);
  for (const r of release) r({});
  await running;
});

test("node ids, pending confirmations and the plain actions", () => {
  assert.equal(targetIndex("n3"), 3);
  assert.equal(targetIndex(null), -1);
  assert.deepEqual(pendingConfirmations({ dispatched: [{ index: 2, reason: "confirm_secret" }, { index: 4 }, { index: 5, reason: "applied" }] }), [2]);
  assert.deepEqual(pendingConfirmations(null), []);
  assert.deepEqual(applyAction(null, { type: "read" }, {}), { ok: false, error: "the element is gone (the page changed)" });
  assert.deepEqual(applyAction({ textContent: "  a \n b  " }, { type: "read" }, {}), { ok: true, text: "a b" });
  let clicks = 0;
  assert.deepEqual(applyAction({ click: () => (clicks += 1) }, { type: "click" }, {}), { ok: true });
  assert.equal(clicks, 1);
});

test("once() answers one job with its counts; stop() ends the loop", async () => {
  const done = [];
  const queue = [{ id: 9, agent: "a", request: {} }, null];
  const loop = createAgentLoop({
    secret: async () => "s",
    call: async (method, params) => (method === "browser.agent.done" ? (done.push(params), {}) : queue.shift()),
    run: async () => ({ ok: true, denied: 2, allowed: 3 }),
    sleep: async () => {},
  });
  assert.equal(await loop.once(), true, "a job was answered: poll again at once");
  assert.deepEqual([done[0].denied, done[0].allowed], [2, 3]);
  assert.equal(await loop.once(), true, "an empty poll: poll again at once");
  // stop() from inside a poll ends start() after that poll.
  let polls = 0;
  const stopping = createAgentLoop({
    secret: async () => "s",
    call: async () => {
      polls += 1;
      stopping.stop();
      return null;
    },
    run: async () => ({}),
    sleep: async () => {},
  });
  await stopping.start();
  assert.equal(polls, 1);
});

test("what agents typed goes back, newest first; the user's own typing stays (I08)", () => {
  const events = [];
  const field = (value) => ({ value, isConnected: true, dispatchEvent: (e) => events.push(e.type) });
  const undo = [];
  const name = field("Ada");
  const mail = field("");
  applyAction(name, { type: "type", text: "Bob" }, {}, undo);
  applyAction(name, { type: "type", text: "Eve" }, {}, undo);
  applyAction(mail, { type: "type", text: "e@x" }, {}, undo);
  const editable = { isContentEditable: true, textContent: "old", isConnected: true };
  applyAction(editable, { type: "type", text: "new" }, {}, undo);
  applyAction({}, { type: "type", text: "x" }, {}, undo);
  applyAction(name, { type: "click" }, {}, undo);
  assert.equal(undo.length, 4, "only typing that happened is remembered");
  assert.deepEqual(undo[0], { element: name, before: "Ada", typed: "Bob" });
  mail.value = "mine@x";
  events.length = 0;
  assert.deepEqual(undoTyping(undo, {}), { restored: 3, gone: 0, kept: 1 });
  assert.deepEqual([name.value, mail.value, editable.textContent], ["Ada", "mine@x", "old"]);
  assert.deepEqual(events, ["input", "change", "input", "change"], "the page hears each restore");
  assert.equal(undo.length, 0, "an undo is done once");
  // A field the page removed since is counted, not touched.
  const gone = field("a");
  applyAction(gone, { type: "type", text: "b" }, {}, undo);
  gone.isConnected = false;
  assert.deepEqual(undoTyping(undo, {}), { restored: 0, gone: 1, kept: 0 });
  assert.equal(gone.value, "b");
  // A field the page reshapes is compared with what it kept.
  const upper = { isConnected: true, set value(v) { this.v = v.toUpperCase(); }, get value() { return this.v; } };
  upper.v = "A";
  applyAction(upper, { type: "type", text: "b" }, {}, undo);
  assert.deepEqual(undoTyping(undo, {}), { restored: 1, gone: 0, kept: 0 });
  assert.equal(upper.value, "A");
  // Without a list, nothing is remembered; the list keeps the newest only.
  applyAction(field(""), { type: "type", text: "x" }, {});
  for (let i = 0; i <= UNDO_LIMIT; i += 1) applyAction(field(String(i)), { type: "type", text: "x" }, {}, undo);
  assert.equal(UNDO_LIMIT, 50);
  assert.equal(undo.length, UNDO_LIMIT);
  assert.equal(undo[0].before, "1");
});
