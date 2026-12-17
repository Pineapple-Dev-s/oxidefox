/**
 * eslint.config.mjs — ESLint's recommended rules over browser-ui and the
 * scripts, without adding a dependency to the repository.
 *
 * ESLint is installed outside the tree (CI does it in a temporary folder) and
 * this file loads its rule set from there:
 *
 *   npm install --prefix /tmp/eslint eslint@9 @eslint/js@9 globals@15
 *   ESLINT_HOME=/tmp/eslint /tmp/eslint/node_modules/.bin/eslint \
 *     -c scripts/eslint.config.mjs browser-ui scripts
 *
 * scripts/lint-js.mjs stays the rule book for project conventions (JSDoc,
 * no eval, no HTML injection); this adds the generic mistakes (unused
 * variables, needless escapes, unreachable code, misleading regexes).
 */

import { join } from "node:path";
import { pathToFileURL } from "node:url";

const home = process.env.ESLINT_HOME;
if (!home) {
  throw new Error("set ESLINT_HOME to the folder where eslint, @eslint/js and globals are installed");
}

/**
 * Import a package installed under ESLINT_HOME.
 * @param {string} entry path inside node_modules
 * @returns {Promise<any>} the module's default export
 */
async function load(entry) {
  return (await import(pathToFileURL(join(home, "node_modules", entry)).href)).default;
}

const js = await load("@eslint/js/src/index.js");
const globals = await load("globals/index.js");

export default [
  { ignores: ["**/node_modules/**", "_site/**", "target/**", "browser-ui/vendor/**"] },
  js.configs.recommended,
  {
    files: ["**/*.mjs", "**/*.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node, browser: "readonly", chrome: "readonly" },
    },
    rules: {
      // `const { drop: _drop, ...rest } = o` is how a key is left out.
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", varsIgnorePattern: "^_" }],
      // Empty catch blocks are deliberate (best-effort UI calls) and lint-js
      // already reviews them.
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
];
