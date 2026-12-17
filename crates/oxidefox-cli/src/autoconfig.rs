//! # Engine script (Gecko AutoConfig)
//!
//! Some things an extension cannot do; the launcher of a bundled engine
//! writes a small AutoConfig script next to it: `defaults/pref/` points
//! Gecko at [`CFG_FILE`] in the engine folder, which runs once at start-up
//! with chrome privileges. The script is the same for every profile; what it
//! does comes from [`SETTINGS_FILE`], written in each profile by the
//! launcher ([`settings_json`]), so profiles sharing the engine keep their
//! own settings.
//!
//! **Memory trimmer** (`memory: saver` or `extreme`). CI measured that, with
//! every tab still loaded, Gecko's *Minimize memory usage* (about:memory)
//! gives back a lot once uBlock Origin has compiled its lists: 20 mixed tabs
//! went from 2,439 MB to 1,964 MB (Linux PSS). Nothing is unloaded; garbage
//! is collected and caches (decoded images, fonts…) are dropped, then
//! rebuilt when needed:
//!
//! - one pass [`STARTUP_SECS`] after the start: on a new profile, uBlock
//!   Origin has compiled its lists by then and left the garbage of it (the
//!   CI memory lab measured 1,246 MB with six sites without the early pass,
//!   1,019 MB with it, December 2026). It waits, 15 s at a time and at most
//!   [`STARTUP_POSTPONES`] times, while the user typed or moved the mouse in
//!   the last [`STARTUP_QUIET_SECS`] s. The delay is the pref
//!   `oxidefox.memory.startup_secs` (at least 5); a second one, the same
//!   way, [`LATE_STARTUP_SECS`] after the start (`startup-late`: on a new
//!   profile the lists uBlock did not ship with arrive in between and
//!   memory grew back 45 s after the first pass in the lab),
//! - one pass when uBlock Origin's process (the extension process) has
//!   grown by [`BLOCKER_GROWTH_MB`] and then stayed under
//!   [`BLOCKER_QUIET_PERCENT`] % of one core for [`BLOCKER_POLL_SECS`]:
//!   it compiled or updated its lists (at the first start, but also when a
//!   list expires during a session) and the garbage is collected then, not
//!   at the next idle period; at most every [`BLOCKER_GAP_SECS`]
//!   (`blocker-settled`; off with `oxidefox.memory.blocker_watch` false),
//! - one pass each time the user has been idle for [`IDLE_SECS`],
//! - one pass when OxideFox has been in the background for
//!   [`BACKGROUND_SECS`] (every window minimised or another program in
//!   front, while the user works elsewhere: Gecko's idle timer only counts
//!   time without keyboard or mouse anywhere); the delay is the pref
//!   `oxidefox.memory.background_secs`, and the default-branch pref
//!   `oxidefox.memory.background_requests` counts the times it was due,
//! - never two passes less than [`MIN_GAP_SECS`] apart.
//!
//! It counts its passes in the default-branch pref `oxidefox.memory.trims`
//! (never saved), names the last one in `oxidefox.memory.last_trim`
//! (`startup`, `startup-late`, `blocker-settled`, `idle` or `background`) and sets `oxidefox.autoconfig` so
//! tests can see it ran.
//!
//! **Thumbnails helper** (with the trimmer): Firefox's per-window
//! `BrowserThumbnails` still asks Places for the new tab page's top sites
//! after every page load, before checking that thumbnails are off
//! (`browser.pagethumbnails.capturing_disabled`, set at the same levels).
//! The script removes it from `browser-window-idle-tasks` before the first
//! window, and sets `oxidefox.thumbnails_helper_off` (memory lab, E02).
//!
//! **Separate search bar** (`search_bar`). Firefox dropped the pref that
//! used to show it (`browser.search.widget.inNavBar` is now only written
//! by the toolbar code); the launcher writes `oxidefox.search_bar` instead
//! and the script puts Firefox's search box right of the address bar with
//! the toolbar API (CustomizableUI), at start-up and as soon as the pref
//! changes. It only removes a search box it placed itself
//! (`oxidefox.search_bar.placed`), never one the user put there.
//!
//! **HTTPS-Only exceptions** (`https_exceptions`): the listed sites get
//! Gecko's "load insecurely" permission (the one the HTTPS-Only error page's
//! *Continue to HTTP Site* button grants); sites removed from the list lose
//! it. The list is remembered in `oxidefox.https_exceptions`.
//!
//! **Clipboard guard.** Firefox's password manager (about:logins) copies a
//! password or user name to the clipboard and leaves it there. The script
//! registers a small window actor pair on about:logins ([`ACTORS_DIR`],
//! written next to the script): when the page copies a login detail, the
//! browser process remembers a SHA-256 of it and, [`CLIPBOARD_SECS`] seconds
//! later, empties the clipboard **only if it still holds that text** (what
//! the user copied since is never touched). The delay is the pref
//! `oxidefox.clipboard.clear_secs` (0 turns the guard off); the default-branch
//! pref `oxidefox.clipboard.clears` counts the clears (never saved).
//!
//! **Tab memory** ([`TAB_MEMORY`]). Hovering a tab opens Gecko's preview
//! (title, address, thumbnail); the script adds a line with the memory of
//! the tab's processes, read with `ChromeUtils.requestProcInfo()` only while
//! the preview opens (at most once every 2 s), and how many other tabs share
//! those processes (sites from the same domain do). A sleeping tab reads
//! "uses no memory". `oxidefox.tab_memory` (default `true`) turns it off;
//! the default-branch pref `oxidefox.tab_memory.shown` counts the lines
//! shown (never saved). Freeing one tab is Firefox's own *Unload Tab* in the
//! tab's context menu.

use crate::working_set::QUIET_FILE;
use std::fs;
use std::io;
use std::path::Path;

/// The pref file that enables AutoConfig, in `<engine>/defaults/pref/`.
pub const PREF_FILE: &str = "oxidefox-autoconfig.js";
/// The AutoConfig script, in the engine folder.
pub const CFG_FILE: &str = "oxidefox.cfg";
/// First pass, seconds after the start.
pub const STARTUP_SECS: u32 = 30;
/// The start-up pass waits while the user typed or moved the mouse less
/// than this many seconds ago (at most [`STARTUP_POSTPONES`] times, 15 s each).
pub const STARTUP_QUIET_SECS: u32 = 3;
/// How many times the start-up pass may wait for a quiet moment.
pub const STARTUP_POSTPONES: u32 = 4;
/// A second start-up pass, seconds after the start: on a new profile,
/// uBlock Origin downloads and compiles the lists it did not ship with
/// after the first one.
pub const LATE_STARTUP_SECS: u32 = 120;
/// How often the extension process (uBlock Origin) is looked at.
pub const BLOCKER_POLL_SECS: u32 = 30;
/// A pass once the extension process has grown this much since the last
/// look after a pass, and gone quiet: uBlock compiled or updated its lists
/// and left the garbage of it (88 MB held on a Windows runner's new
/// profile, after the start-up passes had run).
pub const BLOCKER_GROWTH_MB: u32 = 48;
/// The extension process "is quiet" below this share of one core.
pub const BLOCKER_QUIET_PERCENT: u32 = 3;
/// Shortest interval between two such passes.
pub const BLOCKER_GAP_SECS: u32 = 300;
/// On Windows, the extension process counts as resting after this many
/// quiet looks in a row (one minute); the launcher empties its working set
/// 30 s later if it still rests (see `working_set.rs`).
pub const BLOCKER_QUIET_LOOKS: u32 = 2;
/// A pass after this many idle seconds.
pub const IDLE_SECS: u32 = 300;
/// Shortest interval between two passes.
pub const MIN_GAP_SECS: u32 = 600;
/// A pass once OxideFox has been in the background this many seconds.
pub const BACKGROUND_SECS: u32 = 60;

