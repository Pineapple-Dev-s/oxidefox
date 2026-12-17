import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildForm, displayValue, sameValue, controlKind, parseField, changes, LABELS, GROUPS, CUSTOM, backupRows, humanSize, exportConfig, importValues, matchesQuery, fold, releasePage, RELEASES, diagnosticReport, validateField, isPreview, RANGES, aboutLine, memoryLine, engineAgeWarning, blockerMissingWarning } from "../src/hud/settings-model.mjs";
import { createBackground, KEYS, RESTORE_WINDOW_MS } from "../src/hud/background.mjs";
import { MSG } from "../src/hud/protocol.mjs";

const SNAPSHOT = {
  path: "/tmp/config.json",
  restartNeeded: false,
  config: { theme: "dark", accent: "#ff4f00", vertical_tabs: true, doh: "https://doh.example/dns-query", daemon_port: 9477, prefs: {}, future_key: "x" },
  keys: [
    { key: "theme", help: "chrome colour scheme", values: "dark | light | system", options: [{ value: "dark", label: "Nocturne (dark)" }, { value: "light", label: "Paper (light)" }] },
    { key: "accent", help: "accent colour", values: "#rrggbb" },
    { key: "vertical_tabs", help: "tabs in a sidebar", values: "true | false" },
    { key: "doh", help: "DNS over HTTPS", values: "off | …", options: [{ value: "off", label: "Off" }, { value: "quad9", label: "quad9" }] },
    { key: "daemon_port", help: "port", values: "1024–65535" },
    { key: "prefs", help: "extra prefs", values: "{…}" },
    { key: "future_key", help: "a key this HUD does not know yet", values: "text" },
  ],
};

test("form: groups, controls, translated options, custom values kept, unknown keys appended", () => {
  const form = buildForm(SNAPSHOT, "fr");
  assert.deepEqual(form.map((g) => g.id), ["look", "privacy", "advanced"]);
  const fields = Object.fromEntries(form.flatMap((g) => g.fields).map((f) => [f.key, f]));
  assert.equal(fields.theme.kind, "select");
  assert.equal(fields.theme.options[0].label, "Nocturne (sombre)");
  assert.equal(fields.accent.kind, "color");
  assert.equal(fields.vertical_tabs.kind, "toggle");
  assert.equal(fields.daemon_port.kind, "number");
  assert.equal(fields.prefs.kind, "json");
  assert.ok(fields.doh.options.some((o) => o.value === "https://doh.example/dns-query"), "custom DoH URL stays selectable");
  assert.equal(fields.doh.options[0].label, "Désactivé");
  assert.ok(!fields.theme.options.some((o) => o.value === CUSTOM), "only search offers a custom value");
  assert.equal(form.at(-1).fields.at(-1).key, "future_key");
  assert.equal(fields.theme.label, LABELS.fr.keys.theme);
  assert.equal(buildForm(SNAPSHOT, "en")[0].title, "Appearance");
  assert.deepEqual(buildForm(null, "en"), []);
});

test("form: a changed setting shows its default; an unchanged one does not", () => {
  const snap = structuredClone(SNAPSHOT);
  snap.keys[0].default = "light";
  snap.keys[2].default = true;
  snap.keys[5].default = {};
  const fields = Object.fromEntries(buildForm(snap, "fr").flatMap((g) => g.fields).map((f) => [f.key, f]));
  assert.equal(fields.theme.isDefault, false);
  assert.equal(fields.theme.defaultValue, "light");
  assert.equal(fields.theme.defaultLabel, "Paper (clair)");
  assert.equal(fields.vertical_tabs.isDefault, true);
  assert.equal(fields.prefs.isDefault, true, "objects compare by content");
  assert.equal(fields.accent.isDefault, true, "no default known: nothing to show");
  assert.equal(displayValue(false, undefined, "fr"), "Désactivé");
  assert.equal(displayValue(true, undefined, "en"), "On");
  assert.ok(sameValue({ a: 1 }, { a: 1 }) && !sameValue(1, 2));
  assert.equal(typeof LABELS.fr.defaultIs("x"), "string");
});

