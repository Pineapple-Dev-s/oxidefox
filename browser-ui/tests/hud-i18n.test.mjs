import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { translate, HUD_FR } from "../src/hud/hud-i18n.mjs";
import { COMMANDS } from "../src/capabilities/m11-raycast-command-bar/index.mjs";

test("the HUD speaks French on a French browser, English otherwise", () => {
  assert.equal(translate("Copied", "fr-FR"), "Copié");
  assert.equal(translate("Copied", "en-US"), "Copied");
  assert.equal(translate("Something new", "fr"), "Something new");
  assert.equal(translate(42, "fr"), 42);
  assert.equal(translate("Inserted “Login”", "fr"), "« Login » inséré");
  assert.equal(translate("Filled 1 field with deterministic test data", "fr"), "1 champ rempli avec des données de test");
  assert.equal(translate("Filled 3 fields with deterministic test data", "fr"), "3 champs remplis avec des données de test");
  assert.equal(translate("Page copied as Markdown (120 characters, 4 links, cut)", "fr"), "Page copiée en Markdown (120 caractères, 4 liens, tronquée)");
  assert.equal(translate("Saved “x” to the vault (and the daemon)", "fr"), "« x » enregistré dans le coffre (et dans le démon)");
});

test("every command of the command bar has a French title", () => {
  for (const command of COMMANDS) assert.ok(HUD_FR[command.title], `${command.title} is translated`);
});

test("the sidebar's French: exact strings, sentences with numbers, names left alone", async () => {
  const { SIDEBAR_FR, translateText } = await import("../src/hud/sidebar-i18n.mjs");
  assert.equal(translateText("Library", "fr-FR"), "Bibliothèque");
  assert.equal(translateText("Library", "en-US"), "Library");
  assert.equal(translateText("Library", "fr-CA"), "Bibliothèque", "regional French (fr-CA, fr-BE, fr-CH) is French");
  assert.equal(translate("Copied", "fr-BE"), "Copié");
  assert.equal(translateText("Library", "frr"), "Library", "North Frisian is not French");
  assert.equal(translateText("Vault ", "fr"), "Coffre ", "spaces around the text are kept");
  assert.equal(translateText("3 tabs · 01/12/2026 10:00 · opens at every start", "fr"), "3 onglets · 01/12/2026 10:00 · s'ouvre à chaque démarrage");
  assert.equal(translateText("1 tabs · hier", "fr"), "1 onglet · hier");
  assert.equal(translateText("1 tab · hier", "fr"), "1 onglet · hier");
  assert.equal(translateText("1 bookmark no longer answers (404, 410 or no server).", "fr"), "1 favori ne répond plus (404, 410 ou serveur absent).");
  assert.equal(translateText("All 12 bookmarks answer.", "fr"), "Les 12 favoris répondent.");
  assert.equal(translateText("not from addons.mozilla.org · last update 2024-02-01 · admin", "fr"), "hors d'addons.mozilla.org · dernière mise à jour 2024-02-01 · admin");
  assert.equal(translateText("Saved “Factures”.", "fr"), "« Factures » enregistré.");
  assert.equal(translateText("Some page title", "fr"), "Some page title");
  for (const [en, fr] of Object.entries(SIDEBAR_FR)) assert.ok(fr && fr !== en || ["Agents", "Sessions", "Extensions"].includes(en), `${en} is translated`);
});

test("every fixed English string of the sidebar page has its French", async () => {
  const { SIDEBAR_FR } = await import("../src/hud/sidebar-i18n.mjs");
  const html = await readFile(new URL("../sidebar/sidebar.html", import.meta.url), "utf8");
  const body = html.split("<body>")[1].replace(/<code>[\s\S]*?<\/code>/g, "<code></code>").replace(/<(pre|footer)[\s\S]*?<\/\1>/g, "");
  const texts = [...body.matchAll(/>([^<>]*[A-Za-z][^<>]*)</g)].map((m) => m[1].trim()).filter(Boolean);
  const attrs = [...body.matchAll(/\s(?:title|placeholder|aria-label)="([^"]*[A-Za-z][^"]*)"/g)].map((m) => m[1]);
  const skip = new Set(["OxideFox", "Docker", "Git", "https://reference.example", "C:\\Users\\you\\Projects\\app"]);
  const missing = [...texts, ...attrs].filter((t) => !skip.has(t) && !SIDEBAR_FR[t]);
  assert.deepEqual(missing, []);
});

test("OxideFox's own commands have French titles too", async () => {
  const { HUD_COMMANDS } = await import("../src/hud/dev-model.mjs");
  for (const command of HUD_COMMANDS) assert.ok(HUD_FR[command.title], `${command.title} is translated`);
  assert.equal(translate("API Sandbox (send HTTP requests, no cookies)", "fr-FR"), "Bac à sable d'API (requêtes HTTP, sans cookies)");
});