/// Seconds before a password copied from about:logins leaves the clipboard.
pub const CLIPBOARD_SECS: u32 = 30;
/// Folder of the engine's window actors, next to [`CFG_FILE`]; mapped to
/// `resource://oxidefox-actors/`.
pub const ACTORS_DIR: &str = "oxidefox-actors";
/// Child half of the clipboard guard (runs in about:logins' process).
pub const GUARD_CHILD: &str = r#"// OxideFox clipboard guard, written by the launcher: about:logins side.
// Tells the browser process when the page copies a login detail.
export class OxideFoxClipboardGuardChild extends JSWindowActorChild {
  handleEvent(event) {
    const detail = event.detail;
    if (event.type === "AboutLoginsCopyLoginDetail" && typeof detail === "string" && detail) {
      this.sendAsyncMessage("OxideFox:LoginDetailCopied", { text: detail });
    }
  }
}
"#;
/// Parent half of the clipboard guard (browser process).
pub const GUARD_PARENT: &str = r#"// OxideFox clipboard guard, written by the launcher: browser side.
// A login detail copied from about:logins leaves the clipboard after
// oxidefox.clipboard.clear_secs seconds, if the clipboard still holds it.
const digest = (text) => {
  const hash = Cc["@mozilla.org/security/hash;1"].createInstance(Ci.nsICryptoHash);
  hash.init(Ci.nsICryptoHash.SHA256);
  const bytes = new TextEncoder().encode(text);
  hash.update(bytes, bytes.length);
  return hash.finish(true);
};
const clipboardText = () => {
  try {
    const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
    transferable.init(null);
    transferable.addDataFlavor("text/plain");
    Services.clipboard.getData(transferable, Ci.nsIClipboard.kGlobalClipboard);
    const data = {};
    transferable.getTransferData("text/plain", data);
    return data.value.QueryInterface(Ci.nsISupportsString).data;
  } catch {
    return null;
  }
};
let pending = null;
export class OxideFoxClipboardGuardParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    if (name !== "OxideFox:LoginDetailCopied" || typeof data?.text !== "string") return;
    const secs = Services.prefs.getIntPref("oxidefox.clipboard.clear_secs", 0);
    if (secs <= 0) return;
    const copied = digest(data.text);
    pending?.cancel();
    const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    timer.initWithCallback(
      {
        notify() {
          if (pending === timer) pending = null;
          const now = clipboardText();
          if (now === null || digest(now) !== copied) return;
          Services.clipboard.emptyClipboard(Ci.nsIClipboard.kGlobalClipboard);
          const defaults = Services.prefs.getDefaultBranch("");
          defaults.setIntPref("oxidefox.clipboard.clears", defaults.getIntPref("oxidefox.clipboard.clears", 0) + 1);
        },
      },
      secs * 1000,
      Ci.nsITimer.TYPE_ONE_SHOT,
    );
    pending = timer;
  }
}
"#;

/// The tab-memory line of the tab preview (part of [`cfg_file`]; plain
/// JavaScript, no braces to escape).
pub const TAB_MEMORY: &str = r#"  // Tab memory: a line in Gecko's tab preview, read only while it opens.
  defaults.setBoolPref("oxidefox.tab_memory", true);
  defaults.setIntPref("oxidefox.tab_memory.shown", 0);
  // Why the last opening showed no line (or "shown"): read by the tests.
  defaults.setStringPref("oxidefox.tab_memory.last", "");
  const note = (why) => defaults.setStringPref("oxidefox.tab_memory.last", String(why).slice(0, 300));
  const locales = Cc["@mozilla.org/intl/localeservice;1"].getService(Ci.mozILocaleService);
  const windowMediator = Cc["@mozilla.org/appshell/window-mediator;1"].getService(Ci.nsIWindowMediator);
  onWindow.push((win) => {
    const doc = win.document;
    const panel = doc.getElementById("tab-preview-panel");
    const box = panel && panel.querySelector(".tab-preview-text-container");
    const browser = win.gBrowser;
    if (!box || typeof browser?.getTabPids !== "function" || typeof ChromeUtils.requestProcInfo !== "function") return note("not installed in this window");
    const line = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    line.className = "tab-preview-pid oxidefox-tab-memory";
    box.append(line);
    const french = () => String(locales.appLocaleAsBCP47).startsWith("fr");
    // The tab under the mouse (the preview follows it); without a mouse
    // (tests), the tab the panel is anchored to.
    let hovered = null;
    browser.tabContainer.addEventListener("mouseover", (event) => {
      const tab = event.target?.closest?.("tab");
      if (tab) hovered = tab;
    });
    browser.tabContainer.addEventListener("mouseout", (event) => {
      if (!browser.tabContainer.contains(event.relatedTarget)) hovered = null;
    });
    const allTabs = () => {
      const tabs = [];
      const list = windowMediator.getEnumerator("navigator:browser");
      while (list.hasMoreElements()) tabs.push(...(list.getNext().gBrowser?.tabs ?? []));
      return tabs;
    };
    let cache = { at: 0, info: null };
    let serial = 0;
    const show = async () => {
      const mine = ++serial;
      line.textContent = "";
      if (!user.getBoolPref("oxidefox.tab_memory", true)) return note("off");
      const anchored = panel.anchorNode?.closest?.("tab");
      const tab = hovered?.isConnected ? hovered : anchored;
      if (!tab) return note("no tab");
      const fr = french();
      let text = "";
      if (!tab.linkedPanel) {
        text = fr ? "Endormi : ne prend pas de mémoire" : "Asleep: uses no memory";
      } else {
        const pids = browser.getTabPids(tab);
        // A page of the browser itself (Settings, a blank tab): no process
        // of its own, it lives in the main one.
        if (!pids.length && tab.linkedBrowser && !tab.linkedBrowser.isRemoteBrowser) {
          line.textContent = fr ? "Page du navigateur : dans son processus principal" : "Browser page: in its main process";
          return note("main process");
        }
        if (!pids.length) return note("no process");
        if (!cache.info || Date.now() - cache.at > 2000) cache = { at: Date.now(), info: await ChromeUtils.requestProcInfo() };
        if (mine !== serial) return note("superseded");
        const sizes = new Map(cache.info.children.map((child) => [child.pid, child.memory]));
        const bytes = pids.reduce((sum, pid) => sum + (sizes.get(pid) || 0), 0);
        if (!bytes) return note("no memory for " + pids.join(",") + " among " + cache.info.children.length + " processes");
        const mb = new win.Intl.NumberFormat(fr ? "fr" : "en").format(Math.max(1, Math.round(bytes / 1048576)));
        const others = allTabs().filter((t) => t !== tab && t.linkedPanel && browser.getTabPids(t).some((pid) => pids.includes(pid))).length;
        text = fr ? "Mémoire : " + mb + " Mo" : "Memory: " + mb + " MB";
        if (others) text += fr ? " · processus partagé avec " + others + (others > 1 ? " autres onglets" : " autre onglet") : " · process shared with " + others + (others > 1 ? " other tabs" : " other tab");
      }
      line.textContent = text;
      defaults.setIntPref("oxidefox.tab_memory.shown", defaults.getIntPref("oxidefox.tab_memory.shown", 0) + 1);
      note("shown");
    };
    const run = () =>
      show().catch((error) => {
        note("error: " + error);
        Components.utils.reportError("OxideFox tab memory: " + error);
      });
    panel.addEventListener("popupshowing", () => note("opening"));
    panel.addEventListener("popupshown", run);
    // Another tab hovered while the preview is open: Gecko rewrites the title.
    const title = panel.querySelector(".tab-preview-title");
    if (title) new win.MutationObserver(() => panel.state === "open" && run()).observe(title, { childList: true, characterData: true, subtree: true });
  });
