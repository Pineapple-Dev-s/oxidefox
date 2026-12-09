// The API sandbox page (pages/api.html): its pure rules (api-model.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  API_HISTORY_BODY,
  API_HISTORY_MAX,
  API_METHODS,
  API_STRINGS,
  MASK,
  addHistory,
  buildRequest,
  curlCommand,
  fetchSnippet,
  formFromEntry,
  formatBytes,
  hasHeader,
  headerValue,
  historyEntry,
  looksLikeJson,
  parseHeaders,
  prettyBody,
  secretHeader,
  shellQuote,
  statusKind,
} from "../src/hud/api-model.mjs";
import { extensionOnlyMethod } from "../src/hud/protocol.mjs";

test("header lines become pairs; bad lines are reported", () => {
  assert.deepEqual(parseHeaders("Accept: application/json\n\n# a comment\nX-A:  1:2 \r\nAuthorization: Bearer t"), {
    headers: [
      ["Accept", "application/json"],
      ["X-A", "1:2"],
      ["Authorization", "Bearer t"],
    ],
    bad: [],
  });
  assert.deepEqual(parseHeaders("no colon\nBad Name: x\n: x\nOk: \n").bad, [1, 2, 3]);
  assert.deepEqual(parseHeaders("Ok:").headers, [["Ok", ""]]);
  assert.deepEqual(parseHeaders(undefined), { headers: [], bad: [] });
  assert.equal(hasHeader([["content-TYPE", "x"]], "Content-Type"), true);
  assert.equal(hasHeader([], "a"), false);
});

test("the form becomes browser.http.send parameters, or says what is wrong", () => {
  assert.deepEqual(buildRequest({ url: "api.example/v1" }), { ok: true, params: { method: "GET", url: "https://api.example/v1", headers: [], follow: false } });
  const post = buildRequest({ method: "post", url: "http://localhost:3000/items", body: '{"a":1}', follow: true });
  assert.deepEqual(post, { ok: true, params: { method: "POST", url: "http://localhost:3000/items", headers: [["Content-Type", "application/json"]], follow: true, body: '{"a":1}' } });
  // A Content-Type the user wrote is kept; a non-JSON body gets none.
  assert.deepEqual(buildRequest({ method: "PUT", url: "https://a", headersText: "content-type: text/plain", body: "{}" }).params.headers, [["content-type", "text/plain"]]);
  assert.deepEqual(buildRequest({ method: "POST", url: "https://a", body: "a=1" }).params.headers, []);
  assert.deepEqual(buildRequest({ method: "TRACE", url: "https://a" }), { ok: false, error: "method" });
  assert.deepEqual(buildRequest({ url: "  " }), { ok: false, error: "url" });
  assert.deepEqual(buildRequest({ url: "https://exa mple" }), { ok: false, error: "url" });
  assert.deepEqual(buildRequest({ url: "file:///etc/passwd" }), { ok: false, error: "scheme" });
  assert.deepEqual(buildRequest({ url: "javascript:alert(1)" }), { ok: false, error: "scheme" });
  assert.deepEqual(buildRequest({ url: "https://a", headersText: "ok: 1\nbroken" }), { ok: false, error: "header", line: 2 });
  assert.deepEqual(buildRequest({ method: "HEAD", url: "https://a", body: "x" }), { ok: false, error: "head-body" });
  assert.equal(buildRequest().ok, false);
  assert.equal(looksLikeJson(" [1, 2] "), true);
  assert.equal(looksLikeJson("{nope"), false);
  assert.equal(looksLikeJson("42"), false);
});

