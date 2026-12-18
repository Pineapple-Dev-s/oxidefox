/**
 * settings.mjs — the OxideFox settings page.
 *
 * Reads `config.json` through the daemon's `browser.config.get` (served by
 * the launcher), renders one control per key, saves the changed keys with
 * `browser.config.set`, and can restart the browser to apply them.
 */

import { MSG } from "../src/hud/protocol.mjs";
import { VAULT_KEY, entriesToImport, exportVault, openVault, skillFiles, userEntries } from "../src/hud/vault-store.mjs";
import { protectionCard } from "../src/hud/protection-model.mjs";
import { buildExport, exportFileName, parseImport, summarize, MAX_IMPORT_CHARS, IMPORT_TOO_BIG } from "../src/hud/data-export-model.mjs";
import { AGENT_SHOTS_KEY, AGENT_SHOTS_ON_KEY, shotCaption } from "../src/hud/agent-shots-model.mjs";
import { buildForm, blockerAddonId, parseField, changes, loweredBy, weakenedKeys, agentLogLine, agentLogEntry, SEARCH_ALIASES, LABELS, CUSTOM, backupRows, exportConfig, importValues, matchesQuery, releasePage, diagnosticReport, validateField, isPreview, aboutLine, memoryLine, networkLine, engineAgeWarning, blockerMissingWarning, blockerLists, ENGINE_PAGES } from "../src/hud/settings-model.mjs";
import { normalizeSettings, pickLanguage, accentProperties, LIVE_KEYS, LIVE_LOOK_KEY, withLiveLook, CUSTOM_BANGS_KEY, parseCustomBangs, customBangsText } from "../src/hud/start-model.mjs";
import { AUTO_CONTAINERS_KEY, AUTO_CONTAINER_MODES, containerMode } from "../src/hud/container-model.mjs";
import { BATTERY_KEY, BATTERY_MODES, batteryMode } from "../src/hud/power-model.mjs";
import { READING_DAYS_KEY, READING_CHOICES, readingDays } from "../src/hud/reading-model.mjs";
import { USAGE_KEY, USAGE_TEXT, shareText, usageSummary } from "../src/hud/usage-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
const $ = (id) => document.getElementById(id);
let snapshot = null;
let fields = [];
let L = LABELS.en;

async function rpc(method, params = null) {
  const reply = await api.runtime.sendMessage({ type: MSG.RPC, method, params });
  if (!reply?.ok) throw new Error(reply?.error ?? "no answer");
  if (reply.via !== "daemon") throw new Error("offline");
  return reply.result;
}

function banner(text, kind = "info", code = null) {
  const el = $("banner");
  el.replaceChildren(document.createTextNode(text));
  if (code) {
    el.append(document.createElement("br"));
    const c = document.createElement("code");
    c.textContent = code;
    el.append(c);
  }
  el.dataset.kind = kind;
  el.hidden = false;
}

/**
 * Ask in a styled, in-page dialog (in OxideFox's language, unlike the
 * browser's confirm() and prompt() boxes, and without freezing the page).
 * With `value`, the dialog has a text field and resolves to its trimmed
 * text; without, it resolves to `true`. Cancel or Esc resolves to `null`.
 * @param {string} message
 * @param {{ ok?: string, value?: string, danger?: boolean }} [options]
 * @returns {Promise<string | true | null>}
 */
function askUser(message, { ok = L.proceed, value, danger = false } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "look ask";
    const form = document.createElement("form");
    form.method = "dialog";
    const text = document.createElement("p");
    text.textContent = message;
    form.append(text);
    let input = null;
    if (value !== undefined) {
      input = document.createElement("input");
      input.type = "text";
      input.value = value;
      input.setAttribute("aria-label", message);
      form.append(input);
    }
    const footer = document.createElement("footer");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "link";
    cancel.textContent = L.cancel;
    const yes = document.createElement("button");
    yes.type = "submit";
    yes.className = danger ? "primary danger" : "primary";
    yes.textContent = ok;
    footer.append(cancel, yes);
    form.append(footer);
    dialog.append(form);
    let answer = null;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (input && !input.value.trim()) return input.focus();
      answer = input ? input.value.trim() : true;
      dialog.close();
    });
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(answer);
    });
    document.body.append(dialog);
    dialog.showModal();
    (input ?? cancel).focus();
    input?.select();
  });
}

function control(field) {
  const id = `f-${field.key}`;
  switch (field.kind) {
    case "select": {
      const select = document.createElement("select");
      select.id = id;
      for (const o of field.options) {
        const option = document.createElement("option");
        option.value = o.value;
        option.textContent = o.label;
        option.selected = o.value === field.value;
        select.append(option);
      }
      // The theme previews on this page as soon as it is picked; saving
      // applies it to the browser (Discard puts the saved one back).
      const theme = field.key === "theme";
      if (theme) {
        document.documentElement.dataset.theme = select.value;
        select.addEventListener("change", () => (document.documentElement.dataset.theme = select.value));
      }
      const pick = (v) => {
        select.value = String(v);
        if (theme) document.documentElement.dataset.theme = select.value;
      };
      if (!field.options.some((o) => o.value === CUSTOM)) return { el: select, read: () => select.value, write: pick };
      // "Other…": a text field for a custom value (e.g. a search URL).
      const wrap = document.createElement("div");
      wrap.className = "stack";
      const text = document.createElement("input");
      text.type = "text";
      text.placeholder = "https://example.org/search?q={q}";
      text.hidden = true;
      select.addEventListener("change", () => {
        text.hidden = select.value !== CUSTOM;
        if (!text.hidden) text.focus();
      });
      wrap.append(select, text);
      return {
        el: wrap,
        read: () => (select.value === CUSTOM ? text.value : select.value),
        write: (v) => {
          pick(v);
          text.hidden = select.value !== CUSTOM;
        },
      };
    }
    case "toggle": {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.className = "switch";
      box.id = id;
      box.checked = Boolean(field.value);
      return {
        el: box,
        read: () => box.checked,
        write: (v) => {
          box.checked = Boolean(v);
        },
      };
    }
    case "color": {
      const wrap = document.createElement("div");
      wrap.className = "colour";
      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = field.value;
      picker.setAttribute("aria-label", field.label);
      const text = document.createElement("input");
      text.type = "text";
      text.id = id;
      text.value = field.value;
      picker.addEventListener("input", () => {
        text.value = picker.value;
        preview(picker.value);
      });
      text.addEventListener("input", () => {
        if (/^#[0-9a-f]{6}$/i.test(text.value)) {
          picker.value = text.value;
          preview(text.value);
        }
      });
      wrap.append(picker, text);
      return {
        el: wrap,
        read: () => text.value,
        write: (v) => {
          text.value = picker.value = String(v);
          preview(text.value);
        },
      };
    }
    case "number": {
      const input = document.createElement("input");
      input.type = "number";
      input.id = id;
      const small = field.key === "font_size";
      input.min = small ? "10" : "1024";
      input.max = small ? "32" : "65535";
      input.value = String(field.value);
      return {
        el: input,
        read: () => input.value,
        write: (v) => {
          input.value = String(v);
        },
      };
    }
    case "json": {
      const area = document.createElement("textarea");
      area.id = id;
      area.value = JSON.stringify(field.value, null, 2);
      return {
        el: area,
        read: () => area.value,
        write: (v) => {
          area.value = JSON.stringify(v, null, 2);
        },
      };
    }
    default: {
      const input = document.createElement("input");
      input.type = "text";
      input.id = id;
      input.value = String(field.value ?? "");
      return {
        el: input,
        read: () => input.value,
        write: (v) => {
          input.value = String(v ?? "");
        },
      };
    }
  }
}

