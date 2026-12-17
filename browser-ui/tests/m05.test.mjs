import test from "node:test";
import assert from "node:assert/strict";

import m05, {
  createTweaker,
  editDistance,
  parseMutation,
  splitNumber,
  suggestProperty,
  tweak,
  validateValue,
} from "../src/capabilities/m05-visual-vibe-tweaker/index.mjs";

/** A minimal document: one `<head>`, `querySelectorAll` backed by a match table. */
function fakeDocument(matches = {}) {
  const head = { children: [], appendChild(el) { this.children.push(el); el.parentNode = this; return el; } };
  return {
    head,
    querySelectorAll(selector) {
      if (selector.includes("!")) throw new SyntaxError("bad selector");
      return { length: matches[selector] ?? 0 };
    },
    createElement(tag) {
      return {
        tag,
        attributes: {},
        textContent: "",
        setAttribute(k, v) { this.attributes[k] = v; },
        remove() { head.children = head.children.filter((c) => c !== this); },
      };
    },
  };
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  };
}

test("m05 sample keeps the documented contract", () => {
  const out = m05.executeSample({});
  assert.deepEqual(out.mutation, { type: "set", selector: ".btn", prop: "color", value: "oklch(70% 0.18 40)" });
  assert.equal(out.undoable, true);
  assert.equal(out.prompt, "Change the color of '.btn' to oklch(70% 0.18 40).");
});

test("m05 prompts describe the net diff against source rules", () => {
  const out = tweak({
    rules: [{ selector: ".btn", source: "button.css:3", declarations: [["color", "red"]] }],
    mutations: [
      { type: "set", selector: ".btn", prop: "color", value: "blue" },
      { type: "set", selector: ".btn", prop: "color", value: "green" },
    ],
  });
  assert.equal(out.prompt, "Change the color of '.btn' from red to green in button.css:3.");
  assert.equal(out.mutations[1].previous, "blue");
  assert.equal(out.patch, ".btn {\n-  color: red;\n+  color: green;\n}");
});

test("m05 undo and redo are exact inverses", () => {
  const base = {
    rules: [{ selector: ".a", declarations: [["color", "red"], ["width", "1px"]] }],
    mutations: [
      { type: "remove", selector: ".a", prop: "width" },
      { type: "set", selector: ".a", prop: "color", value: "blue" },
    ],
  };
  assert.equal(tweak({ ...base, undo: 2 }).css, "");
  assert.equal(tweak({ ...base, undo: 2, redo: 2 }).prompt, tweak(base).prompt);
  assert.equal(tweak({ ...base, undo: 1 }).prompt, "Remove `width: 1px` from '.a'.");
});

test("m05 validation rejects unsafe or ill-typed edits", () => {
  assert.equal(parseMutation({ type: "set", selector: ".a", prop: "colr", value: "red" }).suggestion, "color");
  assert.equal(validateValue("color", "expression(alert(1))").ok, false);
  assert.equal(validateValue("width", "12").ok, false);
  assert.equal(validateValue("width", "0").ok, true);
  assert.deepEqual(validateValue("color", "var(--brand)"), { ok: true, checked: false });
  assert.deepEqual(splitNumber("-1.5E2rem"), [-150, "rem"]);
  assert.equal(splitNumber("rem"), null);
  assert.equal(editDistance("flxe", "flex"), 1);
  assert.equal(suggestProperty("qqqqqq"), null);
});

test("m05 live tweaker previews, batches, undoes, and persists per tab", async () => {
  const doc = fakeDocument({ ".card": 4, ".btn": 1 });
  const storage = memoryStorage();
  const changes = [];
  const t = createTweaker(doc, { storage, onChange: (r) => changes.push(r) });

  let r = t.set(".btn", "color", "#ff4f00");
  const style = doc.head.children[0];
  assert.equal(style.attributes["data-oxidefox"], "m05");
  assert.equal(style.textContent, ".btn {\n  color: #ff4f00;\n}");

  r = t.set(".btn", "color", "nope");
  assert.equal(r.rejected.length, 1, "invalid edits are reported");
  assert.equal(r.mutations.length, 1, "and never enter the stack");

  r = t.batch([".card", ".btn"], "padding", "8px 12px");
  assert.equal(r.mutations.length, 3);
  assert.match(r.prompt, /'\.card' matches 4 elements/);

  r = t.undo();
  assert.equal(r.mutations.length, 2);
  r = t.redo();
  assert.equal(r.mutations.length, 3);

  // A new session in the same tab restores the stack.
  const again = createTweaker(fakeDocument(), { storage });
  assert.equal(again.state().mutations.length, 3);

  let copied = null;
  assert.equal(await t.copyPrompt({ writeText: async (s) => { copied = s; } }), true);
  assert.equal(copied, r.prompt);
  assert.equal(await t.copyPrompt({ writeText: async () => { throw new Error("denied"); } }), false);

  t.dispose();
  assert.equal(doc.head.children.length, 0);
  assert.equal(storage.data.size, 0);
  assert.ok(changes.length >= 5);
});

test("m05 live tweaker survives corrupt storage and throwing consumers", () => {
  const storage = memoryStorage();
  storage.setItem("oxidefox:m05:mutations", "{not json");
  const t = createTweaker(fakeDocument(), {
    storage,
    onChange: () => {
      throw new Error("consumer bug");
    },
  });
  assert.equal(t.set(".x", "width", "10px").undoable, true);
  assert.equal(t.set("a!b", "width", "11px").undoable, true, "unmatchable selectors still edit");
});
