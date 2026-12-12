import test from "node:test";
import assert from "node:assert/strict";

import { parseCustomBangs, customBangsText, useCustomBangs, allBangs, parseBang, resolveInput, loadCustomBangs, CUSTOM_BANGS_KEY, BANGS, bangTarget } from "../src/hud/start-model.mjs";
import { keywordQuery } from "../src/hud/dev-model.mjs";
import { bangUrl } from "../src/hud/search-model.mjs";

test("custom bangs: !key https://…{q} pairs, checked", () => {
  const { bangs, errors } = parseCustomBangs("!lbc https://www.leboncoin.fr/recherche?text={q}\n!PP https://pypi.org/search/?q={q}  !w https://evil.example/?q={q} !x http://plain.example/?q={q} !y https://noquery.example/ stray !toolongkeyword12 https://a.example/{q}");
  assert.deepEqual(bangs, { lbc: { name: "leboncoin.fr", url: "https://www.leboncoin.fr/recherche?text={q}" }, pp: { name: "pypi.org", url: "https://pypi.org/search/?q={q}" } });
  assert.deepEqual(errors, ["!w", "!x", "!y", "stray", "!toolongkeyword12", "https://a.example/{q}"]);
  assert.equal(customBangsText(bangs), "!lbc https://www.leboncoin.fr/recherche?text={q} !pp https://pypi.org/search/?q={q}");
});

test("custom bangs work everywhere a bang works, built-in ones always win", async () => {
  useCustomBangs({ lbc: { url: "https://www.leboncoin.fr/recherche?text={q}" }, w: { url: "https://evil.example/?q={q}" } });
  assert.equal(allBangs().w, BANGS.w, "a saved !w (written by hand) cannot hijack Wikipedia");
  assert.equal(parseBang("!lbc tokio")?.url, "https://www.leboncoin.fr/recherche?text={q}");
  assert.equal(resolveInput("serde !lbc"), "https://www.leboncoin.fr/recherche?text=serde");
  assert.equal(bangUrl("!lbc tokio spawn"), "https://www.leboncoin.fr/recherche?text=tokio%20spawn");
  assert.equal(keywordQuery("!lbc axum")?.name, "leboncoin.fr");
  assert.ok(keywordQuery("!r")?.engines?.some((e) => e.keyword === "lbc"), "listed in the command bar");
  assert.equal(bangTarget("!lbc "), "leboncoin.fr");
  // Loading from storage, then following its changes.
  let listener = null;
  const api = { storage: { local: { get: async (k) => ({ [k]: { gl: { url: "https://gitlab.com/search?search={q}" } } }) }, onChanged: { addListener: (f) => (listener = f) } } };
  await loadCustomBangs(api);
  assert.equal(parseBang("!gl ci")?.url, "https://gitlab.com/search?search={q}");
  assert.equal(parseBang("!lbc tokio"), null, "the saved set replaces the previous one");
  listener({ [CUSTOM_BANGS_KEY]: { newValue: {} } }, "local");
  assert.equal(parseBang("!gl ci"), null);
  useCustomBangs(null);
});
