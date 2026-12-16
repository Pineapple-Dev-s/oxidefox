import test from "node:test";
import assert from "node:assert/strict";

import m09, {
  Trie,
  Vault,
  builtinEntries,
  createVault,
  editDistance,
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

test("m09 searches a vault of 1,000 entries in under 2 ms (median, real clock, best of three rounds)", () => {
  const entries = Array.from({ length: 1000 }, (_, i) => ({
    name: `skill-${i}.md`,
    kind: ["skill", "rule", "snippet"][i % 3],
    tags: [`tag${i % 40}`],
    body: `# Skill ${i}\n\nHow to build component number ${i} with tokens, layout and colour rules ${i % 97}.`,
  }));
  const vault = createVault({ entries });
  assert.ok(vault.size >= 1000, String(vault.size));
  // A hit, a token, a prefix, several words, a miss (the "did you mean"
  // path) and the empty query the vault opens with.
  const queries = ["button", "layout", "skill-49", "tag7", "colour rules 42", "zzz", ""];
  // Other test files run at the same time on a shared runner: each query
  // keeps its best median over three rounds (contention only adds time).
  const round = () =>
    queries.map((q) => {
      for (let i = 0; i < 3; i += 1) vault.search(q);
      const times = Array.from({ length: 15 }, () => vault.search(q).measuredMs).sort((a, b) => a - b);
      return times[7];
    });
  const rounds = [round(), round(), round()];
  const medians = queries.map((_, i) => Math.min(...rounds.map((r) => r[i])));
  const overall = [...medians].sort((a, b) => a - b)[medians.length >> 1];
  console.log(`m09 1,000 entries: median ${overall.toFixed(2)} ms (${queries.map((q, i) => `${q || "(empty)"} ${medians[i].toFixed(2)}`).join(", ")})`);
  assert.ok(overall < 2, `median ${overall} ms`);
  assert.ok(Math.max(...medians) < 10, `slowest query ${Math.max(...medians)} ms`);
});

test("m09 edit distance stops at its bound", () => {
  assert.equal(editDistance("layout", "lyaout"), 1);
  assert.equal(editDistance("layout", "lyaout", 2), 1);
  assert.equal(editDistance("zzz", "skill", 2), 3, "past the bound");
  assert.equal(editDistance("a", "abcd", 2), 3, "a length gap alone");
  assert.equal(editDistance("kitten", "sitting"), 3);
  assert.equal(editDistance("kitten", "sitting", 2), 3);
  assert.equal(editDistance("", "ab"), 2);
});