test("a request copies as curl and as fetch", () => {
  const params = { method: "POST", url: "https://api.example/v1?a=1&b=2", headers: [["Authorization", "Bearer it's"]], body: '{"x":1}', follow: true };
  assert.equal(curlCommand(params), `curl -X POST -L -H 'Authorization: Bearer it'\\''s' --data-binary '{"x":1}' 'https://api.example/v1?a=1&b=2'`);
  assert.equal(curlCommand({ method: "GET", url: "https://a/b", headers: [] }), "curl https://a/b");
  assert.equal(curlCommand({ method: "HEAD", url: "https://a", headers: [] }), "curl -I https://a");
  assert.equal(shellQuote("plain-1.2/x"), "plain-1.2/x");
  assert.equal(shellQuote("a b"), "'a b'");
  assert.equal(shellQuote("$(rm -rf ~)"), "'$(rm -rf ~)'");
  const js = fetchSnippet(params);
  assert.match(js, /^const response = await fetch\("https:\/\/api\.example\/v1\?a=1&b=2", \{/);
  assert.match(js, /"Authorization": "Bearer it's"/);
  assert.ok(!js.includes("redirect"), "follow: fetch follows by default");
  assert.match(fetchSnippet({ method: "GET", url: "https://a", headers: [] }), /"redirect": "manual"/);
  assert.ok(!fetchSnippet({ method: "GET", url: "https://a", headers: [] }).includes("headers"));
});

test("answers read well: JSON indented, status families, sizes", () => {
  assert.deepEqual(prettyBody('{"a":[1,2]}', [["Content-Type", "application/json; charset=utf-8"]]), { text: '{\n  "a": [\n    1,\n    2\n  ]\n}', json: true });
  assert.equal(prettyBody('{"a":1}', []).json, true, "JSON recognised without a type");
  assert.deepEqual(prettyBody("{broken", [["content-type", "application/problem+json"]]), { text: "{broken", json: false });
  assert.deepEqual(prettyBody("<p>hi</p>", [["content-type", "text/html"]]), { text: "<p>hi</p>", json: false });
  assert.equal(prettyBody(undefined, undefined).text, "");
  assert.equal(headerValue([["X-A", "1"]], "x-a"), "1");
  assert.equal(headerValue(undefined, "x"), "");
  assert.deepEqual([101, 199, 200, 204, 299, 300, 301, 304, 399, 400, 404, 429, 499, 500, 503].map(statusKind), ["info", "info", "ok", "ok", "ok", "redirect", "redirect", "redirect", "redirect", "client", "client", "client", "client", "server", "server"]);
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.0 MB");
  assert.equal(formatBytes(-5), "0 B");
});

test("the history keeps no secret and stays short", () => {
  for (const name of ["Authorization", "proxy-authorization", "Cookie", "X-API-Key", "x-apikey", "X-Auth-Token", "X-Secret", "Session-Id"]) assert.equal(secretHeader(name), true, name);
  for (const name of ["Accept", "Content-Type", "User-Agent", "X-Request-Id"]) assert.equal(secretHeader(name), false, name);
  const entry = historyEntry({
    method: "POST",
    url: "https://user:pass@api.example/v1?access_token=abc&page=2&key=k&sig=s",
    headers: [["Authorization", "Bearer t"], ["Accept", "application/json"]],
    body: "x".repeat(API_HISTORY_BODY + 10),
    follow: true,
  });
  assert.equal(entry.url, `https://${encodeURIComponent(MASK)}:${encodeURIComponent(MASK)}@api.example/v1?access_token=${encodeURIComponent(MASK)}&page=2&key=${encodeURIComponent(MASK)}&sig=${encodeURIComponent(MASK)}`);
  assert.ok(!JSON.stringify(entry).includes("abc") && !JSON.stringify(entry).includes("pass") && !JSON.stringify(entry).includes("Bearer t"));
  assert.deepEqual(entry.headers, [["Authorization", MASK], ["Accept", "application/json"]]);
  assert.equal(entry.body.length, API_HISTORY_BODY);
  assert.equal(entry.follow, true);
  assert.equal(historyEntry({ method: "GET", url: "not a url", headers: [] }).url, "not a url");
  // A token alone as the user name (https://TOKEN@host) is masked too.
  assert.equal(historyEntry({ method: "GET", url: "https://ghp_secret@api.example/x", headers: [] }).url, `https://${encodeURIComponent(MASK)}@api.example/x`);

  let history = [];
  for (let i = 0; i < API_HISTORY_MAX + 5; i++) history = addHistory(history, historyEntry({ method: "GET", url: `https://a/${i}`, headers: [] }));
  assert.equal(history.length, API_HISTORY_MAX);
  assert.equal(history[0].url, `https://a/${API_HISTORY_MAX + 4}`);
  history = addHistory(history, historyEntry({ method: "GET", url: "https://a/10", headers: [] }));
  assert.equal(history.filter((e) => e.url === "https://a/10").length, 1, "the same request moves up");
  assert.equal(history[0].url, "https://a/10");
  assert.equal(addHistory([{ method: "POST", url: "https://a/10" }], history[0]).length, 2, "another method is another entry");
  assert.deepEqual(addHistory("junk", history[0]), [history[0]]);
  assert.deepEqual(addHistory([null, { url: 3 }], history[0]), [history[0]]);

  assert.deepEqual(formFromEntry(entry), { method: "POST", url: entry.url, headersText: `Authorization: ${MASK}\nAccept: application/json`, body: entry.body, follow: true });
  assert.equal(formFromEntry({ method: "EVIL", url: "x" }).method, "GET");
  assert.equal(formFromEntry(null).url, "");
});

test("the page has every string in English and French, and labels every control", () => {
  assert.deepEqual(Object.keys(API_STRINGS.fr).sort(), Object.keys(API_STRINGS.en).sort());
  assert.deepEqual(Object.keys(API_STRINGS.fr.errors).sort(), Object.keys(API_STRINGS.en.errors).sort());
  for (const lang of ["en", "fr"]) {
    assert.match(API_STRINGS[lang].errors.header(3), /3/);
    assert.match(API_STRINGS[lang].truncated("5.0 MB"), /5\.0 MB/);
  }
  const html = readFileSync(new URL("../pages/api.html", import.meta.url), "utf8");
  for (const id of ["method", "url", "headers", "body"]) assert.match(html, new RegExp(`<label[^>]*for="${id}"`), `${id} has a label`);
  assert.match(html, /<label class="check"><input id="follow"/);
  assert.match(html, /role="alert"/);
  const page = readFileSync(new URL("../pages/api.mjs", import.meta.url), "utf8");
  assert.ok(!page.includes("innerHTML"), "answers are shown as text, never as HTML");
  assert.match(page, /method: "browser\.http\.send"/);
  assert.deepEqual(API_METHODS, ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
  // The launcher accepts the same methods.
  const rust = readFileSync(new URL("../../crates/oxidefox-cli/src/http_sandbox.rs", import.meta.url), "utf8");
  assert.match(rust, /pub const METHODS: &\[&str\] = &\["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"\];/);
  assert.equal(extensionOnlyMethod("browser.http.send"), true);
  assert.equal(extensionOnlyMethod("browser.http.sendx"), false);
});
