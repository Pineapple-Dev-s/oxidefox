#!/usr/bin/env node
/**
 * lint-js.mjs — a small, dependency-free lint for the JavaScript sources.
 *
 *   node scripts/lint-js.mjs
 *
 * Rules (each finding prints `file:line: rule: text`; exit 1 when any):
 *
 * - `jsdoc`: every `export function|const|class` is preceded by a JSDoc
 *   block (AGENTS.md: JSDoc on exports).
 * - `var`: no `var` declarations.
 * - `debugger`: no `debugger;` statements.
 * - `whitespace`: no trailing spaces or tabs.
 * - `eval`: no `eval(` or `new Function(` (DevTools'
 *   `inspectedWindow.eval` is the documented exception).
 * - `html`: no `innerHTML =`, `outerHTML =` or `insertAdjacentHTML` in the
 *   browser UI: pages build DOM nodes, so page text can never become markup.
 * - `console`: no `console.log` in the browser UI (warnings and errors are
 *   fine).
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Folders linted; the browser UI ones get the stricter rules. */
const UI_ROOTS = ["browser-ui/src", "browser-ui/pages", "browser-ui/sidebar", "browser-ui/background", "browser-ui/devtools", "browser-ui/tests"];
// The workbench site renders escaped JSON as HTML on purpose.
const OTHER_ROOTS = ["browser-ui/workbench", "scripts", "examples"];

/**
 * Lint one file's text.
 * @param {string} text
 * @param {{ ui: boolean }} options `ui`: the browser-UI rules apply
 * @returns {{ line: number, rule: string, text: string }[]}
 */
export function lintText(text, { ui }) {
  const out = [];
  const lines = text.split("\n");
  const add = (i, rule) => out.push({ line: i + 1, rule, text: lines[i].trim().slice(0, 100) });
  lines.forEach((line, i) => {
    // Comments may name what the rules forbid.
    const comment = /^\s*(\*|\/\/|\/\*)/.test(line);
    if (/^export (async )?(function\*?|const|class|let) /.test(line)) {
      let j = i - 1;
      while (j >= 0 && lines[j].trim() === "") j -= 1;
      if (!(lines[j] ?? "").trim().endsWith("*/")) add(i, "jsdoc");
    }
    if (/^\s*var\s/.test(line)) add(i, "var");
    if (/(^|[\s;{])debugger;/.test(line)) add(i, "debugger");
    if (/[ \t]+\r?$/.test(line)) add(i, "whitespace");
    if (comment) return;
    if (/(^|[^.\w])eval\(|new Function\(/.test(line)) add(i, "eval");
    if (ui && /\.(innerHTML|outerHTML)\s*=[^=]|insertAdjacentHTML\(/.test(line)) add(i, "html");
    if (ui && /\bconsole\.log\(/.test(line)) add(i, "console");
  });
  return out;
}

function walk(dir, files) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return files;
  }
  for (const name of names) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else if (/\.m?js$/.test(name)) files.push(path);
  }
  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let findings = 0;
  let checked = 0;
  for (const [roots, ui] of [
    [UI_ROOTS, true],
    [OTHER_ROOTS, false],
  ]) {
    for (const root of roots) {
      for (const file of walk(join(ROOT, root), [])) {
        checked += 1;
        // Tests may log, evaluate probes and build fixtures; the other rules hold.
        const isTest = file.includes(`${join("browser-ui", "tests")}`);
        for (const f of lintText(readFileSync(file, "utf8"), { ui: ui && !isTest })) {
          if (isTest && (f.rule === "jsdoc" || f.rule === "eval")) continue;
          findings += 1;
          console.error(`${relative(ROOT, file)}:${f.line}: ${f.rule}: ${f.text}`);
        }
      }
    }
  }
  console.log(findings === 0 ? `lint-js: ${checked} files clean` : `lint-js: ${findings} finding(s) in ${checked} files`);
  process.exit(findings === 0 ? 0 : 1);
}