"#;

/// The signature check of the engine script (spliced into [`cfg_file`]).
///
/// Signatures are not required (the HUD is unsigned), so Gecko would load
/// an extension whose signature is missing or broken. Gecko still checks
/// the signature of every add-on in the profile, at install and again each
/// day (`signedState`). Here, an extension other than the HUD that is not
/// Mozilla-signed (state below `SIGNEDSTATE_SIGNED`) is turned off, at start
/// and when one is installed or turned on; built-in, system and temporary
/// add-ons have no state to check and are left alone.
/// `oxidefox.extensions.checked` counts the extensions checked and
/// `oxidefox.extensions.unsigned_disabled` lists the ones turned off.
pub const SIGNED_EXTENSIONS: &str = r#"  // Signed extensions: see the header.
  defaults.setIntPref("oxidefox.extensions.checked", 0);
  defaults.setStringPref("oxidefox.extensions.unsigned_disabled", "");
  let addonsWatched = false;
  onWindow.push(() => {
    if (addonsWatched) return;
    addonsWatched = true;
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const check = (addon) => {
      if (!addon || addon.type !== "extension" || addon.id === "oxidefox@oxidefox.dev") return;
      const state = addon.signedState;
      if (typeof state !== "number") return;
      defaults.setIntPref("oxidefox.extensions.checked", defaults.getIntPref("oxidefox.extensions.checked", 0) + 1);
      if (state >= AddonManager.SIGNEDSTATE_SIGNED || !addon.isActive) return;
      addon.disable().catch((error) => Components.utils.reportError("OxideFox: could not turn off " + addon.id + ": " + error));
      const off = defaults.getStringPref("oxidefox.extensions.unsigned_disabled", "").split(",").filter(Boolean);
      if (!off.includes(addon.id)) defaults.setStringPref("oxidefox.extensions.unsigned_disabled", [...off, addon.id].join(","));
      Components.utils.reportError("OxideFox: " + addon.id + " is not signed by Mozilla (state " + state + "): turned off");
    };
    AddonManager.getAddonsByTypes(["extension"]).then((addons) => addons.forEach(check));
    const listener = { onInstalled: check, onEnabled: check };
    AddonManager.addAddonListener(listener);
    keep.addonListener = listener;
  });
"#;

/// The per-profile settings file the script reads, in the profile folder.
pub const SETTINGS_FILE: &str = "oxidefox-autoconfig.json";

/// Largest [`SETTINGS_FILE`] the script reads (bytes): the launcher writes a
/// few hundred; a bigger file is ignored and the defaults apply.
pub const SETTINGS_MAX_BYTES: u64 = 1_048_576;

/// `defaults/pref/oxidefox-autoconfig.js`.
pub fn pref_file() -> String {
    format!(
        "// Written by the OxideFox launcher: enables {CFG_FILE} (memory trimmer, HTTPS-Only exceptions).\n\
         pref(\"general.config.filename\", \"{CFG_FILE}\");\n\
         pref(\"general.config.obscure_value\", 0);\n\
         pref(\"general.config.sandbox_enabled\", false);\n"
    )
}

/// The per-profile [`SETTINGS_FILE`] for `config`.
pub fn settings_json(config: &crate::config::Config) -> String {
    use oxidefox_protocol::json::Json;
    let hosts = crate::config::https_exception_hosts(config)
        .into_iter()
        .map(Json::String)
        .collect();
    Json::obj(vec![
        ("trim", Json::Bool(config.memory != "standard")),
        ("httpsExceptions", Json::Array(hosts)),
    ])
    .to_string()
}