function preview(accent) {
  for (const [name, value] of Object.entries(accentProperties(accent))) document.documentElement.style.setProperty(name, value);
}

/**
 * Show only the settings matching the search box: a section whose title
 * matches stays whole; sections without a match are hidden.
 */
function applyFilter() {
  const query = $("filter").value.trim();
  let shown = 0;
  for (const set of document.querySelectorAll("main.settings fieldset")) {
    const legend = set.querySelector("legend")?.textContent ?? "";
    const whole = matchesQuery(legend, query);
    const rows = [...set.querySelectorAll(".row")];
    let visible = 0;
    for (const row of rows) {
      const match = whole || matchesQuery(`${row.textContent} ${row.dataset.key ?? ""}`, query);
      row.hidden = !match;
      if (match) visible += 1;
    }
    // Sections without rows (the backups list) match on their whole text.
    const own = rows.length === 0 && matchesQuery(set.textContent, query);
    set.hidden = !(whole || visible > 0 || own);
    if (!set.hidden) shown += 1;
  }
  // A match among the folded advanced settings unfolds them.
  const advanced = $("advanced-details");
  if (advanced && query && [...advanced.querySelectorAll(".row")].some((r) => !r.hidden)) advanced.open = true;
  for (const chip of document.querySelectorAll("#jump a")) {
    chip.hidden = Boolean(document.getElementById(chip.hash.slice(1))?.hidden);
  }
  $("no-match").textContent = query ? L.noMatch(query) : "";
  $("no-match").hidden = shown > 0 || !query;
}

/** The Protection card above the form: the real state, lowered rows marked. */
function paintProtection(lang) {
  const card = protectionCard(snapshot.config, lang);
  const box = $("protection");
  const head = document.createElement("h2");
  head.textContent = `${card.title} · ${card.headline}`;
  const list = document.createElement("dl");
  for (const row of card.rows) {
    const dt = document.createElement("dt");
    dt.textContent = row.label;
    const dd = document.createElement("dd");
    dd.textContent = row.value;
    if (!row.ok) {
      dd.className = "lowered";
      // Jump to the setting that lowers it.
      dd.title = row.key;
      dd.addEventListener("click", () => document.querySelector(`#f-${row.key}`)?.focus());
    }
    list.append(dt, dd);
  }
  box.className = `protection ${card.state}`;
  box.replaceChildren(head, list);
  box.hidden = false;
}

function render(lang) {
  paintProtection(lang);
  const form = $("form");
  form.replaceChildren();
  fields = [];
  for (const group of buildForm(snapshot, lang)) {
    const set = document.createElement("fieldset");
    set.id = `group-${group.id}`;
    const legend = document.createElement("legend");
    legend.textContent = group.title;
    set.append(legend);
    // Advanced settings (ports, raw Gecko prefs) stay folded until asked for.
    let into = set;
    if (group.id === "advanced") {
      const details = document.createElement("details");
      details.id = "advanced-details";
      const summary = document.createElement("summary");
      summary.textContent = L.advancedToggle;
      details.append(summary);
      set.append(details);
      into = details;
    }
    for (const field of group.fields) {
      const row = document.createElement("div");
      row.className = field.kind === "json" ? "row wide" : "row";
      row.dataset.key = `${field.key} ${SEARCH_ALIASES[field.key] ?? ""}`.trim();
      const label = document.createElement("label");
      label.htmlFor = `f-${field.key}`;
      label.textContent = field.label;
      const small = document.createElement("small");
      // The key reference comes from the launcher in English: show it under
      // English labels; under French labels show only the accepted values.
      const plain = field.kind === "select" || field.kind === "toggle";
      small.textContent = field.description
        ? field.description
        : lang === "fr"
          ? plain
            ? ""
            : field.hint
          : plain
            ? field.help
            : `${field.help} — ${field.hint}`;
      if (small.textContent) label.append(small);
      // Say which settings take effect at once; the others wait for a
      // restart (the hint above the buttons says so).
      if (LIVE_KEYS.includes(field.key)) {
        const now = document.createElement("small");
        now.className = "live";
        now.textContent = L.appliesNow;
        label.append(now);
      }
      const c = control(field);
      // A changed setting shows its default and a one-click reset.
      if (!field.isDefault && field.defaultLabel) {
        const dflt = document.createElement("small");
        dflt.className = "default";
        dflt.textContent = `${L.defaultIs(field.defaultLabel)} · `;
        const reset = document.createElement("button");
        reset.type = "button";
        reset.className = "link";
        reset.textContent = L.resetOne;
        reset.title = L.resetOneTitle;
        reset.addEventListener("click", () => {
          c.write(field.defaultValue);
          dflt.hidden = true;
          c.el.dispatchEvent(new Event("change", { bubbles: true }));
        });
        dflt.append(reset);
        label.append(dflt);
      }
      // A protection below the recommended level says so in words, not
      // only in colour.
      if (weakenedKeys(snapshot.config).includes(field.key)) {
        const weak = document.createElement("small");
        weak.className = "weakened";
        weak.textContent = `⚠ ${L.lessProtected}`;
        label.append(weak);
        row.classList.add("is-weakened");
      }
      // Ad blocker on, uBlock Origin missing or off: say so under the switch.
      if (field.key === "adblock" && api?.management?.get) {
        api.management
          .get(blockerAddonId(snapshot.config))
          .catch(() => null)
          .then((addon) => {
            const text = blockerMissingWarning(snapshot.config, addon, lang === "fr" ? "fr" : "en");
            if (!text || !label.isConnected) return;
            const warning = document.createElement("small");
            warning.className = "warning";
            warning.textContent = `⚠ ${text}`;
            label.append(warning);
          });
      }
      // Maximum blocker: which uBlock Origin lists that means, folded.
      let extra = null;
      const lists = field.key === "blocker" ? blockerLists(snapshot.config, lang, navigator.language) : null;
      if (lists) {
        const box = document.createElement("details");
        box.className = "lists";
        const sum = document.createElement("summary");
        sum.textContent = L.blockerLists(lists.count);
        box.append(sum);
        for (const g of lists.groups) {
          const p = document.createElement("p");
          const b = document.createElement("b");
          b.textContent = lang === "fr" ? `${g.title} : ` : `${g.title}: `;
          p.append(b, g.names.join(", "));
          box.append(p);
        }
        extra = box;
      }
      const problem = document.createElement("small");
      problem.className = "problem";
      problem.setAttribute("role", "alert");
      problem.hidden = true;
      label.append(problem);
      row.append(label, c.el);
      if (extra) row.append(extra);
      into.append(row);
      fields.push({ ...field, row, read: c.read, write: c.write, problem });
    }
    form.append(set);
  }
  $("path").textContent = `${L.file} : ${snapshot.path}`;
  paintConfigHistory(snapshot.history);
  if (snapshot.restartNeeded) banner(L.pending);
  if ($("filter").value) applyFilter();
  refreshState();
}

