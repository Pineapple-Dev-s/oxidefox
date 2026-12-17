import test from "node:test";
import assert from "node:assert/strict";

import { mutants, codeOnly } from "../../scripts/mutate.mjs";

test("mutation testing: one operator per mutant, never inside text or comments", () => {
  assert.equal(codeOnly('if (a === "x === y") return 1; // a && b'), 'if (a === "       ") return 1;          ');
  const source = ["/** a <= b in a comment */", 'import x from "y";', "export const f = (a, b) => a <= b && ok === true;", 'const s = "a || b";'].join("\n");
  const list = mutants(source);
  assert.deepEqual(
    list.map((m) => `${m.line}:${m.from}>${m.to}`),
    ["3:===>!==", "3:<=><", "3:&&>||", "3:true>false"],
  );
  assert.equal(list[1].source.split("\n")[2], "export const f = (a, b) => a < b && ok === true;");
  assert.equal(list[1].source.split("\n").length, 4, "the rest of the file unchanged");
});