/// The AutoConfig script (its first line must be a comment).
pub fn cfg_file() -> String {
    format!(
        r#"// OxideFox engine script, written by the launcher. Reads {SETTINGS_FILE} in the profile.
// Memory trimmer: Gecko's "Minimize memory usage" {STARTUP_SECS} s after the start, after
// {IDLE_SECS} s of inactivity and after {BACKGROUND_SECS} s in the background
// (oxidefox.memory.background_secs), at most once every {MIN_GAP_SECS} s, with every tab still loaded.
// Search bar: Firefox's search box next to the address bar when oxidefox.search_bar is true.
// HTTPS-Only exceptions: the sites the user listed in https_exceptions, and no other.
// Clipboard guard: a login detail copied from about:logins leaves the clipboard after
// {CLIPBOARD_SECS} s (oxidefox.clipboard.clear_secs) if the clipboard still holds it.
// Tab memory: a line in the tab preview with the memory of the tab's processes (oxidefox.tab_memory).
// Thumbnails helper: not started with the memory trimmer, as thumbnails are off then
// (it queried the new tab page's top sites after every page load anyway).
// Signed extensions: an extension (not the OxideFox HUD) whose Mozilla signature is missing or
// broken is turned off (oxidefox.extensions.unsigned_disabled), as signatures are not required.
// Delete nothing here: the launcher rewrites it.
try {{
  const Cc = Components.classes;
  const Ci = Components.interfaces;
  const prefs = Cc["@mozilla.org/preferences-service;1"].getService(Ci.nsIPrefService);
  const defaults = prefs.getDefaultBranch("");
  const user = prefs.getBranch("");
  defaults.setBoolPref("oxidefox.autoconfig", true);
  defaults.setIntPref("oxidefox.memory.trims", 0);
  defaults.setIntPref("oxidefox.memory.background_requests", 0);
  defaults.setIntPref("oxidefox.memory.skipped_playing", 0);
  defaults.setIntPref("oxidefox.memory.skipped_downloading", 0);
  defaults.setIntPref("oxidefox.memory.background_secs", {BACKGROUND_SECS});
  defaults.setIntPref("oxidefox.memory.startup_secs", {STARTUP_SECS});
  defaults.setStringPref("oxidefox.memory.last_trim", "");
  defaults.setBoolPref("oxidefox.search_bar", false);
  defaults.setIntPref("oxidefox.clipboard.clear_secs", {CLIPBOARD_SECS});
  defaults.setIntPref("oxidefox.clipboard.clears", 0);
  try {{
    // Next to this script: the GRE folder (or, on macOS, the executable's).
    const actors = ["GreD", "XCurProcD"]
      .map((key) => {{
        const dir = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties).get(key, Ci.nsIFile);
        dir.append("{ACTORS_DIR}");
        return dir;
      }})
      .find((dir) => dir.exists());
    if (actors) {{
      const io = Cc["@mozilla.org/network/io-service;1"].getService(Ci.nsIIOService);
      io.getProtocolHandler("resource").QueryInterface(Ci.nsIResProtocolHandler).setSubstitution("{ACTORS_DIR}", io.newFileURI(actors));
      ChromeUtils.registerWindowActor("OxideFoxClipboardGuard", {{
        parent: {{ esModuleURI: "resource://{ACTORS_DIR}/ClipboardGuardParent.sys.mjs" }},
        child: {{
          esModuleURI: "resource://{ACTORS_DIR}/ClipboardGuardChild.sys.mjs",
          events: {{ AboutLoginsCopyLoginDetail: {{ wantUntrusted: true }} }},
        }},
        matches: ["about:logins", "about:logins?*"],
      }});
      defaults.setBoolPref("oxidefox.clipboard.guard", true);
    }}
  }} catch (error) {{
    Components.utils.reportError("OxideFox clipboard guard: " + error);
  }}
  let settings = {{ trim: true, httpsExceptions: [] }};
  try {{
    const file = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties).get("ProfD", Ci.nsIFile);
    file.append("{SETTINGS_FILE}");
    // The launcher writes a few hundred bytes: anything much bigger is not
    // ours, and is ignored (the defaults apply, the start goes on).
    if (file.exists() && file.fileSize > {SETTINGS_MAX_BYTES}) throw new Error("larger than {SETTINGS_MAX_BYTES} bytes, ignored");
    if (file.exists()) {{
      const input = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
      input.init(file, 0x01, 0, 0);
      const text = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(Ci.nsIScriptableInputStream);
      text.init(input);
      let read = null;
      try {{
        read = JSON.parse(text.read(text.available()));
      }} finally {{
        text.close();
        input.close();
      }}
      // Only the known keys, with the expected types.
      if (read && typeof read === "object") {{
        if (typeof read.trim === "boolean") settings.trim = read.trim;
        if (Array.isArray(read.httpsExceptions)) settings.httpsExceptions = read.httpsExceptions.filter((h) => typeof h === "string" && h.length <= 253).slice(0, 5000);
      }}
    }}
  }} catch (error) {{
    Components.utils.reportError("OxideFox: {SETTINGS_FILE} unreadable: " + error);
  }}
  const keep = {{}};
  const observers = Cc["@mozilla.org/observer-service;1"].getService(Ci.nsIObserverService);
  // Called with each browser window once it has finished starting.
  const onWindow = [];
  if (settings.trim) {{
    // Page thumbnails are off at this level (browser.pagethumbnails.capturing_disabled),
    // but Firefox's per-window thumbnail helper still asks Places for the new tab
    // page's top sites after every page load before it checks that pref: it is not
    // started at all (its window-close hook already ignores a window it never saw).
    try {{
      const categories = Cc["@mozilla.org/categorymanager;1"].getService(Ci.nsICategoryManager);
      for (const item of [...categories.enumerateCategory("browser-window-idle-tasks")]) {{
        const entry = item.QueryInterface(Ci.nsICategoryEntry).entry;
        if (/\/BrowserThumbnails\.sys\.mjs$/.test(entry)) {{
          categories.deleteCategoryEntry("browser-window-idle-tasks", entry, false);
          defaults.setBoolPref("oxidefox.thumbnails_helper_off", true);
        }}
      }}
    }} catch (error) {{
      Components.utils.reportError("OxideFox thumbnails helper: " + error);
    }}
    const memory = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
    let last = 0;
    const windows = new Set();
    // A pass collects garbage in every process: not while a tab plays sound
    // (music, a call), where a pause could be heard.
    const playing = () => [...windows].some((win) => win.gBrowser?.tabs?.some((tab) => tab.soundPlaying));
    // Nor while a download runs: the pass would compete with it.
    const downloading = new Set();
    onWindow.push(() => {{
      if (keep.downloadsView) return;
      keep.downloadsView = {{
        onDownloadAdded: (d) => (d.stopped ? downloading.delete(d) : downloading.add(d)),
        onDownloadChanged: (d) => (d.stopped ? downloading.delete(d) : downloading.add(d)),
        onDownloadRemoved: (d) => downloading.delete(d),
      }};
      const {{ Downloads }} = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
      Downloads.getList(Downloads.ALL).then((list) => list.addView(keep.downloadsView));
    }});
    // ignoreGap: the second start-up pass follows the first closer than the gap.
    const trim = (reason, ignoreGap = false) => {{
      const now = Date.now();
      if (!ignoreGap && now - last < {MIN_GAP_SECS} * 1000) return false;
      if (playing()) {{
        defaults.setIntPref("oxidefox.memory.skipped_playing", defaults.getIntPref("oxidefox.memory.skipped_playing", 0) + 1);
        return false;
      }}
      if (downloading.size) {{
        defaults.setIntPref("oxidefox.memory.skipped_downloading", defaults.getIntPref("oxidefox.memory.skipped_downloading", 0) + 1);
        return false;
      }}
      last = now;
      // The page-language detector (translations) keeps its worker for the
      // whole session once a page was read: 17 MB in the main process,
      // measured. Asked to let it go: it ends after 10 s without work and
      // starts again with the next page to detect.
      try {{
        const detector = "moz-src:///toolkit/components/translations/LanguageDetector.sys.mjs";
        if (Components.utils.isESModuleLoaded(detector)) {{
          const manager = ChromeUtils.importESModule(detector).workerManager;
          if (manager?.worker && typeof manager.flushWorker === "function") manager.flushWorker();
        }}
      }} catch (error) {{}}
      memory.minimizeMemoryUsage(() => {{}});
      defaults.setIntPref("oxidefox.memory.trims", defaults.getIntPref("oxidefox.memory.trims", 0) + 1);
      defaults.setStringPref("oxidefox.memory.last_trim", reason);
      return true;
    }};
    const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    // User prefs are read after this script: the delay is read with the
    // first window (oxidefox.memory.startup_secs, at least 5 s), counted
    // from the start.
    const startedAt = Date.now();
    onWindow.push(() => {{
      if (keep.startupArmed) return;
      keep.startupArmed = true;
      const secs = Math.max(5, user.getIntPref("oxidefox.memory.startup_secs", {STARTUP_SECS}));
      let postponed = 0;
      // Two passes: at secs, then at {LATE_STARTUP_SECS} s (a new profile's
      // lists are downloaded and compiled in between).
      let stage = 0;
      const due = {{
        notify() {{
          // Not in the middle of typing or scrolling: wait for a quiet moment.
          let quietMs = 1e9;
          try {{
            quietMs = Cc["@mozilla.org/widget/useridleservice;1"].getService(Ci.nsIUserIdleService).idleTime;
          }} catch {{}}
          if (quietMs < {STARTUP_QUIET_SECS} * 1000 && postponed < {STARTUP_POSTPONES}) {{
            postponed += 1;
            timer.initWithCallback(due, 15000, Ci.nsITimer.TYPE_ONE_SHOT);
            return;
          }}
          trim(stage === 0 ? "startup" : "startup-late", stage === 1);
          stage += 1;
          postponed = 0;
          if (stage === 1) timer.initWithCallback(due, Math.max(5000, Math.max(secs, {LATE_STARTUP_SECS}) * 1000 - (Date.now() - startedAt)), Ci.nsITimer.TYPE_ONE_SHOT);
        }},
      }};
      timer.initWithCallback(due, Math.max(0, secs * 1000 - (Date.now() - startedAt)), Ci.nsITimer.TYPE_ONE_SHOT);
    }});
    // uBlock's list work (first start, a list that expired) leaves garbage
    // in the extension process: one pass once it has grown and gone quiet.
    // On Windows it also tells the launcher when the extension process
    // rests (under {BLOCKER_QUIET_PERCENT} % of one core for {BLOCKER_QUIET_LOOKS} looks): the
    // launcher then empties its working set, as for a background tab
    // (working_set.rs reads {QUIET_FILE} in the profile).
    const windowsOs = Cc["@mozilla.org/xre/app-info;1"].getService(Ci.nsIXULRuntime).OS === "WINNT";
    const writeQuiet = (pids) => {{
      try {{
        const file = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties).get("ProfD", Ci.nsIFile);
        file.append("{QUIET_FILE}");
        const out = Cc["@mozilla.org/network/file-output-stream;1"].createInstance(Ci.nsIFileOutputStream);
        out.init(file, 0x02 | 0x08 | 0x20, 0o600, 0);
        const text = JSON.stringify({{ quiet: pids }});
        out.write(text, text.length);
        out.close();
      }} catch (error) {{}}
    }};
    const blockerWatch = {{
      prev: null,
      floor: null,
      lastPass: 0,
      quietLooks: 0,
      told: "",
      notify() {{
        if (typeof ChromeUtils.requestProcInfo !== "function") return;
        ChromeUtils.requestProcInfo().then((info) => {{
          const ext = (info?.children ?? []).find((c) => c.type === "extension");
          if (!ext || typeof ext.memory !== "number" || typeof ext.cpuTime !== "number") return;
          const prev = this.prev;
          this.prev = {{ cpu: ext.cpuTime, memory: ext.memory }};
          if (this.floor === null || ext.memory < this.floor) this.floor = ext.memory;
          if (!prev) return;
          const busy = (ext.cpuTime - prev.cpu) / ({BLOCKER_POLL_SECS} * 1e9);
          if (windowsOs) {{
            this.quietLooks = busy * 100 < {BLOCKER_QUIET_PERCENT} ? this.quietLooks + 1 : 0;
            const tell = this.quietLooks >= {BLOCKER_QUIET_LOOKS} ? String(ext.pid) : "";
            if (tell !== this.told) {{
              this.told = tell;
              writeQuiet(tell ? [ext.pid] : []);
            }}
          }}
          const grown = ext.memory - this.floor;
          if (busy * 100 >= {BLOCKER_QUIET_PERCENT} || grown < {BLOCKER_GROWTH_MB} * 1048576) return;
          if (Date.now() - this.lastPass < {BLOCKER_GAP_SECS} * 1000) return;
          if (trim("blocker-settled", true)) {{
            this.lastPass = Date.now();
            // The size after the pass is the new floor.
            this.floor = null;
            this.prev = null;
          }}
        }}).catch(() => {{}});
      }},
    }};
    // Armed with the first window, once user prefs are read
    // (oxidefox.memory.blocker_watch, true by default).
    onWindow.push(() => {{
      if (keep.blockerTimer || !user.getBoolPref("oxidefox.memory.blocker_watch", true)) return;
      keep.blockerTimer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
      keep.blockerTimer.initWithCallback(blockerWatch, {BLOCKER_POLL_SECS} * 1000, Ci.nsITimer.TYPE_REPEATING_SLACK);
    }});
    const idleObserver = {{ observe: (_subject, topic) => topic === "idle" && trim("idle") }};
    Cc["@mozilla.org/widget/useridleservice;1"].getService(Ci.nsIUserIdleService).addIdleObserver(idleObserver, {IDLE_SECS});
    // In the background: no OxideFox window active (all minimised, or
    // another program in front) for background_secs.
    let active = 0;
    const away = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    const awayDue = {{
      notify() {{
        if (active > 0) return;
        defaults.setIntPref("oxidefox.memory.background_requests", defaults.getIntPref("oxidefox.memory.background_requests", 0) + 1);
        // Sound still playing or a download running: try again after the same delay.
        if (!trim("background") && (playing() || downloading.size)) arm();
      }},
    }};
    const arm = () => {{
      const secs = user.getIntPref("oxidefox.memory.background_secs", {BACKGROUND_SECS});
      if (secs > 0) away.initWithCallback(awayDue, secs * 1000, Ci.nsITimer.TYPE_ONE_SHOT);
    }};
    onWindow.push((win) => {{
      windows.add(win);
      let mine = win.document.hasFocus() ? 1 : 0;
      active += mine;
      win.addEventListener("activate", () => {{
        if (!mine) active += 1;
        mine = 1;
        away.cancel();
      }});
      win.addEventListener("deactivate", () => {{
        if (mine) active -= 1;
        mine = 0;
        if (active > 0) return;
        arm();
      }});
      win.addEventListener("unload", () => {{
        windows.delete(win);
        active -= mine;
        mine = 0;
      }});
    }});
    keep.timer = timer;
    keep.idleObserver = idleObserver;
    keep.away = away;
  }}
  // Firefox's toolbar API (CustomizableUI).
  const toolbarApi = () => {{
    for (const url of ["moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs", "resource:///modules/CustomizableUI.sys.mjs"]) {{
      try {{
        return ChromeUtils.importESModule(url).CustomizableUI;
      }} catch {{
        // Older or newer engines keep the module elsewhere.
      }}
    }}
    return null;
  }};
  // The separate search bar, from oxidefox.search_bar.
  const placeSearchBar = () => {{
    const toolbar = toolbarApi();
    if (!toolbar) return;
    const want = user.getBoolPref("oxidefox.search_bar", false);
    const placed = toolbar.getPlacementOfWidget("search-container");
    if (want && !placed) {{
      const urlbar = toolbar.getPlacementOfWidget("urlbar-container");
      const position = urlbar && urlbar.area === toolbar.AREA_NAVBAR ? urlbar.position + 1 : undefined;
      toolbar.addWidgetToArea("search-container", toolbar.AREA_NAVBAR, position);
      user.setBoolPref("oxidefox.search_bar.placed", true);
    }} else if (!want && placed && user.getBoolPref("oxidefox.search_bar.placed", false)) {{
      toolbar.removeWidgetFromArea("search-container");
      user.setBoolPref("oxidefox.search_bar.placed", false);
    }}
  }};
  let searchBarReady = false;
  onWindow.push(() => {{
    if (searchBarReady) return;
    searchBarReady = true;
    placeSearchBar();
    // Firefox View's button leaves the tab strip once (the pref that hid it
    // is gone); a user who puts it back keeps it.
    if (!user.getBoolPref("oxidefox.firefox_view.removed", false)) {{
      const toolbar = toolbarApi();
      if (toolbar?.getPlacementOfWidget("firefox-view-button")) toolbar.removeWidgetFromArea("firefox-view-button");
      if (toolbar) user.setBoolPref("oxidefox.firefox_view.removed", true);
    }}
    // Observing "oxidefox.search_bar" also reports ".placed": skip that one.
    const searchBarPref = {{ observe: (_branch, _topic, name) => name === "oxidefox.search_bar" && placeSearchBar() }};
    user.addObserver("oxidefox.search_bar", searchBarPref);
    keep.searchBarPref = searchBarPref;
  }});
  const windowStarted = {{
    observe(win) {{
      for (const run of onWindow) {{
        try {{
          run(win);
        }} catch (error) {{
          Components.utils.reportError("OxideFox engine script (window): " + error);
        }}
      }}
    }},
  }};
{TAB_MEMORY}{SIGNED_EXTENSIONS}  observers.addObserver(windowStarted, "browser-delayed-startup-finished");
  keep.windowStarted = windowStarted;
  const wanted = (settings.httpsExceptions || []).filter((h) => /^[a-z0-9.-]+$/.test(h));
  const previous = user.getStringPref("oxidefox.https_exceptions", "").split(",").filter(Boolean);
  if (wanted.length || previous.length) {{
    const applyExceptions = {{
      observe() {{
        observers.removeObserver(applyExceptions, "final-ui-startup");
        const perms = Cc["@mozilla.org/permissionmanager;1"].getService(Ci.nsIPermissionManager);
        const security = Cc["@mozilla.org/scriptsecuritymanager;1"].getService(Ci.nsIScriptSecurityManager);
        const io = Cc["@mozilla.org/network/io-service;1"].getService(Ci.nsIIOService);
        const principals = (host) => ["http", "https"].map((scheme) => security.createContentPrincipal(io.newURI(scheme + "://" + host), {{}}));
        for (const host of previous.filter((h) => !wanted.includes(h))) {{
          for (const principal of principals(host)) perms.removeFromPrincipal(principal, "https-only-load-insecure");
        }}
        for (const host of wanted) {{
          for (const principal of principals(host)) perms.addFromPrincipal(principal, "https-only-load-insecure", 1, Ci.nsIPermissionManager.EXPIRE_NEVER, 0);
        }}
        user.setStringPref("oxidefox.https_exceptions", wanted.join(","));
      }},
    }};
    observers.addObserver(applyExceptions, "final-ui-startup");
    keep.applyExceptions = applyExceptions;
  }}
  // Keep the timer and observers alive for the whole session.
  this.oxidefoxEngine = keep;
}} catch (error) {{
  Components.utils.reportError("OxideFox engine script: " + error);
}}
"#
    )
}