/**
 * The settings history kept by the launcher (`config-history.txt`): each
 * saved change as "date key: old -> new", newest first.
 * @param {unknown} lines
 */
function paintConfigHistory(lines) {
  const box = $("config-history");
  const list = Array.isArray(lines) ? lines.filter((l) => typeof l === "string") : [];
  box.hidden = list.length === 0;
  const summary = document.createElement("summary");
  summary.textContent = L.configHistory;
  const ul = document.createElement("ul");
  for (const line of list) {
    const li = document.createElement("li");
    li.textContent = line;
    ul.append(li);
  }
  box.replaceChildren(summary, ul);
}

/** Show each field's problem as it is typed; enable "Discard" when dirty. */
function refreshState() {
  let invalid = false;
  for (const f of fields) {
    const parsed = parseField(f.kind, f.read());
    const message = parsed.ok ? validateField(f.key, parsed.value, document.documentElement.lang) : parsed.error;
    f.row.classList.toggle("invalid", Boolean(message));
    f.problem.textContent = message;
    f.problem.hidden = !message;
    if (message) invalid = true;
  }
  $("discard").disabled = !unsaved();
  return !invalid;
}

function collect() {
  const values = {};
  let valid = true;
  for (const f of fields) {
    const parsed = parseField(f.kind, f.read());
    f.row.classList.toggle("invalid", !parsed.ok);
    if (parsed.ok) values[f.key] = parsed.value;
    else valid = false;
  }
  return valid ? values : null;
}

/** Whether the form differs from the saved settings (or holds an invalid value). */
function unsaved() {
  if (!snapshot) return false;
  const values = {};
  for (const f of fields) {
    const parsed = parseField(f.kind, f.read());
    if (!parsed.ok) return true;
    values[f.key] = parsed.value;
  }
  return Object.keys(changes(snapshot.config, values)).length > 0;
}

async function save(restart) {
  if (!refreshState()) return banner(L.invalidJson, "error");
  const values = collect();
  if (!values) return banner(L.invalidJson, "error");
  const diff = changes(snapshot.config, values);
  // Never lower a protection silently: say what it costs and ask.
  const lowered = loweredBy(snapshot.config, diff, document.documentElement.lang === "fr" ? "fr" : "en");
  if (lowered.length > 0) {
    const ok = await askUser(L.confirmLower(lowered.map((l) => `${L.keys?.[l.key] ?? l.key} — ${l.cost}`)), { danger: true });
    if (!ok) return banner(L.lowerCancelled, "error");
  }
  try {
    if (Object.keys(diff).length > 0) snapshot = await rpc("browser.config.set", { values: diff });
  } catch (err) {
    return banner(String(err.message ?? err), "error");
  }
  // Accent and theme reach the OxideFox pages now (the browser frame at
  // the next restart).
  if (LIVE_KEYS.some((k) => k in diff)) {
    const live = Object.fromEntries(LIVE_KEYS.map((k) => [k, snapshot.config?.[k]]));
    await api?.storage?.local?.set({ [LIVE_LOOK_KEY]: live }).catch(() => {});
  }
  if (!restart) {
    render(document.documentElement.lang);
    return banner(L.saved, "ok");
  }
  banner(L.restarting, "ok");
  const reply = await api.runtime.sendMessage({ type: MSG.RESTART_BROWSER }).catch(() => null);
  if (reply && !reply.ok) banner(L.noRestart, "error");
}

/** A settings row: a label with a status line, and an action button. */
function actionRow(title, status, buttonText, id) {
  const row = document.createElement("div");
  row.className = "row";
  const label = document.createElement("label");
  label.textContent = title;
  const small = document.createElement("small");
  small.textContent = status;
  label.append(small);
  const button = document.createElement("button");
  button.type = "button";
  button.id = id;
  button.className = "inline";
  button.textContent = buttonText;
  row.append(label, button);
  return { row, small, button };
}

function defaultBrowserRow(state) {
  const { row, small, button } = actionRow(
    L.defaultBrowser,
    state.isDefault ? L.isDefault : L.notDefault,
    L.makeDefault,
    "make-default",
  );
  button.disabled = state.isDefault === true;
  button.addEventListener("click", async () => {
    try {
      const done = await rpc("browser.default.set");
      banner(done.isDefault ? L.nowDefault : L.confirmInSettings, "ok");
      if (done.isDefault) {
        small.textContent = L.isDefault;
        button.disabled = true;
      }
    } catch (err) {
      banner(String(err.message ?? err), "error");
    }
  });
  return row;
}

function folderRow() {
  const { row, small, button } = actionRow(L.dataFolder, L.dataFolderHint, L.openFolder, "open-folder");
  const log = document.createElement("button");
  log.type = "button";
  log.id = "open-log";
  log.className = "inline";
  log.textContent = L.openLog;
  const report = document.createElement("button");
  report.type = "button";
  report.id = "copy-report";
  report.className = "inline";
  report.textContent = L.copyReport;
  report.addEventListener("click", async () => {
    const [info, update] = await Promise.all([rpc("browser.info").catch(() => null), rpc("browser.update.get").catch(() => null)]);
    const text = diagnosticReport({ info, snapshot, update, hud: api.runtime.getManifest?.().version, userAgent: navigator.userAgent });
    try {
      await navigator.clipboard.writeText(text);
      banner(L.reportCopied, "ok", text);
    } catch (err) {
      banner(String(err.message ?? err), "error", text);
    }
  });
  const buttons = document.createElement("span");
  buttons.className = "buttons";
  // The bookmarks as an HTML file any browser imports (saved in Downloads).
  const bookmarks = document.createElement("button");
  bookmarks.type = "button";
  bookmarks.id = "export-bookmarks";
  bookmarks.className = "inline";
  bookmarks.textContent = L.exportBookmarks;
  bookmarks.title = L.exportBookmarksHint;
  bookmarks.addEventListener("click", () => open("bookmarks"));
  buttons.append(report, log, bookmarks, button);
  row.classList.add("with-buttons");
  row.append(buttons);
  const open = async (which) => {
    try {
      const r = await rpc("browser.folder.open", { which });
      small.textContent = r.opened ? L.openedAt(r.path) : r.path;
    } catch (err) {
      banner(String(err.message ?? err), "error");
    }
  };
  button.addEventListener("click", () => open("data"));
  log.addEventListener("click", () => open("log"));
  return row;
}