test("labels exist for every grouped key in both languages", () => {
  for (const lang of ["fr", "en"]) {
    for (const group of GROUPS) {
      assert.ok(LABELS[lang].groups[group.id], `${lang} group ${group.id}`);
      for (const key of group.keys) assert.ok(LABELS[lang].keys[key], `${lang} ${key}`);
    }
  }
  assert.deepEqual(Object.keys(LABELS.fr).sort(), Object.keys(LABELS.en).sort());
});

test("field parsing and change sets", () => {
  assert.equal(controlKind("x", "a", []), "text");
  assert.deepEqual(parseField("toggle", true), { ok: true, value: true });
  assert.deepEqual(parseField("number", "9500"), { ok: true, value: 9500 });
  assert.equal(parseField("number", "95.5").ok, false);
  assert.deepEqual(parseField("json", '{"a":1}'), { ok: true, value: { a: 1 } });
  assert.equal(parseField("json", "[1]").ok, false);
  assert.equal(parseField("json", "{").ok, false);
  assert.deepEqual(parseField("text", "  https://x.org  "), { ok: true, value: "https://x.org" });
  assert.deepEqual(
    changes({ theme: "dark", prefs: { b: 1, a: 2 }, drm: false }, { theme: "dark", prefs: { a: 2, b: 1 }, drm: true }),
    { drm: true },
  );
});

test("settings page: no inline scripts, wired as the options page", () => {
  const html = readFileSync(new URL("../pages/settings.html", import.meta.url), "utf8");
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html));
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.options_ui.page, "pages/settings.html");
  assert.ok(manifest.permissions.includes("sessions"));
});

function fakeBrowser({ windows = [], closed = [] } = {}) {
  const store = {};
  const removed = [];
  const restored = [];
  return {
    store,
    removed,
    restored,
    runtime: { onMessage: { addListener() {} } },
    storage: {
      local: {
        get: async (k) => (k in store ? { [k]: store[k] } : {}),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => delete store[k],
      },
      managed: { get: async () => ({}) },
    },
    windows: { getAll: async () => windows, remove: async (id) => removed.push(id) },
    sessions: { getRecentlyClosed: async () => closed, restore: async (id) => restored.push(id) },
  };
}

test("restart: refused without the launcher, closes every window with it", async () => {
  const browser = fakeBrowser({ windows: [{ id: 1 }, { id: 2, focused: true }, { id: 3 }] });
  const bg = createBackground(browser, { now: () => 1000 });
  const offline = await bg.handleMessage({ type: MSG.RESTART_BROWSER }, {});
  assert.equal(offline.ok, false);
  assert.match(offline.error, /launcher/);
  assert.deepEqual(browser.removed, []);

  bg.daemon.call = async (method) => ({ result: method === "browser.restart" ? { restarting: true } : null, via: "daemon" });
  const reply = await bg.handleMessage({ type: MSG.RESTART_BROWSER }, {});
  assert.deepEqual(reply, { ok: true, restarting: true, windows: 3 });
  assert.deepEqual(browser.removed, [1, 3, 2], "the focused window closes last");
  assert.deepEqual(browser.store[KEYS.restore], { count: 2, at: 1000 });
});

test("restore after restart: reopens the extra windows once, only when fresh", async () => {
  const closed = [{ window: { sessionId: "w3" } }, { tab: { sessionId: "t" } }, { window: { sessionId: "w1" } }, { window: { sessionId: "old" } }];
  const browser = fakeBrowser({ closed });
  browser.store[KEYS.restore] = { count: 2, at: 0 };
  const bg = createBackground(browser, { now: () => 10 });
  assert.equal(await bg.restoreAfterRestart(), 2);
  assert.deepEqual(browser.restored, ["w1", "w3"]);
  assert.equal(await bg.restoreAfterRestart(), 0, "the flag is consumed");

  const stale = fakeBrowser({ closed });
  stale.store[KEYS.restore] = { count: 2, at: 0 };
  assert.equal(await createBackground(stale, { now: () => RESTORE_WINDOW_MS + 1 }).restoreAfterRestart(), 0);
  assert.deepEqual(stale.restored, []);
});

