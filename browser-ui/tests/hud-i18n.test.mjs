import { test } from "node:test";
import assert from "node:assert/strict";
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