/** The OxideFox profiles: open another one, or create one. */
function profilesRow(state) {
  const row = document.createElement("div");
  row.className = "row with-buttons profiles";
  const label = document.createElement("label");
  label.textContent = L.profiles;
  const small = document.createElement("small");
  label.append(small);
  const buttons = document.createElement("span");
  buttons.className = "buttons";
  row.append(label, buttons);

  const paint = (s) => {
    small.textContent = L.profilesHint(s.current);
    buttons.replaceChildren();
    const others = [null, ...s.users].filter((u) => u !== s.current);
    if (s.canOpen && others.length > 0) {
      const pick = document.createElement("select");
      pick.id = "profile-pick";
      pick.setAttribute("aria-label", L.profiles);
      for (const user of others) pick.append(new Option(user ?? L.mainProfile, user ?? "default"));
      const open = document.createElement("button");
      open.type = "button";
      open.className = "inline";
      open.textContent = L.openProfile;
      open.addEventListener("click", async () => {
        try {
          await rpc("browser.users.open", { name: pick.value });
          banner(L.profileOpening(pick.selectedOptions[0].textContent), "ok");
        } catch (err) {
          banner(String(err.message ?? err), "error");
        }
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "inline ghost";
      remove.textContent = L.removeProfile;
      // The main profile cannot be removed.
      const sync = () => (remove.disabled = pick.value === "default");
      pick.addEventListener("change", sync);
      sync();
      remove.addEventListener("click", async () => {
        const who = pick.value;
        if (who === "default" || !(await askUser(L.confirmRemoveProfile(who), { ok: L.removeProfile, danger: true }))) return;
        try {
          const next = await rpc("browser.users.remove", { name: who });
          banner(L.profileRemoved(who, next.keptIn ?? "removed-profiles"), "ok");
          paint(next);
        } catch (err) {
          banner(String(err.message ?? err), "error");
        }
      });
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "inline ghost";
      copy.textContent = L.duplicateProfile;
      copy.title = L.copyNeedsClosed;
      copy.addEventListener("click", async () => {
        const label = pick.selectedOptions[0].textContent;
        const wanted = await askUser(L.askCopyName(label), { ok: L.duplicateProfile, value: `${pick.value === "default" ? "Copie" : pick.value}-2` });
        if (!wanted) return;
        try {
          const next = await rpc("browser.users.duplicate", { from: pick.value, name: wanted });
          banner(L.profileCreated(next.created?.name ?? wanted), "ok");
          paint(next);
        } catch (err) {
          banner(String(err.message ?? err), "error");
        }
      });
      buttons.append(pick, open, copy, remove);
    }
    const name = document.createElement("input");
    name.id = "profile-name";
    name.type = "text";
    name.maxLength = 32;
    name.placeholder = L.newProfile;
    name.setAttribute("aria-label", L.newProfile);
    const create = document.createElement("button");
    create.type = "button";
    create.className = "inline";
    create.textContent = L.createProfile;
    const submit = async () => {
      const wanted = name.value.trim();
      if (!wanted) return name.focus();
      try {
        const next = await rpc("browser.users.create", { name: wanted });
        banner(L.profileCreated(next.created?.name ?? wanted), "ok");
        paint(next);
      } catch (err) {
        banner(String(err.message ?? err), "error");
      }
    };
    create.addEventListener("click", submit);
    name.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });
    buttons.append(name, create);
    if (s.canOpen) {
      // A throw-away window: nothing it does stays on the disk.
      const guest = document.createElement("button");
      guest.type = "button";
      guest.className = "inline ghost";
      guest.textContent = L.guestSession;
      guest.title = L.guestHint;
      guest.addEventListener("click", () => rpc("browser.users.open", { name: "guest", guest: true }).catch((err) => banner(String(err.message ?? err), "error")));
      buttons.append(guest);
    }
  };
  paint(state);
  return row;
}

function updateRow(state, version) {
  const ready = (tag, waitingFor = state.waitingFor) => {
    small.textContent = `${L.updateReady(tag)} `;
    if (typeof waitingFor === "string" && waitingFor) small.textContent += `${L.updateWaits(waitingFor)} `;
    const notes = document.createElement("a");
    notes.href = releasePage(tag);
    notes.target = "_blank";
    notes.rel = "noopener";
    notes.textContent = L.whatsNew;
    small.append(notes);
    button.textContent = L.restartNow;
    button.disabled = false;
    button.dataset.ready = "1";
  };
  const { row, small, button } = actionRow(L.updates, L.version(version), L.checkUpdates, "update-now");
  // What happened to past updates (checks, downloads, installs, failures).
  const history = document.createElement("details");
  history.className = "update-history";
  const paintHistory = (lines) => {
    const list = Array.isArray(lines) ? lines.filter((l) => typeof l === "string") : [];
    history.hidden = list.length === 0;
    const summary = document.createElement("summary");
    summary.textContent = L.updateHistory;
    const ul = document.createElement("ul");
    for (const line of list) {
      const li = document.createElement("li");
      li.textContent = line;
      ul.append(li);
    }
    history.replaceChildren(summary, ul);
  };
  paintHistory(state.history);
  row.querySelector("label").append(history);
  // A release that misbehaves: download the one before (installs at the
  // next restart; automatic updates then skip the current one).
  const back = document.createElement("button");
  back.type = "button";
  back.className = "link";
  back.textContent = L.goBack;
  back.addEventListener("click", () => {
    if (globalThis.confirm?.(L.goBackConfirm) === false) return;
    fetchUpdate({ previous: true });
  });
  row.querySelector("label").append(back);
  if (state.state === "ready" && state.pending) ready(state.pending);
  button.addEventListener("click", () => {
    if (button.dataset.ready) {
      rpc("browser.restart").catch((err) => banner(String(err.message ?? err), "error"));
      return;
    }
    fetchUpdate(null);
  });
  async function fetchUpdate(params) {
    button.disabled = true;
    small.textContent = L.checking;
    try {
      await rpc("browser.update.start", params);
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        const now = await rpc("browser.update.get");
        paintHistory(now.history);
        if (now.state === "downloading") small.textContent = L.downloadingUpdate(now.message);
        else if (now.state === "ready") return ready(now.pending ?? now.message, now.waitingFor);
        else if (now.state === "uptodate") {
          small.textContent = `${L.version(version)} · ${L.upToDate}`;
          button.disabled = false;
          return;
        } else if (now.state === "error" || now.state === "idle") {
          throw new Error(now.message || L.offline);
        }
      }
    } catch (err) {
      small.textContent = L.version(version);
      button.disabled = false;
      banner(String(err.message ?? err), "error");
    }
  }
  return row;
}