test("backup rows: labels, sizes and the queued restore", () => {
  const state = {
    backups: [
      { name: "2026-12-03_041500-before-restore", label: "before-restore", taken: 1796270100, bytes: 3 * 1024 * 1024 + 400 * 1024 },
      { name: "2026-12-01_090000-before-gecko-141.0", label: "before-gecko-141.0", taken: 1796115600, bytes: 900 },
      { name: "2026-11-24_090000-manual-2", label: "manual-2", taken: 0, bytes: 2048 },
      { label: "broken" },
    ],
    pending: { action: "restore", name: "2026-12-01_090000-before-gecko-141.0" },
  };
  const fr = backupRows(state, "fr");
  assert.equal(fr.length, 3, "entries without a name are skipped");
  assert.match(fr[0].detail, /^avant restauration · 3,4 Mo$/);
  assert.equal(fr[1].detail, "avant mise à jour du moteur 141.0 · 900 o");
  assert.equal(fr[1].pending, true);
  assert.equal(fr[2].title, "2026-11-24_090000-manual-2", "no timestamp: the folder name");
  assert.equal(fr[2].detail, "manuelle · 2,0 Ko");
  const en = backupRows(state, "en");
  assert.equal(en[0].detail, "before restore · 3.4 MB");
  assert.deepEqual(backupRows(null, "en"), []);
  assert.equal(humanSize(-5, "en"), "0 B");
  assert.equal(humanSize(5 * 1024 ** 3, "en"), "5.0 GB");
});

test("descriptions exist in both languages for the same keys", () => {
  assert.deepEqual(Object.keys(LABELS.fr.descriptions).sort(), Object.keys(LABELS.en.descriptions).sort());
  for (const key of Object.keys(LABELS.fr.descriptions)) assert.ok(LABELS.fr.keys[key], `${key} is a known setting`);
});

test("settings export leaves machine keys out and import filters unknown ones", () => {
  const exported = exportConfig({ theme: "light", accent: "#2563eb", daemon_port: 9477, rdp_port: 9478, shortcuts: true, _help: "x" });
  assert.deepEqual(Object.keys(exported), ["_comment", "theme", "accent"]);
  const known = ["theme", "accent", "daemon_port", "font_size"];
  const { values, ignored } = importValues(`\uFEFF${JSON.stringify({ ...exported, daemon_port: 1, wallpaper: "x", font_size: 18 })}`, known);
  assert.deepEqual(values, { theme: "light", accent: "#2563eb", font_size: 18 });
  assert.deepEqual(ignored, ["daemon_port", "wallpaper"]);
  assert.throws(() => importValues("[1, 2]", known));
  assert.throws(() => importValues("{oops", known));
  assert.throws(() => importValues("null", known));
});

test("settings filter ignores accents, case and word order", () => {
  assert.equal(fold("Thème ÉCRAN"), "theme ecran");
  assert.ok(matchesQuery("Défilement fluide — Anime le défilement", "defilement"));
  assert.ok(matchesQuery("Taille du texte des pages (px)", "pages taille"));
  assert.ok(!matchesQuery("Taille du texte", "taille police"));
  assert.ok(matchesQuery("anything", "   "));
});

test("release notes link: tags only", () => {
  assert.equal(releasePage("v0.5.0-preview.1"), `${RELEASES}/tag/v0.5.0-preview.1`);
  assert.equal(releasePage("v1.2.3"), `${RELEASES}/tag/v1.2.3`);
  assert.equal(releasePage("../../evil"), RELEASES);
  assert.equal(releasePage("v1.2.3/../../x"), RELEASES);
  assert.equal(releasePage(null), RELEASES);
});

test("diagnostic report: states and warnings, never setting values", () => {
  const text = diagnosticReport({
    info: { version: "v0.4.0", bundled: true, safeMode: true, restartNeeded: false },
    snapshot: { warnings: ["theme: unknown theme 'neon'"], config: { homepage: "https://my-bank.example/", prefs: { a: 1, b: 2 } } },
    update: { state: "ready", pending: "v0.5.0" },
    hud: "0.4.0",
    userAgent: "Mozilla/5.0 Firefox/141.0",
    now: new Date("2026-12-04T22:00:00Z"),
  });
  assert.match(text, /release: v0\.4\.0 · HUD 0\.4\.0/);
  assert.match(text, /engine: bundled · Mozilla\/5\.0 Firefox\/141\.0/);
  assert.match(text, /safe mode: yes · restart pending: no/);
  assert.match(text, /update: ready \(v0\.5\.0 ready\)/);
  assert.match(text, / {2}- theme: unknown theme 'neon'/);
  assert.match(text, /extra prefs: 2/);
  assert.ok(!text.includes("my-bank"));
  assert.match(diagnosticReport(), /settings warnings: none/);
});