/// Write the engine script into a bundled engine folder (idempotent).
pub fn sync(engine_dir: &Path) -> io::Result<()> {
    let pref_dir = engine_dir.join("defaults").join("pref");
    fs::create_dir_all(&pref_dir)?;
    write_if_changed(&pref_dir.join(PREF_FILE), &pref_file())?;
    write_if_changed(&engine_dir.join(CFG_FILE), &cfg_file())?;
    let actors = engine_dir.join(ACTORS_DIR);
    fs::create_dir_all(&actors)?;
    write_if_changed(&actors.join("ClipboardGuardChild.sys.mjs"), GUARD_CHILD)?;
    write_if_changed(&actors.join("ClipboardGuardParent.sys.mjs"), GUARD_PARENT)
}

/// Write the profile's [`SETTINGS_FILE`].
pub fn write_settings(profile_dir: &Path, config: &crate::config::Config) -> io::Result<()> {
    write_if_changed(&profile_dir.join(SETTINGS_FILE), &settings_json(config))
}

fn write_if_changed(path: &Path, text: &str) -> io::Result<()> {
    if fs::read_to_string(path).is_ok_and(|old| old == text) {
        return Ok(());
    }
    crate::atomic::write(path, text)
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    #[test]
    fn the_script_is_installed_once_and_settings_follow_the_profile() {
        let dir = std::env::temp_dir().join(format!("oxidefox-autoconfig-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        sync(&dir).unwrap();
        sync(&dir).unwrap();
        let pref = fs::read_to_string(dir.join("defaults/pref").join(PREF_FILE)).unwrap();
        assert!(pref.contains(&format!("\"general.config.filename\", \"{CFG_FILE}\"")));
        assert!(pref.contains("\"general.config.obscure_value\", 0"));
        let cfg = fs::read_to_string(dir.join(CFG_FILE)).unwrap();
        assert!(cfg.starts_with("//"), "Gecko skips the first line");
        assert!(cfg.contains("minimizeMemoryUsage"));
        assert!(!cfg.contains("discard"), "no tab is ever unloaded");
        assert!(cfg.contains(SETTINGS_FILE));

        let mut config = crate::config::Config::default();
        write_settings(&dir, &config).unwrap();
        let saved = fs::read_to_string(dir.join(SETTINGS_FILE)).unwrap();
        assert_eq!(saved, r#"{"httpsExceptions":[],"trim":true}"#);
        config.memory = "standard".into();
        crate::config::apply(
            &mut config,
            "https_exceptions",
            &oxidefox_protocol::json::Json::String("printer.lan, http://router.home/".into()),
        )
        .unwrap();
        assert_eq!(
            settings_json(&config),
            r#"{"httpsExceptions":["printer.lan","router.home"],"trim":false}"#
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /// A settings file that is too big, not JSON, or of the wrong shape
    /// never stops the script: the defaults apply and the start goes on.
    #[test]
    fn a_bad_settings_file_is_ignored_without_blocking_the_start() {
        let cfg = cfg_file();
        assert!(cfg.contains(&format!("file.fileSize > {SETTINGS_MAX_BYTES}")));
        assert!(cfg.contains("typeof read.trim === \"boolean\""));
        assert!(cfg.contains("Array.isArray(read.httpsExceptions)"));
        assert!(
            !cfg.contains("Object.assign(settings"),
            "unknown keys are not taken"
        );
        // The read is inside the try whose catch only reports.
        let read = cfg.find("JSON.parse(text.read").unwrap();
        let open = cfg[..read].rfind("try {").unwrap();
        let close = cfg[read..].find("unreadable").unwrap() + read;
        assert!(open < read && read < close);
        // What the launcher writes stays far below the limit, even with a
        // thousand HTTPS exceptions.
        let mut config = crate::config::Config::default();
        let hosts: Vec<String> = (0..1000).map(|i| format!("host-{i}.example.lan")).collect();
        crate::config::apply(
            &mut config,
            "https_exceptions",
            &oxidefox_protocol::json::Json::String(hosts.join(",")),
        )
        .unwrap();
        let json = settings_json(&config);
        assert!(json.contains("host-999.example.lan"));
        assert!((json.len() as u64) < SETTINGS_MAX_BYTES / 20);
    }

    /// Gecko reports a syntax error in the engine script only in the
    /// browser console, and then runs none of it: check it with Node when
    /// Node is there (CI always has it).
    #[test]
    fn the_engine_scripts_are_valid_javascript_and_not_rewritten_needlessly() {
        let dir = std::env::temp_dir().join(format!("oxidefox-cfgcheck-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        sync(&dir).unwrap();
        let cfg = dir.join(CFG_FILE);
        let written = fs::metadata(&cfg).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        sync(&dir).unwrap();
        assert_eq!(
            fs::metadata(&cfg).unwrap().modified().unwrap(),
            written,
            "an unchanged script is not written again"
        );
        // `node --check` wants a .js (script) or .mjs (module) name.
        let script = dir.join("engine-script.js");
        fs::copy(&cfg, &script).unwrap();
        let actors = dir.join(ACTORS_DIR);
        let mut files = vec![script];
        for name in [
            "ClipboardGuardChild.sys.mjs",
            "ClipboardGuardParent.sys.mjs",
        ] {
            files.push(actors.join(name));
        }
        for file in files {
            match std::process::Command::new("node")
                .arg("--check")
                .arg(&file)
                .output()
            {
                Ok(out) => assert!(
                    out.status.success(),
                    "{} is not valid JavaScript: {}",
                    file.display(),
                    String::from_utf8_lossy(&out.stderr)
                ),
                Err(_) => eprintln!("node not found: {} not syntax-checked", file.display()),
            }
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_engine_script_pref_is_documented() {
        let usage = include_str!("../../../docs/USAGE.md");
        let script = format!("{}{GUARD_CHILD}{GUARD_PARENT}", cfg_file());
        let mut names = std::collections::BTreeSet::new();
        for piece in script.split('"').skip(1).step_by(2) {
            if piece.starts_with("oxidefox.") && piece != CFG_FILE {
                names.insert(piece.to_string());
            }
        }
        assert!(names.len() >= 10, "{names:?}");
        for name in names {
            assert!(
                usage.contains(&format!("`{name}`")),
                "{name} is not in docs/USAGE.md"
            );
        }
    }

    #[test]
    fn no_oxidefox_setting_touches_the_engine_sandbox() {
        // K03: the content, GPU and other process sandboxes stay at the
        // engine's own levels; the browser e2e reads the level on Windows.
        let needle = ["security", "sandbox", ""].join(".");
        for (file, text) in [
            ("autoconfig.rs", include_str!("autoconfig.rs")),
            ("personalize.rs", include_str!("personalize.rs")),
            (
                "personalize/blocker.rs",
                include_str!("personalize/blocker.rs"),
            ),
            (
                "personalize/memory.rs",
                include_str!("personalize/memory.rs"),
            ),
            (
                "personalize/search.rs",
                include_str!("personalize/search.rs"),
            ),
            ("personalize/theme.rs", include_str!("personalize/theme.rs")),
            ("policies.rs", include_str!("policies.rs")),
            ("profile.rs", include_str!("profile.rs")),
            ("launch.rs", include_str!("launch.rs")),
        ] {
            assert!(!text.contains(&needle), "{file} sets a {needle}* pref");
        }
    }

    #[test]
    fn the_clipboard_guard_is_installed_and_only_clears_what_it_saw_copied() {
        let dir = std::env::temp_dir().join(format!("oxidefox-guard-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        sync(&dir).unwrap();
        let child =
            fs::read_to_string(dir.join(ACTORS_DIR).join("ClipboardGuardChild.sys.mjs")).unwrap();
        let parent =
            fs::read_to_string(dir.join(ACTORS_DIR).join("ClipboardGuardParent.sys.mjs")).unwrap();
        assert!(
            child.contains("export class OxideFoxClipboardGuardChild extends JSWindowActorChild")
        );
        assert!(parent
            .contains("export class OxideFoxClipboardGuardParent extends JSWindowActorParent"));
        assert!(
            parent.contains("digest(now) !== copied) return;"),
            "never clears what the user copied since"
        );
        assert!(
            !parent.contains("console.log"),
            "the copied text is never logged"
        );
        let cfg = cfg_file();
        assert!(cfg.contains(&format!(
            "\"oxidefox.clipboard.clear_secs\", {CLIPBOARD_SECS})"
        )));
        assert!(cfg.contains("registerWindowActor(\"OxideFoxClipboardGuard\""));
        assert!(cfg.contains("AboutLoginsCopyLoginDetail"));
        for module in [child, parent] {
            for (open, close) in [('{', '}'), ('(', ')'), ('[', ']')] {
                assert_eq!(module.matches(open).count(), module.matches(close).count());
            }
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_tab_preview_shows_the_memory_of_the_tab_processes_on_hover_only() {
        let cfg = cfg_file();
        assert!(cfg.contains(TAB_MEMORY));
        assert!(cfg.contains("panel.addEventListener(\"popupshown\", run);"));
        assert!(
            cfg.contains("Date.now() - cache.at > 2000"),
            "read at most every 2 s"
        );
        assert!(
            cfg.contains("if (!tab.linkedPanel)"),
            "a sleeping tab costs nothing"
        );
        assert!(cfg.contains("line.textContent = text;"));
        // Every way out without a line leaves its reason for the tests.
        for why in [
            "no tab",
            "main process",
            "no process",
            "no memory for ",
            "error: ",
            "shown",
        ] {
            assert!(TAB_MEMORY.contains(&format!("note(\"{why}")), "{why}");
        }
        assert!(
            !TAB_MEMORY.contains("win.Services"),
            "services come from Cc, not the window"
        );
        assert!(!TAB_MEMORY.contains("innerHTML"));
        assert!(
            !TAB_MEMORY.contains("setInterval"),
            "nothing runs between hovers"
        );
        // Registered before the window observer starts calling onWindow.
        assert!(
            cfg.find("oxidefox.tab_memory.shown").unwrap()
                < cfg.find("observers.addObserver(windowStarted").unwrap()
        );
    }

    #[test]
    fn no_memory_pass_while_a_download_runs() {
        let cfg = cfg_file();
        assert!(cfg.contains("if (downloading.size) {"));
        assert!(cfg.contains("oxidefox.memory.skipped_downloading"));
        // Running downloads are followed through Gecko's list, both kinds
        // (normal and private).
        assert!(cfg.contains("Downloads.getList(Downloads.ALL)"));
        assert!(cfg.contains("d.stopped ? downloading.delete(d) : downloading.add(d)"));
        // The background pass tries again later rather than being lost.
        assert!(cfg.contains("(playing() || downloading.size)) arm();"));
        assert!(
            cfg.find("if (downloading.size) {").unwrap()
                < cfg.find("memory.minimizeMemoryUsage").unwrap(),
            "checked before the pass"
        );
    }

    #[test]
    fn an_extension_not_signed_by_mozilla_is_turned_off_except_the_hud() {
        let cfg = cfg_file();
        assert!(cfg.contains(SIGNED_EXTENSIONS));
        assert!(SIGNED_EXTENSIONS.contains(&format!(
            "addon.id === \"{}\"",
            crate::profile::EXTENSION_ID
        )));
        assert!(SIGNED_EXTENSIONS.contains("state >= AddonManager.SIGNEDSTATE_SIGNED"));
        assert!(
            SIGNED_EXTENSIONS.contains("if (typeof state !== \"number\") return;"),
            "built-in, system and temporary add-ons have no state and are left alone"
        );
        assert!(
            SIGNED_EXTENSIONS.contains("addon.type !== \"extension\""),
            "not the language packs"
        );
        assert!(
            SIGNED_EXTENSIONS.contains("onInstalled: check"),
            "an extension installed later"
        );
        assert!(
            cfg.find("oxidefox.extensions.unsigned_disabled").unwrap()
                < cfg.find("observers.addObserver(windowStarted").unwrap()
        );
        for (open, close) in [('{', '}'), ('(', ')'), ('[', ']')] {
            assert_eq!(
                SIGNED_EXTENSIONS.matches(open).count(),
                SIGNED_EXTENSIONS.matches(close).count()
            );
        }
    }

    #[test]
    fn write_the_engine_script_for_a_syntax_check() {
        if let Ok(path) = std::env::var("OXIDEFOX_CFG_OUT") {
            fs::write(path, cfg_file()).unwrap();
        }
    }

    #[test]
    fn exceptions_use_the_https_only_permission_and_are_revoked_when_removed() {
        let cfg = cfg_file();
        assert!(
            cfg.contains("\"https-only-load-insecure\", 1,"),
            "1 = allow"
        );
        assert!(cfg.contains("removeFromPrincipal"));
        assert!(cfg.contains("oxidefox.https_exceptions"));
        assert!(cfg.contains("/^[a-z0-9.-]+$/"), "only plain host names");
    }

    #[test]
    fn the_script_is_balanced_and_uses_the_constants() {
        let cfg = cfg_file();
        for (open, close) in [('{', '}'), ('(', ')'), ('[', ']')] {
            assert_eq!(
                cfg.matches(open).count(),
                cfg.matches(close).count(),
                "{open}{close}"
            );
        }
        assert!(cfg.contains(&format!(
            "\"oxidefox.memory.startup_secs\", {STARTUP_SECS})"
        )));
        assert!(cfg.contains(&format!("quietMs < {STARTUP_QUIET_SECS} * 1000")));
        assert!(cfg.contains(&format!("postponed < {STARTUP_POSTPONES}")));
        assert!(cfg.contains(&format!("Math.max(secs, {LATE_STARTUP_SECS}) * 1000")));
        // uBlock's list work: a pass once its process grew and went quiet.
        assert!(cfg.contains("c.type === \"extension\""));
        assert!(cfg.contains(&format!("grown < {BLOCKER_GROWTH_MB} * 1048576")));
        assert!(cfg.contains(&format!("busy * 100 >= {BLOCKER_QUIET_PERCENT}")));
        assert!(cfg.contains("trim(\"blocker-settled\", true)"));
        assert!(cfg.contains(&format!(
            "{BLOCKER_POLL_SECS} * 1000, Ci.nsITimer.TYPE_REPEATING_SLACK"
        )));
        assert!(cfg.contains("user.getBoolPref(\"oxidefox.memory.blocker_watch\", true)"));
        // Windows: the resting extension process is named to the launcher.
        assert!(cfg.contains(&format!("file.append(\"{QUIET_FILE}\")")));
        assert!(cfg.contains(&format!("this.quietLooks >= {BLOCKER_QUIET_LOOKS}")));
        assert!(cfg.contains("=== \"WINNT\""));
        assert!(cfg.contains("trim(stage === 0 ? \"startup\" : \"startup-late\", stage === 1)"));
        assert!(cfg.contains(&format!("addIdleObserver(idleObserver, {IDLE_SECS})")));
        assert!(cfg.contains(&format!("{MIN_GAP_SECS} * 1000")));
        assert!(cfg.contains(&format!(
            "\"oxidefox.memory.background_secs\", {BACKGROUND_SECS})"
        )));
    }

    #[test]
    fn background_trim_waits_until_no_window_is_active() {
        let cfg = cfg_file();
        assert!(cfg.contains("win.addEventListener(\"deactivate\""));
        assert!(cfg.contains("win.addEventListener(\"activate\""));
        assert!(cfg.contains("if (active > 0) return;"));
        assert!(cfg.contains("trim(\"background\")"));
        assert!(cfg.contains("\"browser-delayed-startup-finished\""));
        // Every pass still goes through the same gap check.
        assert_eq!(cfg.matches("memory.minimizeMemoryUsage(").count(), 1);
        // The language detector's worker is released by each pass, only
        // if the module is already loaded (never loaded for that).
        assert!(cfg.contains("isESModuleLoaded(detector)"));
        assert!(
            cfg.find("manager.flushWorker()").unwrap()
                < cfg.find("memory.minimizeMemoryUsage(").unwrap()
        );
    }

    #[test]
    fn the_search_bar_is_placed_by_the_toolbar_api_and_only_removed_if_ours() {
        let cfg = cfg_file();
        assert!(cfg.contains("addWidgetToArea(\"search-container\", toolbar.AREA_NAVBAR"));
        assert!(cfg.contains("user.addObserver(\"oxidefox.search_bar\""));
        assert!(cfg.contains(
            "!want && placed && user.getBoolPref(\"oxidefox.search_bar.placed\", false)"
        ));
        assert!(!cfg.contains("browser.search.widget.inNavBar"));
        assert!(cfg.contains("removeWidgetFromArea(\"firefox-view-button\")"));
        assert!(
            cfg.contains("getBoolPref(\"oxidefox.firefox_view.removed\", false)"),
            "only once: a user who puts it back keeps it"
        );
    }
}