/** The "Profile backups" fieldset; actions run at the next restart. */
function backupsSection(initial, lang) {
  const set = document.createElement("fieldset");
  set.id = "backups";
  const legend = document.createElement("legend");
  legend.textContent = L.backups;
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = L.backupsHint;
  const list = document.createElement("ul");
  list.className = "backups";
  const failure = document.createElement("p");
  failure.className = "banner";
  failure.dataset.kind = "error";
  failure.setAttribute("role", "alert");
  failure.hidden = true;
  const { row: nowRow, small: nowStatus, button: nowButton } = actionRow("", "", L.backupNow, "backup-now");
  nowRow.querySelector("label").remove();
  nowRow.prepend(nowStatus);
  const ask = async (params, done) => {
    try {
      paint(await rpc("browser.backup.request", params));
      if (done) banner(done, "ok");
    } catch (err) {
      banner(String(err.message ?? err), "error");
    }
  };
  const paint = (state) => {
    list.replaceChildren();
    const rows = backupRows(state, lang);
    if (rows.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = L.noBackups;
      list.append(empty);
    }
    for (const r of rows) {
      const li = document.createElement("li");
      const text = document.createElement("span");
      const strong = document.createElement("strong");
      strong.textContent = r.title;
      const small = document.createElement("small");
      small.textContent = r.pending ? L.restoreQueued(r.title) : r.detail;
      text.append(strong, small);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "inline";
      button.textContent = r.pending ? L.cancel : L.restore;
      button.addEventListener("click", async () => {
        if (r.pending) return ask({ action: "cancel" });
        if (await askUser(L.confirmRestore(r.title), { ok: L.restore })) ask({ action: "restore", name: r.name }, L.restoreQueued(r.title));
      });
      li.append(text, button);
      li.classList.toggle("pending", r.pending);
      list.append(li);
    }
    const backupQueued = state?.pending?.action === "backup";
    failure.textContent = state?.lastError ? L.backupFailed(state.lastError) : "";
    failure.hidden = !state?.lastError;
    nowStatus.textContent = backupQueued ? L.backupQueued : "";
    nowButton.textContent = backupQueued ? L.cancel : L.backupNow;
    nowButton.onclick = () => ask(backupQueued ? { action: "cancel" } : { action: "backup" }, backupQueued ? null : L.backupQueued);
  };
  paint(initial);
  set.append(legend, hint, failure, list, nowRow);
  return set;
}

/**
 * One chip per section, to jump around the (long) page; the section in view
 * is highlighted.
 */
function paintJump() {
  const nav = $("jump");
  const sets = [...document.querySelectorAll("main.settings fieldset[id]")];
  const chips = sets.map((set) => {
    const a = document.createElement("a");
    a.href = `#${set.id}`;
    a.textContent = set.querySelector("legend")?.textContent ?? set.id;
    a.addEventListener("click", (event) => {
      event.preventDefault();
      // A script's "smooth" outranks the CSS reduced-motion rule: asked here.
      const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      set.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
      history.replaceState(null, "", `#${set.id}`);
    });
    return a;
  });
  nav.replaceChildren(...chips);
  // The current section: the last one whose top has passed under the bar,
  // or the last one when the page is scrolled to the end.
  let queued = false;
  const spy = () => {
    queued = false;
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    let current = sets[0];
    for (const set of sets) if (set.getBoundingClientRect().top <= 120) current = set;
    if (atEnd) current = sets.at(-1);
    for (const a of chips) a.classList.toggle("current", a.hash === `#${current?.id}`);
  };
  addEventListener("scroll", () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(spy);
    }
  }, { passive: true });
  spy();
  // Opened with a #section (e.g. from the start page): go there.
  const target = location.hash && document.getElementById(location.hash.slice(1));
  if (target) target.scrollIntoView({ block: "start" });
}

async function systemSection() {
  const [defaults, update, users] = await Promise.all(
    ["browser.default.get", "browser.update.get", "browser.users.get"].map((m) => rpc(m).catch(() => null)),
  );
  const rows = [];
  if (defaults?.supported) rows.push(defaultBrowserRow(defaults));
  if (users) {
    rows.push(profilesRow(users));
    if (users.current) $("title").textContent = `${L.title} · ${users.current}`;
  }
  if (defaults || update) rows.push(folderRow());
  if (update?.supported) rows.push(updateRow(update, update.current ?? api?.runtime?.getManifest?.().version ?? "?"));
  if (rows.length === 0) return;
  const presets = await presetsRow();
  if (presets) rows.unshift(presets);
  rows.push(await memoryRow(), networkRow(), enginePagesRow(), await shortcutsRow(), await bangsRow(), await containersRow(), await readingRow(), await batteryRow(), await agentLogRow(), await torRow(), await vaultRow(), await dataRow(), await usageRow(), await aboutRow());
  const set = document.createElement("fieldset");
  set.id = "system";
  const legend = document.createElement("legend");
  legend.textContent = L.system;
  set.append(legend, ...rows);
  $("form").after(set);
}

/** "Memory in use": the browser's processes and the daemon, refreshable. */
async function memoryRow() {
  const read = () => Promise.all(["browser.memory", "health.status"].map((m) => rpc(m).catch(() => null)));
  const [usage, health] = await read();
  const { row, small, button } = actionRow(L.memoryInUse, memoryLine(usage, health, document.documentElement.lang === "fr" ? "fr" : "en"), L.refresh, "memory-refresh");
  row.dataset.key = "memory";
  button.addEventListener("click", async () => {
    button.disabled = true;
    const [u, h] = await read();
    small.textContent = memoryLine(u, h, document.documentElement.lang === "fr" ? "fr" : "en");
    button.disabled = false;
  });
  return row;
}

/**
 * Presets served by the launcher (`browser.presets.get`): one button each
 * fills the form; saving goes through the usual checks (a weaker value is
 * confirmed), so a preset never writes anything by itself.
 */
async function presetsRow() {
  const got = await rpc("browser.presets.get").catch(() => null);
  const presets = Array.isArray(got?.presets) ? got.presets : [];
  if (presets.length === 0) return null;
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.key = "presets préréglages profil dev quotidien daily paranoid";
  const label = document.createElement("label");
  label.textContent = L.presets;
  const small = document.createElement("small");
  small.textContent = L.presetsHint;
  label.append(small);
  const buttons = document.createElement("span");
  buttons.className = "buttons";
  for (const preset of presets) {
    const name = L.presetNames?.[preset.name] ?? preset.name;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "inline";
    button.id = `preset-${preset.name}`;
    button.textContent = name;
    button.title = L.presetAbout?.[preset.name] ?? preset.about ?? "";
    button.addEventListener("click", () => {
      for (const [key, value] of Object.entries(preset.values ?? {})) {
        const field = fields.find((f) => f.key === key);
        if (!field?.write) continue;
        field.write(value);
        field.row.querySelector("input, select, textarea")?.dispatchEvent(new Event("change", { bubbles: true }));
      }
      refreshState();
      banner(L.presetLoaded(name), "ok");
    });
    buttons.append(button);
  }
  row.append(label, buttons);
  return row;
}