test("fields are checked as they are typed, with messages in both languages", () => {
  const ok = (key, value) => assert.equal(validateField(key, value, "fr"), "", `${key}=${value}`);
  const bad = (key, value) => assert.notEqual(validateField(key, value, "en"), "", `${key}=${value}`);
  ok("homepage", "start");
  ok("homepage", "https://example.org/");
  bad("homepage", "example.org");
  ok("search", "duckduckgo");
  ok("search", "https://kagi.com/search?q={q}");
  ok("search", "https://x.example/?s=%s");
  bad("search", "https://kagi.com/search");
  bad("search", "javascript:alert({q})");
  ok("download_dir", "");
  ok("download_dir", "D:\\Téléchargements");
  ok("download_dir", "\\\\nas\\partage");
  ok("download_dir", "/home/zoé/Downloads");
  bad("download_dir", "Downloads");
  ok("backup_dir", "E:\\Sauvegardes");
  bad("backup_dir", "Sauvegardes");
  ok("sleep_exceptions", "mail.example.org, https://music.example/");
  bad("sleep_exceptions", "bad host!");
  ok("accent", "#FF4F00");
  bad("accent", "orange");
  ok("ui_text_scale", 150);
  bad("ui_text_scale", 250);
  bad("backup_keep", 1.5);
  ok("theme", "anything: not validated here");
  assert.deepEqual(RANGES.backup_every, [1, 90]);
  assert.match(validateField("homepage", "x", "fr"), /adresse complète/);
  assert.ok(isPreview("0.7.0-preview.1") && isPreview("v0.7.0-rc.2"));
  assert.ok(!isPreview("0.7.0") && !isPreview(null));
});

test("the about line lists every known version", () => {
  assert.equal(
    aboutLine({ info: { version: "v0.7.0-preview.1", engineVersion: "140.0", bundled: true }, health: { api_version: "1.0" }, hud: "0.7.0" }),
    "OxideFox v0.7.0-preview.1 · Gecko 140.0 · HUD 0.7.0 · API 1.0 · MPL-2.0",
  );
  assert.equal(aboutLine({ info: { version: "0.7.0", engineVersion: "141.0", bundled: false } }), "OxideFox 0.7.0 · Gecko 141.0 (Firefox) · MPL-2.0");
  assert.equal(aboutLine(), "MPL-2.0");
  assert.equal(aboutLine({ hud: "0.12.0", ublock: "1.77.4" }), "HUD 0.12.0 · uBlock Origin 1.77.4 · MPL-2.0");
});

test("memory line: browser total, processes and the daemon", () => {
  assert.equal(memoryLine({ running: true, processes: 9, bytes: 1288490188, measure: "PSS" }, { memory_mb: 5 }, "fr"), "1,2 Go · 9 processus (PSS) · démon 5 Mo");
  assert.equal(memoryLine({ running: true, processes: 1, bytes: 1048576, measure: "working set" }, null, "en"), "1.0 MB · 1 process (working set)");
  assert.equal(memoryLine({ running: false }, { memory_mb: 4 }, "en"), "not measurable · daemon 4 MB");
  assert.equal(memoryLine(null, null, "fr"), "mesure indisponible");
});

test("every extension permission is justified in SECURITY.md", async () => {
  const { readFile } = await import("node:fs/promises");
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  const security = await readFile(new URL("../../SECURITY.md", import.meta.url), "utf8");
  for (const permission of [...manifest.permissions, ...manifest.optional_permissions]) assert.ok(security.includes(`| \`${permission}\` |`), `${permission} is not explained in SECURITY.md`);
  // Managing the other extensions (uBlock Origin included) is asked for
  // when the user opens the extensions check, never granted up front.
  assert.ok(!manifest.permissions.includes("management"));
  assert.deepEqual(manifest.optional_permissions, ["management"]);
  const library = await readFile(new URL("../sidebar/library.mjs", import.meta.url), "utf8");
  for (const use of library.matchAll(/browser\.management\.\w+/g)) {
    const before = library.slice(Math.max(0, use.index - 300), use.index);
    assert.match(before, /await askManagement\(\)/, `${use[0]} must follow the permission request`);
  }
  assert.match(library, /browser\.permissions\.request\(\{ permissions: \["management"\] \}\)/);
});

