import { test } from "node:test";
import assert from "node:assert/strict";

test("context menus speak French on a French browser", async () => {
  const { MENUS, MENU_TITLES_FR, menuTitle } = await import("../src/hud/protocol.mjs");
  for (const menu of MENUS) assert.ok(MENU_TITLES_FR[menu.id], `${menu.id} has a French title`);
  assert.equal(menuTitle("steal-element", "x", "fr-FR"), MENU_TITLES_FR["steal-element"]);
  assert.equal(menuTitle("steal-element", "Steal", "en-US"), "Steal");
  assert.equal(menuTitle("unknown", "Fallback", "fr"), "Fallback");
  assert.equal(menuTitle("search-with", "x", "fr").includes("%s"), true);
});
