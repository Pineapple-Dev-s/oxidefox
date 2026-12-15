/**
 * library.mjs
 *
 * The sidebar's Library panel: reading list, named sessions, bookmark
 * housekeeping (duplicates, dead links) and the extensions check. Lists
 * stay in storage.local; the link and extension checks go through the
 * launcher (`browser.links.check`, `browser.extensions.info`) only when a
 * button is pressed.
 */

import { h } from "../src/hud/overlay.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import {
  LIBRARY_KEYS,
  addToReadingList,
  deadBookmarks,
  duplicateBookmarks,
  extensionReport,
  RISKY_PERMISSIONS,
  flattenBookmarks,
  removeFromReadingList,
  saveSession,
  sessionTabs,
  setStartupSession,
} from "../src/hud/library-model.mjs";
import { OFFLINE_KEY, addCopy, readerUrl, removeCopy } from "../src/hud/offline-model.mjs";

/**
 * Mount the Library into `root`.
 * @param {HTMLElement} root  an empty section
 * @param {{ send: (message: object) => Promise<any>, browser: any, now?: () => number }} deps
 * @returns {{ refresh: () => Promise<void> }}
 */
export function mountLibrary(root, { send, browser, now = Date.now }) {
  const doc = root.ownerDocument;
  const el = (tag, attrs, ...children) => h(doc, tag, attrs, ...children);
  const store = browser.storage.local;
  const rpc = async (method, params) => {
    const reply = await send({ type: MSG.RPC, method, params }).catch((err) => ({ ok: false, error: String(err?.message ?? err) }));
    if (reply?.ok && reply.via !== "daemon") return { ok: false, error: "Start OxideFox with its launcher for this check." };
    return reply ?? { ok: false, error: "no answer" };
  };
  const read = async (key) => (await store.get(key))?.[key] ?? [];
  const activeTab = async () => (await browser.tabs.query({ active: true, currentWindow: true }))[0];

  // --- reading list -------------------------------------------------------------
  const readingList = el("ul", { class: "list", id: "reading-list" });
  const copies = async () => (await store.get(OFFLINE_KEY))?.[OFFLINE_KEY] ?? {};
  // Taking an entry off the list takes its offline copy too.
  const dropEntry = async (url) =>
    store.set({ [LIBRARY_KEYS.reading]: removeFromReadingList(await read(LIBRARY_KEYS.reading), url), [OFFLINE_KEY]: removeCopy(await copies(), url) });
  const paintReading = async () => {
    const list = await read(LIBRARY_KEYS.reading);
    const offline = await copies();
    readingList.replaceChildren(
      ...(list.length === 0
        ? [el("li", { class: "muted" }, "Nothing to read later. Alt+K → Read Later, or the button above.")]
        : list.slice(0, 50).map((item) =>
            el(
              "li",
              {},
              el("b", {}, item.title),
              el("div", { class: "muted" }, new URL(item.url).host),
              el(
                "div",
                { class: "row" },
                el("button", { type: "button", onclick: () => browser.tabs.create({ url: item.url }) }, "Open"),
                ...(offline[item.url] ? [el("button", { type: "button", class: "offline", title: "The copy kept when it was added: readable without the network", onclick: () => browser.tabs.create({ url: readerUrl(browser.runtime.getURL, item.url) }) }, "Offline")] : []),
                el("button", { type: "button", title: "Open and remove from the list", onclick: async () => (await browser.tabs.create({ url: item.url }), await dropEntry(item.url), paintReading()) }, "Read"),
                el("button", { type: "button", onclick: async () => (await dropEntry(item.url), paintReading()) }, "Remove"),
              ),
            ),
          )),
    );
  };
  const addReading = el("button", { type: "button", id: "reading-add" }, "Add this tab");
  addReading.addEventListener("click", async () => {
    const tab = await activeTab();
    const at = now();
    await store.set({ [LIBRARY_KEYS.reading]: addToReadingList(await read(LIBRARY_KEYS.reading), tab, at) });
    // The offline copy: the background reads the active tab's main text.
    const page = await send({ type: MSG.PAGE_TEXT }).catch(() => null);
    if (page?.ok && page.markdown && page.url === tab?.url) {
      await store.set({ [OFFLINE_KEY]: addCopy(await copies(), { url: tab.url, title: tab.title, markdown: page.markdown }, at) });
    }
    await paintReading();
  });

  // --- sessions -----------------------------------------------------------------
  const sessionName = el("input", { type: "text", id: "session-name", placeholder: "Session name (e.g. Invoices)", "aria-label": "Session name", maxlength: "80" });
  const sessionSave = el("button", { type: "button", id: "session-save" }, "Save this window");
  const sessionNote = el("p", { class: "hint", "aria-live": "polite" });
  const sessionList = el("ul", { class: "list", id: "sessions" });
  const paintSessions = async () => {
    const sessions = await read(LIBRARY_KEYS.sessions);
    sessionList.replaceChildren(
      ...(sessions.length === 0
        ? [el("li", { class: "muted" }, "No saved session.")]
        : sessions.map((s) =>
            el(
              "li",
              {},
              el("b", {}, s.name),
              el("div", { class: "muted" }, `${s.tabs.length} ${s.tabs.length === 1 ? "tab" : "tabs"} · ${new Date(s.saved).toLocaleString()}${s.startup ? " · opens at every start" : ""}`),
              el(
                "div",
                { class: "row" },
                el("button", { type: "button", onclick: () => openSession(s) }, "Open in a new window"),
                el("button", { type: "button", title: "Open these tabs (pinned ones pinned) every time OxideFox starts", onclick: async () => (await store.set({ [LIBRARY_KEYS.sessions]: setStartupSession(await read(LIBRARY_KEYS.sessions), s.startup ? null : s.name) }), paintSessions()) }, s.startup ? "Stop opening at start" : "Open at start"),
                el("button", { type: "button", onclick: async () => (await store.set({ [LIBRARY_KEYS.sessions]: (await read(LIBRARY_KEYS.sessions)).filter((x) => x.name !== s.name) }), paintSessions()) }, "Delete"),
              ),
            ),
          )),
    );
  };
  const openSession = async (session) => {
    const tabs = sessionTabs(session);
    if (tabs.length === 0) return;
    const win = await browser.windows.create({ url: tabs.map((t) => t.url) });
    for (const [i, t] of tabs.entries()) if (t.pinned && win?.tabs?.[i]) await browser.tabs.update(win.tabs[i].id, { pinned: true }).catch(() => {});
  };
  sessionSave.addEventListener("click", async () => {
    try {
      const tabs = await browser.tabs.query({ currentWindow: true });
      await store.set({ [LIBRARY_KEYS.sessions]: saveSession(await read(LIBRARY_KEYS.sessions), sessionName.value, tabs, now()) });
      sessionNote.textContent = `Saved “${sessionName.value.trim()}”.`;
      sessionName.value = "";
      await paintSessions();
    } catch (err) {
      sessionNote.textContent = String(err?.message ?? err);
    }
  });

  // --- bookmarks ----------------------------------------------------------------
  const bookmarkOut = el("ul", { class: "list", id: "bookmark-report" });
  const bookmarkNote = el("p", { class: "hint", "aria-live": "polite" });
  const allBookmarks = async () => flattenBookmarks(await browser.bookmarks.getTree());
  const removeRow = (b, li) =>
    el("button", { type: "button", onclick: async () => (await browser.bookmarks.remove(b.id), li.remove()) }, "Delete");
  const findDuplicates = el("button", { type: "button", id: "bookmarks-duplicates" }, "Find duplicates");
  findDuplicates.addEventListener("click", async () => {
    const groups = duplicateBookmarks(await allBookmarks());
    bookmarkNote.textContent = groups.length ? `${groups.length} addresses are bookmarked more than once.` : "No duplicate bookmark.";
    bookmarkOut.replaceChildren(
      ...groups.slice(0, 100).flatMap((g) =>
        g.items.slice(1).map((b) => {
          const li = el("li", {}, el("b", {}, b.title), el("div", { class: "muted" }, `${b.folder || "—"} · also in ${g.items[0].folder || "—"}`));
          li.append(el("div", { class: "row" }, removeRow(b, li)));
          return li;
        }),
      ),
    );
  });
  const checkLinks = el("button", { type: "button", id: "bookmarks-check" }, "Check links");
  checkLinks.addEventListener("click", async () => {
    const bookmarks = (await allBookmarks()).filter((b) => /^https?:/i.test(b.url));
    checkLinks.disabled = true;
    const results = [];
    for (let i = 0; i < bookmarks.length; i += 100) {
      bookmarkNote.textContent = `Checking ${Math.min(i + 100, bookmarks.length)} of ${bookmarks.length}…`;
      const reply = await rpc("browser.links.check", { urls: bookmarks.slice(i, i + 100).map((b) => b.url) });
      if (!reply.ok) {
        bookmarkNote.textContent = reply.error;
        checkLinks.disabled = false;
        return;
      }
      results.push(...(reply.result?.results ?? []));
    }
    checkLinks.disabled = false;
    const dead = deadBookmarks(bookmarks, results);
    bookmarkNote.textContent = dead.length ? (dead.length === 1 ? "1 bookmark no longer answers (404, 410 or no server)." : `${dead.length} bookmarks no longer answer (404, 410 or no server).`) : `All ${bookmarks.length} bookmarks answer.`;
    bookmarkOut.replaceChildren(
      ...dead.map((b) => {
        const li = el("li", {}, el("b", {}, b.title), el("div", { class: "muted" }, `${b.status ? `HTTP ${b.status}` : "no answer"} · ${b.url}`));
        li.append(el("div", { class: "row" }, el("button", { type: "button", onclick: () => browser.tabs.create({ url: `https://web.archive.org/web/${b.url}` }) }, "Archived copy"), removeRow(b, li)));
        return li;
      }),
    );
  });

  // --- extensions ---------------------------------------------------------------
  // `management` (listing and turning off extensions, uBlock Origin
  // included) is an optional permission: Firefox asks the user the first
  // time, from the click itself (the request must be the handler's first
  // call to count as the user's gesture).
  const askManagement = async () => {
    const granted = await browser.permissions.request({ permissions: ["management"] }).catch(() => false);
    if (!granted) extNote.textContent = "OxideFox needs Firefox's permission to list your extensions; nothing was read or changed.";
    return granted;
  };
  const extOut = el("ul", { class: "list", id: "extensions-report" });
  const extNote = el("p", { class: "hint", "aria-live": "polite" });
  const STATE = { stale: "no update for over a year", unlisted: "not from addons.mozilla.org", unknown: "not checked", ok: "maintained" };
  const paintExtensions = (report) =>
    extOut.replaceChildren(
      ...(report.length === 0
        ? [el("li", { class: "muted" }, "No extension besides OxideFox's own (uBlock Origin shows here when installed).")]
        : report.map((x) => {
            const toggle = el("button", { type: "button" }, x.enabled ? "Turn off in this profile" : "Turn on");
            toggle.addEventListener("click", async () => {
              if (!(await askManagement())) return;
              await browser.management.setEnabled(x.id, !x.enabled);
              x.enabled = !x.enabled;
              toggle.textContent = x.enabled ? "Turn off in this profile" : "Turn on";
            });
            return el(
              "li",
              { "data-state": x.state },
              el("b", {}, x.name),
              el("div", { class: "muted" }, `${STATE[x.state]}${x.lastUpdated ? ` · last update ${x.lastUpdated.slice(0, 10)}` : ""}${x.installType !== "normal" ? ` · ${x.installType}` : ""}`),
              ...(x.risks.length ? [el("div", { class: "muted" }, `Can: ${x.risks.map((p) => RISKY_PERMISSIONS[p]).join(", ")}`)] : []),
              el("div", { class: "row" }, toggle),
            );
          })),
    );
  const checkExtensions = el("button", { type: "button", id: "extensions-check" }, "Check extensions");
  checkExtensions.addEventListener("click", async () => {
    if (!(await askManagement())) return;
    const addons = await browser.management.getAll();
    const ids = addons.filter((a) => a.type === "extension" && a.id !== "oxidefox@oxidefox.dev").map((a) => a.id);
    extNote.textContent = "Asking addons.mozilla.org…";
    const reply = ids.length ? await rpc("browser.extensions.info", { ids: ids.slice(0, 50) }) : { ok: true, result: { extensions: [] } };
    const report = extensionReport(addons, reply.ok ? reply.result?.extensions : [], now());
    extNote.textContent = reply.ok ? `${report.filter((x) => x.state === "stale").length} without an update for over a year, ${report.filter((x) => x.state === "unlisted").length} not from addons.mozilla.org.` : reply.error;
    paintExtensions(report);
  });

  root.replaceChildren(
    el("h2", { id: "h-library" }, "Library"),
    el("h3", {}, "Read later"),
    el("div", { class: "row" }, addReading),
    readingList,
    el("h3", {}, "Sessions"),
    el("div", { class: "row" }, sessionName, sessionSave),
    sessionNote,
    sessionList,
    el("h3", {}, "Bookmarks"),
    el("div", { class: "row" }, findDuplicates, checkLinks),
    bookmarkNote,
    bookmarkOut,
    el("h3", {}, "Extensions"),
    el("p", { class: "hint" }, "Asks addons.mozilla.org when each extension was last updated. Turning one off affects this profile only."),
    el("div", { class: "row" }, checkExtensions),
    extNote,
    extOut,
  );
  browser.storage.onChanged?.addListener?.((changes, area) => {
    if (area !== "local") return;
    if (changes[LIBRARY_KEYS.reading] || changes[OFFLINE_KEY]) paintReading().catch(() => {});
    if (changes[LIBRARY_KEYS.sessions]) paintSessions().catch(() => {});
  });
  const refresh = async () => {
    await paintReading();
    await paintSessions();
  };
  refresh().catch(() => {});
  return { refresh };
}