test("every choice has a French and an English label", () => {
  const keysOf = (lang) =>
    Object.entries(LABELS[lang].options)
      .flatMap(([key, values]) => Object.keys(values).map((value) => `${key}=${value}`))
      .sort();
  assert.deepEqual(keysOf("en"), keysOf("fr"));
  assert.ok(keysOf("en").length > 30);
});

test("an engine older than a Firefox cycle is flagged", () => {
  assert.equal(engineAgeWarning(null, "fr"), "");
  assert.equal(engineAgeWarning({ engineAgeDays: 28, bundled: true }, "fr"), "");
  assert.match(engineAgeWarning({ engineAgeDays: 40, bundled: true }, "fr"), /40 jours.*mise à jour/);
  assert.match(engineAgeWarning({ engineAgeDays: 40, bundled: false }, "en"), /40 days old.*update Firefox/);
});

test("lowering a protection is detected, explained and never silent", async () => {
  const { weakenedKeys, loweredBy, WEAKENED_COST, LABELS } = await import("../src/hud/settings-model.mjs");
  const base = { privacy: "strict", adblock: true, blocker: "max", https_only: true, safe_browsing: true, doh: "quad9", prefs: {} };
  assert.deepEqual(weakenedKeys(base), []);
  assert.deepEqual(weakenedKeys({ ...base, privacy: "paranoid" }), [], "stronger is not weaker");
  const lowered = loweredBy(base, { privacy: "balanced", blocker: "standard", https_only: false, doh: "off" }, "fr");
  assert.deepEqual(lowered.map((l) => l.key), ["privacy", "blocker", "https_only", "doh"]);
  assert.match(lowered[0].cost, /Équilibré/);
  assert.deepEqual(weakenedKeys({ ...base, adblock: false, blocker: "standard" }), ["adblock"]);
  assert.deepEqual(loweredBy({ ...base, https_only: false }, { https_only: false }, "en"), [], "already lowered");
  const lite = loweredBy({ ...base, blocker: "standard" }, { blocker: "lite" }, "en");
  assert.equal(lite.length, 1, "standard to Lite is asked: uBlock Origin and its filters go");
  assert.match(lite[0].cost, /filters in it are removed/);
  assert.deepEqual(loweredBy({ ...base, blocker: "lite" }, { blocker: "lite" }, "en"), [], "already Lite");
  assert.deepEqual(weakenedKeys({ ...base, prefs: { "x.y": 1 } }), ["prefs"]);
  assert.deepEqual(weakenedKeys({ ...base, sync: "off", https_exceptions: "" }), []);
  assert.deepEqual(weakenedKeys({ ...base, sync: "mozilla", https_exceptions: "printer.lan", prefs: { "x.y": 1 } }), ["sync", "https_exceptions", "prefs"], "same order as config::weakened");
  for (const lang of ["fr", "en"]) {
    assert.deepEqual(Object.keys(WEAKENED_COST[lang]).sort(), ["adblock", "blocker", "doh", "https_exceptions", "https_only", "prefs", "privacy", "safe_browsing", "sync"]);
    assert.ok(LABELS[lang].lessProtected && LABELS[lang].confirmLower(["a"]).includes("• a"));
  }
});

test("the agent log row says what the agents did, never what they typed", async () => {
  const { agentLogLine, agentLogEntry } = await import("../src/hud/settings-model.mjs");
  assert.match(agentLogLine(null, "fr"), /Aucune action/);
  // Local time, whatever the time zone of the machine running the tests.
  const entry = { time: new Date(2026, 11, 2, 9, 30).getTime(), agent: "claude", action: "type", target: "n4", status: "confirm_secret", textLength: 12 };
  assert.equal(agentLogEntry(entry, "en"), "2026-12-02 09:30 · claude · type · n4 · 12 characters typed · (confirm_secret)");
  assert.match(agentLogLine({ count: 3, entries: [entry] }, "fr"), /^3 dernières actions · 2026-12-02/);
});

