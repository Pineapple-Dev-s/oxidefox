#!/usr/bin/env node
/**
 * stage-release.mjs — assemble one OxideFox release folder (zero deps).
 *
 *   node scripts/stage-release.mjs --version v0.2.0 --target windows-x64 \
 *     --bin target/release/oxidefox.exe --out dist
 *
 * produces `dist/OxideFox-<version>-<target>/` with:
 *   oxidefox(.exe)        the CLI + daemon (std-only Rust)
 *   browser-ui/           the HUD extension (runtime files only)
 *   OxideFox.cmd/.ps1     Windows launchers   — or —   oxidefox-launch.sh
 *   LISEZ-MOI.txt         quick start (French and English)
 *   LICENSE
 *
 * Archiving is left to the caller (Compress-Archive, tar, zip).
 */

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, chmodSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Files and folders of browser-ui/ that the extension needs at runtime. */
export const HUD_RUNTIME = ["manifest.json", "background", "sidebar", "devtools", "pages", "icons", "src"];

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const version = opt("version", `v${JSON.parse(readFileSync(join(ROOT, "browser-ui/manifest.json"), "utf8")).version}`);
const target = opt("target", `${process.platform}-${process.arch}`);
const bin = resolve(opt("bin", join(ROOT, "target/release", process.platform === "win32" ? "oxidefox.exe" : "oxidefox")));
const out = resolve(opt("out", join(ROOT, "dist")));
const windows = target.startsWith("windows");

if (!existsSync(bin)) {
  console.error(`stage-release: binary not found: ${bin} (run cargo build --release -p oxidefox-cli)`);
  process.exit(1);
}

const name = `OxideFox-${version}-${target}`;
const stage = join(out, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

const crlf = (text) => text.replace(/\r?\n/g, "\r\n");

// Binary.
const binName = windows ? "oxidefox.exe" : "oxidefox";
cpSync(bin, join(stage, binName));
if (!windows) chmodSync(join(stage, binName), 0o755);

// HUD extension.
for (const entry of HUD_RUNTIME) cpSync(join(ROOT, "browser-ui", entry), join(stage, "browser-ui", entry), { recursive: true });

// Launchers.
if (windows) {
  for (const file of ["OxideFox.ps1", "OxideFox.cmd"]) {
    writeFileSync(join(stage, file), crlf(readFileSync(join(ROOT, "scripts/windows", file), "utf8")));
  }
} else {
  cpSync(join(ROOT, "scripts/launch-gecko.sh"), join(stage, "oxidefox-launch.sh"));
  chmodSync(join(stage, "oxidefox-launch.sh"), 0o755);
}

// Docs.
cpSync(join(ROOT, "LICENSE"), join(stage, windows ? "LICENSE.txt" : "LICENSE"));
const start = windows ? "Double-cliquez sur OxideFox.cmd" : "Lancez ./oxidefox-launch.sh";
const startEn = windows ? "Double-click OxideFox.cmd" : "Run ./oxidefox-launch.sh";
const readme = `OxideFox ${version} (${target})
${"=".repeat(20 + version.length + target.length)}

FRANÇAIS
--------
OxideFox fonctionne par-dessus Firefox : il faut Firefox installé
(Firefox Developer Edition recommandé ; Nightly, ESR et la version
classique fonctionnent aussi).${windows ? "\nSi Firefox est absent, le lanceur propose de télécharger l'installateur\nofficiel de Firefox Developer Edition depuis mozilla.org." : ""}

1. Extrayez TOUTE l'archive dans un dossier.
2. ${start}.
3. Firefox s'ouvre avec un profil OxideFox séparé (votre Firefox
   habituel n'est pas touché), le daemon Rust et le HUD.

Raccourcis : Alt+K barre de commandes · Alt+Shift+H panneau HUD ·
Alt+Clic voler un élément · Alt+X audit anti-slop · Alt+T remplir le
formulaire · Alt+Shift+Z mode Zen · DevTools > onglet « OxideFox ».

Fermez Firefox pour arrêter OxideFox.

Version préliminaire : signalez les problèmes sur
https://github.com/Pineapple-Dev-s/oxidefox/issues

ENGLISH
-------
OxideFox runs on top of Firefox: Firefox must be installed (Developer
Edition recommended; Nightly, ESR and release work too).

1. Extract the WHOLE archive into a folder.
2. ${startEn}.
3. Firefox opens with a separate OxideFox profile (your usual Firefox is
   untouched), the Rust daemon, and the HUD.

Close Firefox to stop OxideFox. This is a preview release.
`;
writeFileSync(join(stage, "LISEZ-MOI.txt"), windows ? crlf(readme) : readme);

const size = (p) => {
  const s = statSync(p);
  return s.isDirectory() ? 0 : s.size;
};
console.log(`staged ${name}/ (${basename(bin)} ${(size(join(stage, binName)) / 1e6).toFixed(1)} MB, browser-ui, launchers)`);
console.log(stage);