/** The AI-agent action log: the latest entries, and a way to clear it. */
async function agentLogRow() {
  const lang = () => (document.documentElement.lang === "fr" ? "fr" : "en");
  const log = await rpc("browser.agent.log.get", { limit: 50 }).catch(() => null);
  const { row, small, button } = actionRow(L.agentLog, agentLogLine(log, lang()), L.agentLogShow, "agent-log-show");
  row.dataset.key = "agent log journal agents ia ai images pictures captures";
  // Pictures (opt-in): a small image of the tab after each agent request.
  const shotsLabel = document.createElement("span");
  shotsLabel.className = "agent-shots-switch";
  const shotsOn = document.createElement("input");
  shotsOn.type = "checkbox";
  shotsOn.id = "agent-shots-on";
  shotsOn.checked = (await api?.storage?.local?.get(AGENT_SHOTS_ON_KEY).catch(() => null))?.[AGENT_SHOTS_ON_KEY] === true;
  shotsOn.addEventListener("change", async () => {
    await api?.storage?.local?.set({ [AGENT_SHOTS_ON_KEY]: shotsOn.checked });
  });
  const shotsName = document.createElement("label");
  shotsName.htmlFor = "agent-shots-on";
  shotsName.textContent = ` ${L.agentShots}`;
  shotsLabel.append(shotsOn, shotsName);
  shotsLabel.title = L.agentShotsHint;
  const shotsHint = document.createElement("small");
  shotsHint.textContent = L.agentShotsHint;
  const gallery = document.createElement("div");
  gallery.className = "agent-shots";
  gallery.hidden = true;
  const paintShots = async () => {
    const shots = (await api?.storage?.local?.get(AGENT_SHOTS_KEY).catch(() => null))?.[AGENT_SHOTS_KEY] ?? [];
    gallery.replaceChildren(
      ...(shots.length
        ? shots.map((shot) => {
            const figure = document.createElement("figure");
            const img = document.createElement("img");
            img.src = String(shot.dataUrl).startsWith("data:image/jpeg;base64,") ? shot.dataUrl : "";
            img.alt = shotCaption(shot, lang());
            img.loading = "lazy";
            const caption = document.createElement("figcaption");
            caption.textContent = shotCaption(shot, lang());
            figure.append(img, caption);
            return figure;
          })
        : [Object.assign(document.createElement("small"), { textContent: L.agentShotsNone })]),
    );
    return shots.length;
  };
  const list = document.createElement("ol");
  list.className = "agent-log";
  list.hidden = true;
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "link";
  clear.textContent = L.agentLogClear;
  clear.hidden = true;
  button.addEventListener("click", async () => {
    const fresh = await rpc("browser.agent.log.get", { limit: 50 }).catch(() => log);
    list.replaceChildren(
      ...(fresh?.entries ?? []).map((e) => {
        const li = document.createElement("li");
        li.textContent = agentLogEntry(e, lang());
        return li;
      }),
    );
    list.hidden = !list.hidden;
    gallery.hidden = list.hidden;
    const pictures = list.hidden ? 0 : await paintShots();
    clear.hidden = list.hidden || (!fresh?.count && !pictures);
  });
  clear.addEventListener("click", async () => {
    if (!(await askUser(L.agentLogConfirmClear, { danger: true }))) return;
    const done = await rpc("browser.agent.log.clear").catch(() => null);
    if (done) banner(L.agentLogCleared(done.removed), "ok");
    await api?.storage?.local?.remove?.(AGENT_SHOTS_KEY)?.catch?.(() => {});
    list.replaceChildren();
    gallery.replaceChildren();
    gallery.hidden = true;
    list.hidden = true;
    clear.hidden = true;
    small.textContent = agentLogLine(null, lang());
  });
  // Below the title, the whole width: no control inside the title's label.
  const extra = document.createElement("div");
  extra.className = "row-extra";
  extra.append(shotsLabel, shotsHint, list, gallery, clear);
  row.append(extra);
  return row;
}

/** Network check: reach Quad9, the add-ons site and GitHub on demand. */
function networkRow() {
  const lang = () => (document.documentElement.lang === "fr" ? "fr" : "en");
  const { row, small, button } = actionRow(L.network, L.networkHint, L.networkCheck, "network-check");
  row.dataset.key = "réseau network dns vpn proxy hors ligne offline quad9 connexion";
  button.addEventListener("click", async () => {
    button.disabled = true;
    small.textContent = "…";
    const result = await rpc("browser.network.check").catch(() => null);
    small.textContent = networkLine(result, lang());
    button.disabled = false;
  });
  return row;
}

/** Engine pages (about:logins…), which only the launcher can open. */
function enginePagesRow() {
  const { row, small, button } = actionRow(L.enginePages, L.enginePagesHint, L.openPage, "engine-page-open");
  row.dataset.key = "mots de passe passwords autorisations permissions caméra micro https exceptions importer import chrome edge pisteurs trackers plantage crash extensions addons";
  const pick = document.createElement("select");
  pick.id = "engine-page";
  pick.setAttribute("aria-label", L.enginePages);
  for (const page of ENGINE_PAGES) pick.append(new Option(L.pageNames[page], page));
  const buttons = document.createElement("span");
  buttons.className = "buttons";
  buttons.append(pick, button);
  row.classList.add("with-buttons");
  row.append(buttons);
  button.addEventListener("click", async () => {
    try {
      const r = await rpc("browser.page.open", { page: pick.value });
      small.textContent = r.opened ? `${L.pageNames[pick.value]} · ${r.url}` : r.url;
    } catch (err) {
      banner(String(err.message ?? err), "error");
    }
  });
  return row;
}

/** Keyboard shortcuts: the current ones, and Firefox's page to change them. */
async function shortcutsRow() {
  const all = await api?.commands?.getAll?.().catch(() => []) ?? [];
  const list = all
    .filter((c) => c.shortcut)
    .map((c) => `${c.shortcut} · ${c.description || c.name}`)
    .slice(0, 12);
  const { row, small, button } = actionRow(L.keyShortcuts, list.length ? list.join(" — ") : L.keyShortcutsHint, L.keyShortcutsEdit, "shortcuts-edit");
  row.dataset.key = "raccourcis clavier keyboard shortcuts touches keys";
  button.title = L.keyShortcutsHint;
  button.addEventListener("click", async () => {
    const open = api?.commands?.openShortcutSettings;
    const opened = open ? await open.call(api.commands).then(() => true, () => false) : false;
    if (!opened) {
      small.textContent = L.keyShortcutsManual;
      banner(L.keyShortcutsManual, "info");
    }
  });
  return row;
}

/**
 * The user's own bangs (`!key https://…{q}…`), kept in `storage.local`: they
 * work on the start page, in OxideFox Search and in the command bar.
 */
async function bangsRow() {
  const saved = (await api?.storage?.local?.get(CUSTOM_BANGS_KEY).catch(() => null))?.[CUSTOM_BANGS_KEY] ?? {};
  const summary = (bangs) => (Object.keys(bangs).length ? Object.entries(bangs).map(([k, b]) => `!${k} · ${b.name}`).join(" — ") : L.bangsNone);
  const { row, small, button } = actionRow(L.bangs, summary(saved), L.keyShortcutsEdit, "bangs-edit");
  row.dataset.key = "bangs raccourcis de recherche search shortcuts moteurs engines";
  let current = saved;
  button.addEventListener("click", async () => {
    const text = await askUser(L.bangsHint, { ok: L.save, value: customBangsText(current) || "!lbc https://www.leboncoin.fr/recherche?text={q}" });
    if (typeof text !== "string") return;
    const { bangs, errors } = parseCustomBangs(text);
    await api?.storage?.local?.set({ [CUSTOM_BANGS_KEY]: bangs });
    current = bangs;
    small.textContent = summary(bangs);
    banner(errors.length ? `${L.bangsRefused} ${errors.join(", ")}` : L.bangsSaved, errors.length ? "error" : "info");
  });
  return row;
}