test("the settings search finds the blocker, Tor-adjacent DNS and memory by everyday words", async () => {
  const { SEARCH_ALIASES } = await import("../src/hud/settings-model.mjs");
  for (const [word, key] of [["pub", "adblock"], ["uBlock", "blocker"], ["VPN", "doh"], ["pisteurs", "privacy"], ["RAM", "tab_sleep"]]) {
    assert.ok(matchesQuery(`${key} ${SEARCH_ALIASES[key]}`, word), `${word} → ${key}`);
  }
});

test("every value of a choice setting has a label in both languages", () => {
  const rust = readFileSync(new URL("../../crates/oxidefox-cli/src/config.rs", import.meta.url), "utf8");
  const values = (key) => {
    const m = rust.match(new RegExp(`key: "${key}",\\s*values: "([^"]+)"`));
    assert.ok(m, `${key} documented in config.rs`);
    return m[1].split("|").map((v) => v.trim()).filter((v) => !v.includes("…") && !v.startsWith("#"));
  };
  assert.deepEqual(Object.keys(LABELS.fr.options), Object.keys(LABELS.en.options));
  for (const key of ["privacy", "blocker", "memory", "tab_sleep", "clear_on_exit", "autoplay", "notifications", "theme", "density", "site_theme", "bookmarks_bar", "update_channel"]) {
    for (const lang of ["fr", "en"]) {
      assert.deepEqual(Object.keys(LABELS[lang].options[key]).sort(), values(key).sort(), `${lang}: ${key}`);
    }
  }
});

