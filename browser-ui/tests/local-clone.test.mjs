import { test } from "node:test";
import assert from "node:assert/strict";
import { createBackground } from "../src/hud/background.mjs";
import { cloneTarget, vscodeUrl } from "../src/hud/tools-model.mjs";
import { extensionOnlyMethod } from "../src/hud/protocol.mjs";

test("the repository, file and line are read from GitHub, GitLab and Codeberg pages", () => {
  assert.deepEqual(cloneTarget("https://github.com/Pineapple-Dev-s/oxidefox/blob/main/crates/oxidefox-cli/src/dev.rs#L42-L50"), { host: "github.com", owner: "Pineapple-Dev-s", repo: "oxidefox", file: "crates/oxidefox-cli/src/dev.rs", line: 42 });
  assert.deepEqual(cloneTarget("https://github.com/me/tool"), { host: "github.com", owner: "me", repo: "tool", file: "", line: 0 });
  assert.deepEqual(cloneTarget("https://github.com/me/tool.git"), { host: "github.com", owner: "me", repo: "tool", file: "", line: 0 });
  assert.deepEqual(cloneTarget("https://github.com/me/tool/tree/dev/docs"), { host: "github.com", owner: "me", repo: "tool", file: "docs", line: 0 });
  // Gecko's URL parser already resolves an encoded "..".
  assert.deepEqual(cloneTarget("https://github.com/me/tool/blob/main/%2E%2E/x"), { host: "github.com", owner: "me", repo: "tool", file: "", line: 0 });
  assert.deepEqual(cloneTarget("https://github.com/me/tool/pull/3"), { host: "github.com", owner: "me", repo: "tool", file: "", line: 0 });
  assert.deepEqual(cloneTarget("https://gitlab.com/team/app/-/blob/main/src/a%20b.rs#L7"), { host: "gitlab.com", owner: "team", repo: "app", file: "src/a b.rs", line: 7 });
  assert.deepEqual(cloneTarget("https://codeberg.org/me/tool/src/branch/main/README.md#L3"), { host: "codeberg.org", owner: "me", repo: "tool", file: "README.md", line: 3 });
  for (const url of [
    "http://github.com/me/tool",
    "https://github.com/me",
    "https://github.com/settings/profile",
    "https://gitlab.com/group/sub/app",
    "https://example.com/me/tool",
    "https://github.com/me/../tool",
    "https://github.com/me/tool/blob/main/a%2F..%2F..%2Fb",
    "https://github.com/me/tool/blob/main/a%5Cb",
    "https://github.com/me/to%ol",
    "not a url",
  ]) assert.equal(cloneTarget(url), null, url);
});

test("the VS Code address opens the folder, or the file at its line", () => {
  assert.equal(vscodeUrl("/home/me/src/tool"), "vscode://file/home/me/src/tool");
  assert.equal(vscodeUrl("/home/me/src/tool/", "src/a b.rs", 7), "vscode://file/home/me/src/tool/src/a%20b.rs:7");
  assert.equal(vscodeUrl("C:\\Users\\Me\\source\\repos\\tool", "README.md", 3), "vscode://file/C:/Users/Me/source/repos/tool/README.md:3");
  assert.equal(vscodeUrl("/home/me/tool", "", 9), "vscode://file/home/me/tool", "no line for a folder");
  assert.equal(vscodeUrl("/home/me/tool", "a.rs", 0), "vscode://file/home/me/tool/a.rs");
  assert.equal(vscodeUrl("relative/path"), null);
  assert.equal(vscodeUrl(""), null);
  assert.equal(vscodeUrl(null), null);
  assert.equal(vscodeUrl("/home/me/tool", "../../etc/passwd"), null);
});

/** A background with a fake launcher; records the calls and where the tab went. */
function setup(answer) {
  const calls = [];
  const went = [];
  const browser = {
    runtime: { id: "x", getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: {
      query: async () => [],
      get: async (id) => ({ id, index: 0, url: "https://github.com/me/tool/blob/main/src/lib.rs#L12" }),
      update: async (id, props) => went.push([id, props.url]),
      create: async () => assert.fail("no new tab"),
    },
  };
  const bg = createBackground(browser, { timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  bg.daemon.call = async (method, params) => {
    calls.push([method, params]);
    if (answer instanceof Error) throw answer;
    return { result: answer, via: "daemon" };
  };
  return { bg, calls, went };
}

test("the clone the launcher found opens in VS Code at the file and line", async () => {
  const { bg, calls, went } = setup({ found: true, path: "/home/me/src/tool", searched: 3 });
  const result = await bg.runCommand("open-local-clone", { tabId: 5 });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["browser.dev.clone", { host: "github.com", owner: "me", repo: "tool" }]]);
  assert.deepEqual(went, [[5, "vscode://file/home/me/src/tool/src/lib.rs:12"]]);
  assert.match(result.hint, /\/home\/me\/src\/tool/);
});

test("no clone, no launcher or not a repository page: a clear message, nothing opened", async () => {
  const none = setup({ found: false, path: null, searched: 4 });
  const r1 = await none.bg.runCommand("open-local-clone", { tabId: 5 });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /No clone of me\/tool/);
  assert.deepEqual(none.went, []);
  const offline = setup(new Error("no launcher"));
  const r2 = await offline.bg.runCommand("open-local-clone", { tabId: 5 });
  assert.match(r2.error, /launcher/);
  assert.deepEqual(offline.went, []);
  // Local paths are never handed to a web page.
  assert.equal(extensionOnlyMethod("browser.dev.clone"), true);
});
