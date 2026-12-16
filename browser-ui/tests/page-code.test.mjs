// X04: code the HUD runs in a page (tabs.executeScript, contentScripts,
// inspectedWindow.eval) never splices page, agent or user text in raw: every
// value goes through JSON.stringify, or is a numeric constant. The only code
// run as written is the user's own snippet, wrapped.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { notePrompt } from "../src/hud/notes-model.mjs";
import { wrapScript } from "../src/hud/snippet-model.mjs";
import { navigatorOverrideCode } from "../src/hud/site-compat.mjs";
import { HASH_LINES_PROBE } from "../src/hud/download-model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const HOSTILE = ["\");alert(1);//", "`${alert(1)}`", "\u2028\u2029</script>", "'\\\n})();alert(1);(()=>{"];

test("built page code keeps hostile text as data", () => {
  for (const text of HOSTILE) {
    const asked = [];
    new Function("prompt", `return ${notePrompt(text, text)};`)((q, c) => asked.push([q, c]));
    assert.deepEqual(asked, [[text, text]], "note prompt");

    const logged = [];
    new Function("console", wrapScript({ name: text, code: "throw new Error('x');" }))({ error: (label) => logged.push(label) });
    assert.deepEqual(logged, [`[OxideFox snippet] ${text}:`], "snippet name");

    const proto = {};
    const window = { wrappedJSObject: { Navigator: { prototype: proto } } };
    new Function("window", "exportFunction", navigatorOverrideCode(`Mozilla/${text}`))(window, (f) => f);
    assert.equal(Object.getOwnPropertyDescriptor(proto, "userAgent").get(), `Mozilla/${text}`, "user agent");
  }
});

test("the page probes are fixed text, and every executeScript code is a constant, a JSON.stringify or a known builder", async () => {
  assert.doesNotMatch(HASH_LINES_PROBE, /\$\{/);
  const dir = join(here, "..", "src", "hud");
  const builders = new Set(["wrapScript", "notePrompt", "navigatorOverrideCode"]);
  let checked = 0;
  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".mjs"))) {
    const source = await readFile(join(dir, name), "utf8");
    for (const m of source.matchAll(/(?:executeScript|register)\?*\.?\(?[^;]*?\bcode: ("(?:[^"\\]|\\.)*"|[^,}\]]+)/g)) {
      checked++;
      const expr = m[1].trim();
      if (/^[A-Z][A-Z0-9_]*$/.test(expr) || /^"[^"]*"$/.test(expr)) continue;
      const call = expr.match(/^([A-Za-z]+)\(/);
      if (call && builders.has(call[1])) continue;
      if (expr.startsWith("`")) {
        // A template: only UPPER_CASE constants inside.
        const end = source.indexOf("`", m.index + m[0].indexOf("`") + 1);
        const template = source.slice(m.index + m[0].indexOf("`"), end + 1);
        for (const [, inner] of template.matchAll(/\$\{([^}]*)\}/g)) assert.match(inner.trim(), /^[A-Z][A-Z0-9_]*$/, `${name}: \${${inner}} in page code`);
        continue;
      }
      assert.fail(`${name}: page code built from ${expr}`);
    }
  }
  assert.ok(checked >= 8, `only ${checked} page-code sites found`);
});