test("every settings key has a name in both languages, and the same labels exist in both", () => {
  const rust = readFileSync(new URL("../../crates/oxidefox-cli/src/config.rs", import.meta.url), "utf8");
  const keys = [...rust.matchAll(/KeyDoc \{\s*key: "([a-z_]+)"/g)].map((m) => m[1]).filter((k) => !["prefs", "daemon_port", "rdp_port"].includes(k));
  for (const lang of ["fr", "en"]) {
    const missing = keys.filter((k) => typeof LABELS[lang].keys[k] !== "string");
    assert.deepEqual(missing, [], `${lang}: settings without a name`);
  }
  assert.deepEqual(Object.keys(LABELS.fr).sort(), Object.keys(LABELS.en).sort());
  assert.deepEqual(Object.keys(LABELS.fr.keys).sort(), Object.keys(LABELS.en.keys).sort());
  assert.deepEqual(Object.keys(LABELS.fr.descriptions).sort(), Object.keys(LABELS.en.descriptions).sort());
});

test("the Protection card, the start-page banner and the sidebar line share one rule", async () => {
  const { protectionCard, loweredBanner, protectionLine, weakenedKeys } = await import("../src/hud/protection-model.mjs");
  const settings = await import("../src/hud/settings-model.mjs");
  assert.equal(settings.weakenedKeys, weakenedKeys, "one implementation");
  const base = { privacy: "strict", adblock: true, blocker: "max", https_only: true, safe_browsing: true, doh: "quad9", prefs: {}, agent_permissions: {} };
  const full = protectionCard(base, "fr");
  assert.equal(full.state, "full");
  assert.equal(full.headline, "Protection complète");
  assert.ok(full.rows.every((r) => r.ok));
  assert.deepEqual(full.rows.map((r) => r.value), ["Strict", "Maximum", "quad9", "HTTPS uniquement", "Activée", "Demande sur chaque site"]);
  assert.equal(loweredBanner(base, "fr"), null);
  assert.equal(protectionLine(base, "en"), "Protection: full");
  const weak = { ...base, privacy: "balanced", doh: "off", prefs: { "a.b": true }, agent_permissions: { "*.bank.example": "deny" } };
  const card = protectionCard(weak, "en");
  assert.equal(card.state, "lowered");
  assert.equal(card.headline, "3 protections lowered");
  assert.deepEqual(card.rows.filter((r) => !r.ok).map((r) => r.key), ["privacy", "doh", "prefs"]);
  assert.equal(card.rows.at(-1).value, "1 site rule");
  assert.match(loweredBanner(weak, "fr"), /^Protection affaiblie \(3\)/);
  assert.equal(protectionLine({ ...base, adblock: false }, "fr"), "Protection : 1 affaiblie");
  assert.equal(protectionCard({ ...base, adblock: false }, "en").rows[1].value, "Off");
  assert.equal(protectionCard({ ...base, blocker: "standard" }, "en").rows[1].value, "Standard lists");
  assert.equal(loweredBanner(null), null);
});

test("the Maximum blocker's lists are listed by group, with the one for your language", async () => {
  const { blockerLists, BLOCKER_LIST_GROUPS } = await import("../src/hud/settings-model.mjs");
  const all = BLOCKER_LIST_GROUPS.flatMap((g) => g.lists.map(([id]) => id));
  assert.equal(new Set(all).size, all.length, "no list twice");
  const fr = blockerLists({ blocker: "max", language: "auto" }, "fr", "fr-FR");
  assert.equal(fr.count, all.length + 1);
  assert.equal(fr.groups[0].names[0], "Mes filtres");
  assert.deepEqual(fr.groups.at(-1), { title: "Votre langue", names: ["FRA-0"] });
  const en = blockerLists({ blocker: "max", language: "es-MX" }, "en");
  assert.equal(en.groups[0].names[0], "My filters");
  assert.deepEqual(en.groups.at(-1).names, ["spa-0", "spa-1"]);
  assert.equal(blockerLists({ blocker: "max", language: "en-US" }, "en").count, all.length);
  assert.equal(blockerLists({ blocker: "standard" }, "fr"), null);
  assert.equal(blockerLists({ blocker: "max", adblock: false }, "fr"), null);
});

test("the network check says offline, blocked HTTPS or a blocked Quad9, in both languages", async () => {
  const { networkLine } = await import("../src/hud/settings-model.mjs");
  const t = (states) => ({ ok: states.every((s) => s === "reached"), targets: states.map((state, i) => ({ host: ["dns.quad9.net", "addons.mozilla.org", "api.github.com"][i], state, ms: state === "reached" ? 20 : null })) });
  assert.match(networkLine(t(["reached", "reached", "reached"]), "en"), /^Every server.*dns\.quad9\.net: reached \(20 ms\)/);
  assert.match(networkLine(t(["no-name", "no-name", "no-name"]), "fr"), /hors ligne.*nom introuvable/);
  assert.match(networkLine(t(["blocked", "blocked", "no-name"]), "en"), /firewall/);
  assert.match(networkLine(t(["blocked", "reached", "reached"]), "fr"), /^Quad9 est bloqué.*dns\.quad9\.net : bloqué/);
  assert.match(networkLine(t(["reached", "blocked", "reached"]), "en"), /^Some servers/);
  assert.match(networkLine(null, "fr"), /Quad9/);
});

test("the ad blocker setting warns when uBlock Origin is missing or turned off", async () => {
  assert.match(blockerMissingWarning({ adblock: true }, null, "fr"), /n'est pas installé/);
  assert.match(blockerMissingWarning({}, null, "en"), /not installed/, "on by default");
  assert.match(blockerMissingWarning({ adblock: true }, { enabled: false }, "en"), /turned off.*signature/);
  assert.equal(blockerMissingWarning({ adblock: true }, { enabled: true }, "fr"), "", "running: nothing to say");
  assert.equal(blockerMissingWarning({ adblock: false }, null, "fr"), "", "blocker off by choice: no nagging");
  assert.equal(blockerMissingWarning({ adblock: true }, undefined, "fr"), "", "unknown (no management API): silent");
  assert.match(blockerMissingWarning({ blocker: "lite" }, null, "en"), /^uBlock Origin Lite is not installed/);
  const { blockerAddonId } = await import("../src/hud/settings-model.mjs");
  assert.equal(blockerAddonId({ blocker: "lite" }), "uBOLiteRedux@raymondhill.net");
  assert.equal(blockerAddonId({ blocker: "max" }), "uBlock0@raymondhill.net");
  assert.equal(blockerAddonId(null), "uBlock0@raymondhill.net");
});