/** Banks (and webmail, if chosen) in containers of their own. */
async function containersRow() {
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.key = "conteneurs containers banque bank messagerie mail webmail isolation cookies";
  const label = document.createElement("label");
  label.htmlFor = "auto-containers";
  label.textContent = L.containers;
  const small = document.createElement("small");
  small.textContent = L.containersHint;
  label.append(small);
  const pick = document.createElement("select");
  pick.id = "auto-containers";
  for (const mode of AUTO_CONTAINER_MODES) pick.append(new Option(L.containersModes[mode], mode));
  pick.value = containerMode((await api?.storage?.local?.get(AUTO_CONTAINERS_KEY).catch(() => null))?.[AUTO_CONTAINERS_KEY]);
  pick.addEventListener("change", async () => {
    await api?.storage?.local?.set({ [AUTO_CONTAINERS_KEY]: containerMode(pick.value) });
    banner(L.containersSaved, "info");
  });
  row.append(label, pick);
  return row;
}

/** Battery mode: lighter while the computer runs on battery. */
async function batteryRow() {
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.key = "batterie battery énergie energy économie saver portable laptop autonomie";
  const label = document.createElement("label");
  label.htmlFor = "battery-mode";
  label.textContent = L.battery;
  const small = document.createElement("small");
  small.textContent = L.batteryHint;
  label.append(small);
  const pick = document.createElement("select");
  pick.id = "battery-mode";
  for (const mode of BATTERY_MODES) pick.append(new Option(L.batteryModes[mode], mode));
  pick.value = batteryMode((await api?.storage?.local?.get(BATTERY_KEY).catch(() => null))?.[BATTERY_KEY]);
  pick.addEventListener("change", async () => {
    await api?.storage?.local?.set({ [BATTERY_KEY]: batteryMode(pick.value) });
    banner(L.batterySaved, "info");
  });
  row.append(label, pick);
  return row;
}

/** The reading memory: how many days the text of read pages is kept. */
async function readingRow() {
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.key = "mémoire lecture reading memory texte text pages lues retrouver find history historique";
  const label = document.createElement("label");
  label.htmlFor = "reading-days";
  label.textContent = L.reading;
  const small = document.createElement("small");
  small.textContent = L.readingHint;
  label.append(small);
  const pick = document.createElement("select");
  pick.id = "reading-days";
  for (const days of READING_CHOICES) pick.append(new Option(L.readingChoices[days], String(days)));
  pick.value = String(readingDays((await api?.storage?.local?.get(READING_DAYS_KEY).catch(() => null))?.[READING_DAYS_KEY]));
  pick.addEventListener("change", async () => {
    await api?.storage?.local?.set({ [READING_DAYS_KEY]: readingDays(pick.value) });
    banner(L.readingSaved, "info");
  });
  row.append(label, pick);
  return row;
}

/** Tor Browser: found or not, open it or get it. */
async function torRow() {
  const state = await rpc("browser.tor.get").catch(() => null);
  const found = Boolean(state?.found);
  const { row, button } = actionRow(L.torBrowser, found ? L.torFound(state.path) : L.torMissing, found ? L.torOpen : L.torDownload, "tor-open");
  row.dataset.key = "tor onion anonymous anonyme vpn";
  button.addEventListener("click", async () => {
    if (!found) {
      await api.tabs.create({ url: state?.download ?? "https://www.torproject.org/download/" }).catch(() => {});
      return;
    }
    await rpc("browser.tor.open").catch((err) => banner(String(err.message ?? err), "error"));
  });
  return row;
}

