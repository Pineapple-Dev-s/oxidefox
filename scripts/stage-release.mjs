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
 *   OxideFox.app          macOS: double-click launcher with the OxideFox icon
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
export const HUD_RUNTIME = ["manifest.json", "_locales", "background", "sidebar", "devtools", "pages", "icons", "src", "wallpapers"];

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

// macOS: a double-clickable OxideFox.app with the OxideFox icon, which
// starts the launcher next to it (the engine is the installed Firefox).
if (target.startsWith("macos")) {
  const app = join(stage, "OxideFox.app", "Contents");
  mkdirSync(join(app, "MacOS"), { recursive: true });
  mkdirSync(join(app, "Resources"), { recursive: true });
  cpSync(join(ROOT, "engine/branding/oxidefox.icns"), join(app, "Resources", "OxideFox.icns"));
  writeFileSync(join(app, "MacOS", "OxideFox"), '#!/bin/sh\n# Starts the OxideFox launcher that sits next to OxideFox.app.\nhere="$(cd "$(dirname "$0")/../../.." && pwd)"\nexec "$here/oxidefox" launch "$@"\n');
  chmodSync(join(app, "MacOS", "OxideFox"), 0o755);
  const short = version.replace(/^v/, "").replace(/-.*$/, "");
  writeFileSync(
    join(app, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>OxideFox</string>
  <key>CFBundleDisplayName</key><string>OxideFox</string>
  <key>CFBundleIdentifier</key><string>dev.oxidefox.launcher</string>
  <key>CFBundleExecutable</key><string>OxideFox</string>
  <key>CFBundleIconFile</key><string>OxideFox</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${short}</string>
  <key>CFBundleVersion</key><string>${short}</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`,
  );
}

// Docs.
cpSync(join(ROOT, "LICENSE"), join(stage, windows ? "LICENSE.txt" : "LICENSE"));
const macos = target.startsWith("macos");
const start = windows
  ? "Double-cliquez sur OxideFox.cmd"
  : macos
    ? "Double-cliquez sur OxideFox.app (la première fois : clic droit > Ouvrir, l'application n'est pas encore notarisée) ou lancez ./oxidefox-launch.sh"
    : "Lancez ./oxidefox-launch.sh";
const startEn = windows
  ? "Double-click OxideFox.cmd"
  : macos
    ? "Double-click OxideFox.app (the first time: right-click > Open, the app is not notarized yet) or run ./oxidefox-launch.sh"
    : "Run ./oxidefox-launch.sh";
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
