import test from "node:test";
import assert from "node:assert/strict";

import m03, {
  MAX_MESSAGE,
  createPipe,
  decodeVlq,
  fingerprint,
  installConsolePipe,
  normalize,
  parseStack,
  redact,
  resolveSourceMap,
} from "../src/capabilities/m03-console-error-pipe/index.mjs";
import { createSniffer } from "../src/capabilities/m08-network-to-code/index.mjs";
import { EventBus } from "../src/core/event-bus.mjs";

test("m03 sample burst collapses repeats, redacts secrets, and maps sources", () => {
  const out = m03.executeSample({});
  assert.equal(out.captured, 7);
  assert.equal(out.forwarded, 5);
  assert.equal(out.collapsed, 2);
  const [typeError, rejection, , opaque, network] = out.feed;
  assert.equal(typeError.count, 2);
  assert.match(rejection.message, /token=\[REDACTED\]/);
  assert.match(rejection.message, /Bearer \[REDACTED\]/);
  assert.doesNotMatch(rejection.message, /sk_live_|eyJ/);
  assert.deepEqual(rejection.original, { source: "src/api/user.ts", line: 42, column: 9 });
  assert.equal(opaque.crossOrigin, true);
  assert.equal(network.kind, "network");
  assert.equal(network.count, 2);
});

test("m03 fingerprints ignore ids, numbers, whitespace, and cache-busting", () => {
  const a = fingerprint("error", "Failed id 550e8400-e29b-41d4-a716-446655440000 at 12:30", "http://x/app.1a2b3c4d.js?v=1");
  const b = fingerprint("error", "Failed  id 123e4567-e89b-12d3-a456-426614174000 at 9:1", "http://x/app.9f8e7d6c.js?v=2");
  assert.equal(a, b);
  assert.notEqual(a, fingerprint("warn", "Failed id 1 at 1:1", "http://x/app.js"));
  assert.equal(normalize("a  12\tb deadbeef 0xdeadbeef1"), "a <n> b deadbeef <n>xdeadbeef<n>");
});

test("m03 redaction keeps prose and URLs intact", () => {
  assert.equal(redact("password: hunter2").text, "password: [REDACTED]");
  assert.equal(redact("Unexpected token in JSON at position 0").count, 0);
  assert.equal(redact("see https://example.com/a").text, "see https://example.com/a");
});

test("m03 truncates before fingerprinting and dedupes across calls via `seen`", () => {
  const long = "x".repeat(5000);
  const out = m03.executeSample({ traps: [{ message: long }, { message: `${long}y` }] });
  assert.equal(out.forwarded, 1);
  assert.equal(out.feed[0].truncated, true);
  assert.equal(out.feed[0].message.length, MAX_MESSAGE);

  const first = m03.executeSample({ traps: [{ message: "boom" }] });
  const second = m03.executeSample({ traps: [{ message: "boom" }], seen: first.fingerprints });
  assert.equal(second.deduplicated, true);
  assert.equal(second.forwarded, 0);
});

test("m03 bounds the LRU and drops excess bursts", () => {
  const traps = Array.from({ length: 1100 }, (_, i) => ({ message: `distinct ${"abcde"[i % 5].repeat(Math.floor(i / 5) + 1)}` }));
  const out = m03.executeSample({ capacity: 8, traps });
  assert.equal(out.dropped, 76);
  assert.equal(out.fingerprints.length, 8);
  assert.equal(out.evicted, 1016);
});

test("m03 parses V8/Gecko stacks and resolves VLQ source maps", () => {
  assert.deepEqual(parseStack("Error: x\n    at f (http://h/app.js:10:5)"), ["http://h/app.js", 10, 5]);
  assert.deepEqual(parseStack("f@http://h/app.js:7:3"), ["http://h/app.js", 7, 3]);
  assert.equal(parseStack("no frames"), null);
  assert.deepEqual(decodeVlq("cAyCQ"), [14, 0, 41, 8]);
  assert.equal(decodeVlq("g"), null);
  const map = { sources: ["a.ts", "b.ts"], mappings: "AAAA,KACA;ACCA" };
  assert.deepEqual(resolveSourceMap(map, 1, 9), ["a.ts", 2, 1]);
  assert.deepEqual(resolveSourceMap(map, 2, 1), ["b.ts", 3, 1]);
  assert.equal(resolveSourceMap(map, 5, 1), null);
});

test("m03 live hooks capture console, errors, rejections, and 5xx without breaking the page", async () => {
  const listeners = {};
  const logged = [];
  const target = {
    location: { origin: "http://localhost:3000" },
    console: { error: (...a) => logged.push(["error", ...a]), warn: (...a) => logged.push(["warn", ...a]) },
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    removeEventListener: (type) => {
      delete listeners[type];
    },
    fetch: async () => ({ status: 503, headers: new Map([["content-type", "text/plain"]]), clone: () => ({ text: async () => "down" }) }),
  };
  const sniffer = createSniffer(target, { now: () => 0 });
  const bus = new EventBus();
  const topics = [];
  bus.on("m03:trap", (t) => topics.push(["trap", t.message]));
  bus.on("m03:repeat", (t) => topics.push(["repeat", t.count]));
  const live = installConsolePipe({ target, bus, sniffer });

  target.console.error("boom", new Error("bad id 1"));
  target.console.error("boom", new Error("bad id 2"));
  target.console.warn("careful");
  listeners.error({ message: "Uncaught ReferenceError: x is not defined", filename: "http://localhost:3000/a.js", lineno: 3, colno: 7 });
  listeners.unhandledrejection({ reason: new TypeError("nope") });
  await target.fetch("http://localhost:3000/api", {});

  assert.equal(logged.length, 3, "the original console still runs");
  assert.deepEqual(
    live.feed.map((t) => t.kind),
    ["console", "console", "error", "rejection", "network"],
  );
  assert.equal(live.feed[0].count, 2);
  assert.match(live.feed[3].message, /Unhandled rejection: TypeError: nope/);
  assert.match(live.feed[4].message, /^HTTP 503 GET http:\/\/localhost:3000\/api/);
  assert.deepEqual(topics[1], ["repeat", 2]);

  live.restore();
  assert.equal(listeners.error, undefined);
  target.console.error("after");
  assert.equal(live.feed.length, 5);
  sniffer.restore();
});

test("m03 createPipe is reusable for streaming input", () => {
  const pipe = createPipe({ capacity: 2 });
  assert.equal(pipe.push({ message: "a" }).forwarded, true);
  assert.equal(pipe.push({ message: "a" }).forwarded, false);
  pipe.push({ message: "b" });
  pipe.push({ message: "c" });
  assert.equal(pipe.push({ message: "a" }).forwarded, true, "evicted fingerprints are forwarded again");
  assert.equal(pipe.stats.evicted, 2);
});

test("m08: the sniffer never stores a credential found in a request's address", async () => {
  const target = { fetch: async () => ({ status: 200, headers: new Map([["content-type", "application/json"]]), clone: () => ({ text: async () => "{}" }) }) };
  const sniffer = createSniffer(target, { now: () => 0 });
  await target.fetch("https://api.example/v1/items?api_key=sk-live-123&page=2", { headers: { Authorization: "Bearer x" } });
  const [record] = sniffer.records();
  assert.equal(record.url, "https://api.example/v1/items?api_key=[REDACTED]&page=2");
  assert.equal(record.request_headers.authorization, "[REDACTED]");
  sniffer.restore();
});
