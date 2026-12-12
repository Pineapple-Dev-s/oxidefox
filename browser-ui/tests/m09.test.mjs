import test from "node:test";
import assert from "node:assert/strict";

import m09, {
  Trie,
  Vault,
  builtinEntries,
  createVault,
  entryFromJson,
  fuzzyMatch,
  insertText,
  installVaultShortcut,
  lookup,
  preview,
  tokensWithOffsets,
} from "../src/capabilities/m09-skills-prompt-vault/index.mjs";
import m02 from "../src/capabilities/m02-skill-extractor/index.mjs";

const names = (out) => out.results.map((r) => r.name);

test("m09 sample keeps the documented contract", () => {
  const out = m09.executeSample({});
  assert.ok(out.latencyMs < 2);
  assert.equal(out.index, "rust-trie");
  assert.equal(out.query, "button");
  assert.equal(out.entries, 16);
  assert.deepEqual(
    { name: out.entry.name, kind: out.entry.kind },
    { name: "button.md", kind: "snippet" },
  );
  assert.match(out.entry.body, /^# Button/);
});

test("m09 trie lookup walks prefixes of names and tags", () => {
  const vault = new Vault(builtinEntries());
  const [ids, visited] = vault.trie.prefix("butt");
  assert.deepEqual([...ids].sort((a, b) => a - b).map((i) => vault.entries[i].name), [
    "button.md",
    "button-group.md",
    "icon-button.md",
  ]);
  assert.ok(visited > 4);
  assert.equal(vault.trie.prefix("zzz")[0].size, 0);
  const tiny = Trie.build([{ name: "a-b", tags: ["ab"] }]);
  assert.equal(tiny.words, 3);
});

test("m09 ranking order is exact > prefix > token > substring > fuzzy", () => {
  const out = lookup({ query: "button" });
  assert.deepEqual(out.results.map((r) => r.match), ["exact", "prefix", "token"]);
  assert.equal(lookup({ query: "utton" }).results[0].match, "substring");
  assert.equal(lookup({ query: "mdldlg" }).results[0].match, "fuzzy");
  assert.deepEqual(names(lookup({ query: "rule: oklch" })), ["oklch-only-colors.md"]);
  assert.deepEqual(tokensWithOffsets("Icon-Button.md"), [["icon", 0], ["button", 5], ["md", 12]]);
  assert.deepEqual(fuzzyMatch("ab", "a-b")[1], [0, 2]);
});

test("m09 empty queries and misses stay helpful", () => {
  const empty = lookup({ query: "", limit: 3 });
  assert.deepEqual(empty.results.map((r) => r.match), ["pinned", "pinned", "pinned"]);
  assert.equal(empty.truncated, true);
  const miss = lookup({ query: "lyaout" });
  assert.equal(miss.entry, null);
  assert.equal(miss.suggestion, "layout");
  assert.equal(lookup({ query: "*(" }).total, 0, "special characters are inert");
});

test("m09 accepts m02 results and validates entries", () => {
  const skill = m02.executeSample({});
  const out = lookup({ query: "oxidefox design", entries: [skill] });
  assert.equal(out.entry.body, skill.vaultEntry.body);
  assert.equal(entryFromJson({ name: "x", kind: "prompt" }).ok, false);
  assert.equal(preview("---\nname: x\n---\n# T\n\nBody"), "Body");
});

test("m09 live vault measures latency, pins, tracks recents, persists locally", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  let t = 0;
  const vault = createVault({ storage, now: () => (t += 0.25) });
  const first = vault.search("button");
  assert.equal(first.measuredMs, 0.25);
  assert.equal(first.withinBudget, true);

  assert.equal(vault.add({ name: "hero.md", kind: "snippet", tags: ["landing"], body: "# Hero\n\nBig headline." }).ok, true);
  assert.equal(vault.size, 17);
  vault.pin("hero.md");
  vault.unpin("button.md");
  vault.get("toast.md");
  const empty = vault.search("");
  assert.deepEqual(empty.results.slice(0, 4).map((r) => [r.name, r.match]), [
    ["oxidefox-design-system.md", "pinned"],
    ["oklch-only-colors.md", "pinned"],
    ["hero.md", "pinned"],
    ["toast.md", "recent"],
  ]);

  const restored = createVault({ storage });
  assert.equal(restored.size, 17);
  assert.equal(restored.search("").results[0].name, "oxidefox-design-system.md");
  assert.equal(restored.remove("HERO.md"), true);
  assert.equal(restored.size, 16);
});

test("m09 inserts snippets as text and installs the shortcut", () => {
  const field = {
    value: "ab",
    selectionStart: 1,
    selectionEnd: 1,
    events: [],
    dispatchEvent(e) { this.events.push(e.type); },
  };
  assert.equal(insertText(field, "<b>X</b>"), true);
  assert.equal(field.value, "a<b>X</b>b");
  assert.deepEqual(field.events, ["input"]);
  assert.equal(insertText({}, "x"), false);

  const vault = createVault();
  const target = { value: "", dispatchEvent() {} };
  assert.equal(vault.insertSnippet(target, "focus-visible.md"), true);
  assert.match(target.value, /^# Rule — focus visible/);

  const listeners = {};
  const doc = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
  };
  let opened = 0;
  const uninstall = installVaultShortcut(doc, () => { opened += 1; });
  const key = (props) => ({ preventDefault() {}, key: "S", shiftKey: true, ...props });
  listeners.keydown(key({ metaKey: true }));
  listeners.keydown(key({ ctrlKey: true }));
  listeners.keydown(key({ ctrlKey: true, shiftKey: false }));
  assert.equal(opened, 2);
  uninstall();
  assert.equal(listeners.keydown, undefined);
});

test("vault editor: the form becomes a valid entry or a clear error", async () => {
  const { vaultDraft } = await import("../src/hud/vault-store.mjs");
  const ok = vaultDraft({ name: "  Team   rule ", kind: "Rule", tags: "Team, review , team, code style", body: "Always add tests." });
  assert.deepEqual(ok, { ok: true, entry: { name: "Team rule", kind: "rule", tags: ["team", "review", "code-style"], body: "Always add tests." } });
  assert.equal(vaultDraft({ kind: "rule", body: "x" }).ok, false);
  assert.match(vaultDraft({ name: "a", kind: "macro", body: "x" }).error, /skill, rule or snippet/);
  assert.match(vaultDraft({ name: "a", kind: "skill", body: "  " }).error, /text/);
  assert.match(vaultDraft({ name: "a", kind: "skill", body: "x", tags: Array.from({ length: 17 }, (_, i) => `t${i}`).join(",") }).error, /16 tags/);
  // What the editor saves is accepted by the vault itself.
  const { createVault } = await import("../src/capabilities/m09-skills-prompt-vault/index.mjs");
  const vault = createVault({});
  assert.equal(vault.add(ok.entry).ok, true);
  assert.equal(vault.get("team rule").body, "Always add tests.");
  const sidebar = await import("node:fs").then((fs) => fs.readFileSync(new URL("../sidebar/sidebar.mjs", import.meta.url), "utf8"));
  assert.match(sidebar, /mountVault\(/);
});