/** The HUD's skills vault: export to a file, import from one. */
async function vaultRow() {
  const read = async () => (await api.storage.local.get(VAULT_KEY).catch(() => ({})))?.[VAULT_KEY];
  const { row, small, button } = actionRow(L.vault, L.vaultCount(userEntries(await read()).length), L.exportSettings, "vault-export");
  row.dataset.key = "vault";
  button.addEventListener("click", async () => {
    const text = `${JSON.stringify(exportVault(await read()), null, 2)}\n`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    link.download = `oxidefox-vault-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  const label = document.createElement("label");
  label.className = "vault-import";
  label.textContent = L.importSettings;
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  label.append(input);
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    let entries;
    try {
      entries = entriesToImport(await file.text());
    } catch {
      return banner(L.vaultUnreadable, "error");
    }
    const vault = await openVault(api.storage);
    const added = entries.filter((e) => vault.add(e).ok).length;
    // The daemon's copy too, where agents search it (best effort).
    await Promise.all(entries.map((entry) => rpc("vault.upsert", { entry }).catch(() => null)));
    banner(L.vaultImported(added, entries.length - added), added ? "ok" : "error");
    setTimeout(async () => (small.textContent = L.vaultCount(userEntries(await read()).length)), 300);
  });
  // One SKILL.md per entry, in Downloads/oxidefox-skills/<name>/.
  const skills = document.createElement("button");
  skills.type = "button";
  skills.id = "vault-skills";
  skills.className = "inline";
  skills.textContent = L.vaultSkills;
  skills.title = L.vaultSkillsHint;
  skills.addEventListener("click", async () => {
    const files = skillFiles(await read());
    if (!files.length) return banner(L.vaultCount(0), "error");
    let saved = 0;
    for (const file of files) {
      const url = URL.createObjectURL(new Blob([file.text], { type: "text/markdown" }));
      try {
        await api.downloads.download({ url, filename: `oxidefox-skills/${file.path}`, conflictAction: "overwrite", saveAs: false });
        saved++;
      } catch {
        // counted below
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    }
    banner(L.vaultSkillsSaved(saved, files.length), saved === files.length ? "ok" : "error");
  });
  const buttons = document.createElement("div");
  buttons.className = "buttons";
  button.replaceWith(buttons);
  buttons.append(button, skills, label);
  return row;
}

/** "My OxideFox data": the interface's own data in one JSON file, and back. */
async function dataRow() {
  const all = async () => (await api.storage.local.get(null).catch(() => ({}))) ?? {};
  const count = async () => Object.keys(buildExport(await all(), { details: true, apiHistory: true }).items).length;
  const { row, small, button } = actionRow(L.dataTitle, L.dataStatus(await count()), L.exportSettings, "data-export");
  row.dataset.key = "data";
  const sensitive = document.createElement("label");
  sensitive.className = "data-sensitive";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.id = "data-sensitive";
  sensitive.append(box, document.createTextNode(` ${L.dataSensitive}`));
  button.addEventListener("click", async () => {
    const out = buildExport(await all(), { details: box.checked, apiHistory: box.checked, version: api?.runtime?.getManifest?.().version ?? "" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([`${JSON.stringify(out, null, 2)}\n`], { type: "application/json" }));
    link.download = exportFileName();
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    banner(L.dataExported(Object.keys(out.items).length, out.left.length), "ok");
  });
  const label = document.createElement("label");
  label.className = "vault-import";
  label.textContent = L.dataImport;
  const input = document.createElement("input");
  input.type = "file";
  input.id = "data-import";
  input.accept = ".json,application/json";
  label.append(input);
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > MAX_IMPORT_CHARS) return banner(IMPORT_TOO_BIG, "error");
    const parsed = parseImport(await file.text());
    if (!parsed.ok) return banner(parsed.error, "error");
    const lines = summarize(parsed.items).map((s) => `• ${s.label} (${s.count})`);
    if (!(await askUser(L.dataConfirm(lines, parsed.exported.slice(0, 10)), { ok: L.dataImport }))) return;
    try {
      await api.storage.local.set(parsed.items);
    } catch (err) {
      return banner(String(err?.message ?? err), "error");
    }
    banner(L.dataImported(Object.keys(parsed.items).length, parsed.dropped), "ok");
    small.textContent = L.dataStatus(await count());
  });
  const buttons = document.createElement("div");
  buttons.className = "buttons";
  button.replaceWith(buttons);
  buttons.append(button, label);
  row.append(sensitive);
  return row;
}

/** "About OxideFox": every version in one line, and the release notes. */
/** How often each tool was used, counted on this PC only; "Copy" to share. */
async function usageRow() {
  const lang = document.documentElement.lang === "fr" ? "fr" : "en";
  const words = USAGE_TEXT[lang];
  const stored = (await api?.storage?.local?.get(USAGE_KEY).catch(() => null))?.[USAGE_KEY];
  const { row, small, button } = actionRow(words.title, usageSummary(stored, lang), words.copy, "usage-copy");
  row.dataset.key = "usage usage outils tools statistiques statistics compteur counter";
  const hint = document.createElement("small");
  hint.textContent = words.hint;
  small.after(hint);
  button.addEventListener("click", async () => {
    const now = (await api?.storage?.local?.get(USAGE_KEY).catch(() => null))?.[USAGE_KEY];
    try {
      await navigator.clipboard.writeText(shareText(now, api?.runtime?.getManifest?.().version ?? ""));
      banner(words.copied, "ok");
    } catch (err) {
      banner(String(err?.message ?? err), "error");
    }
  });
  return row;
}

async function aboutRow() {
  const [info, health] = await Promise.all(["browser.info", "health.status"].map((m) => rpc(m).catch(() => null)));
  const hud = api?.runtime?.getManifest?.().version ?? "";
  // The blocker's version (it updates itself, apart from the engine).
  const ids = ["uBlock0@raymondhill.net", "uBOLiteRedux@raymondhill.net"];
  const addons = await Promise.all(ids.map((id) => api?.management?.get?.(id).catch(() => null)));
  const lite = !addons[0]?.version && addons[1]?.version;
  const ublock = lite ? `Lite ${addons[1].version}` : (addons[0]?.version ?? "");
  const { row, button } = actionRow(L.about, aboutLine({ info, health, hud, ublock }), L.releaseNotes, "about-notes");
  row.dataset.key = "about";
  const stale = engineAgeWarning(info, document.documentElement.lang === "fr" ? "fr" : "en");
  if (stale) {
    const warning = document.createElement("small");
    warning.className = "warning";
    warning.textContent = stale;
    row.querySelector("label")?.append(warning);
  }
  // Every release's notes, inside the browser (the page links to GitHub).
  button.addEventListener("click", () => {
    const local = api?.runtime?.getURL?.("pages/whats-new.html?all");
    open(local ?? releasePage(info?.version), "_blank", "noopener");
  });
  return row;
}

async function showBackups(lang) {
  let state;
  try {
    state = await rpc("browser.backup.list");
  } catch {
    return;
  }
  const anchor = document.querySelector("main.settings > fieldset:last-of-type") ?? $("form");
  anchor.after(backupsSection(state, lang));
}

async function main() {
  let managed = {};
  try {
    managed = (await api.storage.managed.get(null)) ?? {};
  } catch {
    managed = {};
  }
  const live = await api?.storage?.local?.get(LIVE_LOOK_KEY).catch(() => null);
  const look = normalizeSettings(withLiveLook(managed, live?.[LIVE_LOOK_KEY]));
  const lang = pickLanguage(look.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  L = LABELS[lang];
  document.documentElement.lang = lang;
  document.documentElement.dataset.theme = look.theme;
  preview(look.accent);
  document.title = L.title;
  $("title").textContent = L.title;
  $("save").textContent = L.save;
  $("discard").textContent = L.discard;
  $("restart-hint").textContent = L.restartHint;
  $("save-restart").textContent = L.saveRestart;
  $("reset").textContent = L.reset;
  // Named before the first daemon call: a button never goes without a name,
  // even while the settings load (the accessibility audit in CI).
  $("export").textContent = L.exportSettings;
  $("import-text").textContent = L.importSettings;
  try {
    snapshot = await rpc("browser.config.get");
  } catch {
    for (const id of ["save", "save-restart", "reset"]) $(id).disabled = true;
    $("export").hidden = true;
    $("import").closest("label").hidden = true;
    return banner(L.offline, "error", lang === "fr" ? "%LOCALAPPDATA%\\OxideFox\\config.json" : "%LOCALAPPDATA%\\OxideFox\\config.json · ~/.local/share/oxidefox/config.json");
  }
  render(lang);
  $("form").addEventListener("input", refreshState);
  $("form").addEventListener("change", refreshState);
  $("discard").addEventListener("click", () => {
    render(lang);
    $("banner").hidden = true;
  });
  $("filter").placeholder = L.filter;
  $("filter").setAttribute("aria-label", L.filter);
  $("filter").addEventListener("input", applyFilter);
  $("filter").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && $("filter").value) {
      event.preventDefault();
      $("filter").value = "";
      applyFilter();
    }
  });
  // Leaving with unsaved changes asks first.
  addEventListener("beforeunload", (event) => {
    if (unsaved()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  // Ctrl+F stays the page's find bar; "/" jumps to the settings search and
  // Ctrl+S (⌘S) saves.
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!$("save").disabled) save(false);
      return;
    }
    if (event.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "")) {
      event.preventDefault();
      $("filter").focus();
    }
  });
  if (Array.isArray(snapshot.warnings) && snapshot.warnings.length > 0) {
    banner(L.configWarnings, "error", snapshot.warnings.join("\n"));
  }
  await systemSection();
  await showBackups(lang);
  paintJump();
  rpc("browser.info")
    .then((info) => {
      if (isPreview(info?.version)) {
        const badge = $("preview-badge");
        badge.textContent = L.preview;
        badge.title = L.previewTitle;
        badge.hidden = false;
      }
      if (info?.safeMode) banner(L.safeMode, "error");
    })
    .catch(() => {});
  $("save").addEventListener("click", () => save(false));
  $("save-restart").addEventListener("click", () => save(true));
  $("export").addEventListener("click", () => {
    const text = `${JSON.stringify(exportConfig(snapshot.config), null, 2)}\n`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    link.download = `oxidefox-settings-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  $("import").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    let parsed;
    try {
      parsed = importValues(await file.text(), snapshot.keys.map((k) => k.key));
    } catch {
      return banner(L.importFailed, "error");
    }
    try {
      snapshot = await rpc("browser.config.set", { values: parsed.values });
      render(lang);
      banner(L.imported(Object.keys(parsed.values).length, parsed.ignored), "ok");
    } catch (err) {
      banner(String(err.message ?? err), "error");
    }
  });
  $("reset").addEventListener("click", async () => {
    if (!(await askUser(L.confirmReset, { ok: L.reset, danger: true }))) return;
    try {
      snapshot = await rpc("browser.config.reset");
      render(lang);
      banner(L.saved, "ok");
    } catch (err) {
      banner(String(err.message ?? err), "error");
    }
  });
}

main();
