// OxideFox hardened Gecko preferences.
//
// Sectioned and documented: telemetry & studies, bloat & ads, rendering
// (120 Hz), WebGPU, DevTools, privacy, the UI shell, and the HUD extension.
//
// `oxidefox profile-build` copies this file verbatim into the generated
// profile's `user.js` (then appends a short, generated block with the ports
// chosen on the command line). Every pref below is a real Gecko pref; unknown
// prefs are silently ignored by Firefox, so keep this list honest.
//
// Targets Firefox 128 ESR and later. Prefs that only exist on newer releases
// (native vertical tabs: 136+) are harmless on older ones.

/* =============================================================================
 * 1. TELEMETRY & STUDIES — zero data leaves the machine
 * =========================================================================== */
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("datareporting.policy.firstRunURL", "");
user_pref("toolkit.telemetry.enabled", false);
user_pref("toolkit.telemetry.unified", false);
user_pref("toolkit.telemetry.archive.enabled", false);
user_pref("toolkit.telemetry.server", "data:,");
user_pref("toolkit.telemetry.newProfilePing.enabled", false);
user_pref("toolkit.telemetry.shutdownPingSender.enabled", false);
user_pref("toolkit.telemetry.updatePing.enabled", false);
user_pref("toolkit.telemetry.bhrPing.enabled", false);
user_pref("toolkit.telemetry.firstShutdownPing.enabled", false);
user_pref("toolkit.telemetry.coverage.opt-out", true);
user_pref("toolkit.coverage.opt-out", true);
user_pref("toolkit.coverage.endpoint.base", "");
user_pref("app.shield.optoutstudies.enabled", false);
user_pref("app.normandy.enabled", false);
user_pref("app.normandy.api_url", "");
user_pref("breakpad.reportURL", "");
user_pref("browser.tabs.crashReporting.sendReport", false);
user_pref("browser.crashReports.unsubmittedCheck.autoSubmit2", false);
user_pref("browser.newtabpage.activity-stream.feeds.telemetry", false);
user_pref("browser.newtabpage.activity-stream.telemetry", false);
// Safe Browsing is off in a bare hardened profile (developer use, no list
// downloads). The standalone browser turns the local lists back on through the
// `safe_browsing` setting (on by default), written after this file; the remote
// download lookup always stays off.
user_pref("browser.safebrowsing.malware.enabled", false);
user_pref("browser.safebrowsing.phishing.enabled", false);
user_pref("browser.safebrowsing.downloads.enabled", false);
user_pref("browser.safebrowsing.downloads.remote.enabled", false);

/* =============================================================================
 * 2. BLOAT, ADS, POCKET & STARTUP
 * =========================================================================== */
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.startup.page", 0);
user_pref("browser.startup.homepage", "about:blank");
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("trailhead.firstrun.didSeeAboutWelcome", true);
user_pref("browser.newtabpage.enabled", false);
user_pref("browser.newtabpage.activity-stream.showSponsored", false);
user_pref("browser.newtabpage.activity-stream.showSponsoredTopSites", false);
user_pref("browser.newtabpage.activity-stream.feeds.section.topstories", false);
user_pref("browser.newtabpage.activity-stream.feeds.topsites", false);
user_pref("extensions.pocket.enabled", false);
user_pref("browser.urlbar.suggest.quicksuggest.sponsored", false);
user_pref("browser.urlbar.suggest.quicksuggest.nonsponsored", false);
user_pref("browser.urlbar.trending.featureGate", false);
user_pref("browser.discovery.enabled", false);
user_pref("browser.uitour.enabled", false);
user_pref("extensions.getAddons.showPane", false);
user_pref("extensions.htmlaboutaddons.recommendations.enabled", false);
user_pref("browser.messaging-system.whatsNewPanel.enabled", false);
user_pref("browser.newtabpage.activity-stream.asrouter.userprefs.cfr.addons", false);
user_pref("browser.newtabpage.activity-stream.asrouter.userprefs.cfr.features", false);
user_pref("app.update.auto", false);
user_pref("browser.search.update", false);
user_pref("dom.push.enabled", false);

/* =============================================================================
 * 3. RENDERING — WebRender everywhere, refresh driver pinned to 120 Hz
 * =========================================================================== */
user_pref("gfx.webrender.all", true);
user_pref("gfx.webrender.compositor", true);
// -1 follows the display's vsync; 120 pins the refresh driver so the m07
// frame profiler and the m15 telemetry bar measure against a fixed budget.
// The `memory` setting (saver, extreme) writes -1 after this file: a
// software 120 Hz timer on a 60 Hz screen costs CPU and battery for nothing.
user_pref("layout.frame_rate", 120);
user_pref("gfx.canvas.accelerated", true);
user_pref("media.hardware-video-decoding.enabled", true);

/* =============================================================================
 * 4. WEBGPU & WEBGL — the m07 shader radar needs both
 * =========================================================================== */
user_pref("dom.webgpu.enabled", true);
user_pref("webgl.disabled", false);

/* =============================================================================
 * 5. DEVTOOLS — remote debugging on loopback only
 * =========================================================================== */
// The Remote Debugging Protocol server only listens when Firefox is started
// with `--start-debugger-server <port>`; the launchers pass 9478 to install
// the HUD as a temporary add-on, which is why the connection prompt is
// disabled. `force-local` keeps that server on 127.0.0.1 (the flag takes a
// port or a Unix socket path, not a host). 9477 belongs to the OxideFox daemon.
user_pref("devtools.debugger.remote-enabled", true);
user_pref("devtools.debugger.force-local", true);
user_pref("devtools.chrome.enabled", true);
user_pref("devtools.debugger.prompt-connection", false);
user_pref("devtools.debugger.remote-port", 9478);
user_pref("devtools.theme", "dark");
user_pref("devtools.toolbox.host", "bottom");
user_pref("devtools.toolbox.splitconsoleEnabled", true);
user_pref("devtools.cache.disabled", false);

/* =============================================================================
 * 6. PRIVACY, NETWORK & CACHE
 * =========================================================================== */
user_pref("privacy.trackingprotection.enabled", true);
user_pref("privacy.trackingprotection.socialtracking.enabled", true);
user_pref("browser.contentblocking.category", "strict");
user_pref("network.cookie.cookieBehavior", 5);
user_pref("privacy.userContext.enabled", true);
user_pref("privacy.userContext.ui.enabled", true);
user_pref("network.dns.echconfig.enabled", true);
user_pref("network.predictor.enabled", false);
user_pref("network.prefetch-next", false);
user_pref("network.dns.disablePrefetch", true);
user_pref("network.http.speculative-parallel-limit", 0);
user_pref("browser.urlbar.speculativeConnect.enabled", false);
user_pref("browser.send_pings", false);
// Strip known tracking parameters (fbclid, gclid, …) from visited links and
// offer "Copy Clean Link" in the context menu.
user_pref("privacy.query_stripping.enabled", true);
user_pref("privacy.query_stripping.enabled.pbmode", true);
user_pref("privacy.query_stripping.strip_on_share.enabled", true);
user_pref("media.peerconnection.ice.default_address_only", true);
user_pref("signon.rememberSignons", false);
// RAM-only cache: nothing is written to disk, the memory cache stays on.
user_pref("browser.cache.disk.enable", false);
user_pref("browser.cache.memory.enable", true);
user_pref("browser.sessionstore.resume_from_crash", false);

/* =============================================================================
 * 7. UI SHELL — userChrome.css, dark compact chrome, native vertical tabs
 * =========================================================================== */
// Required for chrome/userChrome.css and chrome/userContent.css (Firefox 69+).
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("extensions.activeThemeID", "firefox-compact-dark@mozilla.org");
user_pref("browser.theme.toolbar-theme", 0);
user_pref("browser.compactmode.show", true);
user_pref("browser.uidensity", 1);
user_pref("browser.toolbars.bookmarks.visibility", "never");
// m15: the collapsible vertical rail is Firefox's native vertical tab strip
// (136+), restyled by chrome/userChrome.css.
user_pref("sidebar.revamp", true);
user_pref("sidebar.verticalTabs", true);
user_pref("sidebar.visibility", "expand-on-hover");
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.tabs.closeWindowAfterLastTab", false);
user_pref("browser.tabs.insertAfterCurrent", true);
user_pref("ui.key.menuAccessKeyFocuses", false);
// Middle-click autoscroll on every system (Linux defaults to off).
user_pref("general.autoScroll", true);
// Native tab groups (named, coloured) and tab previews on hover.
user_pref("browser.tabs.groups.enabled", true);
user_pref("browser.tabs.groups.smart.enabled", false);
user_pref("browser.tabs.hoverPreview.enabled", true);
// Split view (two tabs side by side), where the engine has it.
user_pref("browser.tabs.splitView.enabled", true);
// Open tabs are suggested in the address bar ("%" searches only tabs).
user_pref("browser.urlbar.suggest.openpage", true);
// "Not secure" label on plain-HTTP pages.
user_pref("security.insecure_connection_text.enabled", true);
user_pref("security.insecure_connection_text.pbmode.enabled", true);
// No sounds when find-as-you-type fails.
user_pref("accessibility.typeaheadfind.enablesound", false);
// Per-site zoom is remembered; hardware media keys control playback.
user_pref("browser.zoom.siteSpecific", true);
user_pref("media.hardwaremediakeys.enabled", true);
// PDF viewer: highlight, draw, text, image and signature tools.
user_pref("pdfjs.enableHighlightEditor", true);
user_pref("pdfjs.enableSignatureEditor", true);
// Reader view with read-aloud (narration happens on the computer).
user_pref("reader.parse-on-load.enabled", true);
user_pref("narrate.enabled", true);
// Full-page screenshots (Ctrl+Shift+S).
user_pref("screenshots.browser.component.enabled", true);
// Windows antivirus scan of finished downloads; warn before quitting with
// downloads in progress.
user_pref("browser.download.manager.scanWhenDone", true);
user_pref("browser.download.warnOnQuit", true);
// Keep an HTML copy of the bookmarks (bookmarks.html in the profile) on exit:
// readable by any browser, and part of every profile backup.
user_pref("browser.bookmarks.autoExportHTML", true);
// Password generator on sign-up forms. (Passwords copied from about:logins
// leave the clipboard after 30 s: the launcher's engine script does that,
// oxidefox.clipboard.clear_secs; Firefox itself never clears them.)
user_pref("signon.generation.enabled", true);
user_pref("signon.firefoxRelay.feature", "disabled");
// Firefox Sync is not part of OxideFox (no Mozilla account): hide its entry
// points instead of offering a service the browser does not configure.
user_pref("identity.fxaccounts.enabled", false);
// Accent colour on the checkboxes, radios and ranges of web pages too.
user_pref("widget.non-native-theme.use-theme-accent", true);

/* =============================================================================
 * 8. HUD EXTENSION — oxidefox@oxidefox.dev
 * =========================================================================== */
// `profile-build --extension <dir>` writes an extension proxy file into the
// profile. Sideloaded add-ons must not be auto-disabled for that to work.
user_pref("extensions.autoDisableScopes", 0);
// …so only the profile (1) and the install folder (4) are scanned: an add-on
// another program drops into the user's or the system's extension folders
// is ignored instead of being enabled silently.
user_pref("extensions.enabledScopes", 5);
// Honoured by Firefox ESR, Developer Edition, Nightly and unbranded builds
// only; release Firefox gets the HUD as a temporary add-on via the launcher.
user_pref("xpinstall.signatures.required", false);
// The bundled language packs carry OxideFox's name instead of Firefox's
// (package-browser.py rewrites their brand strings), which removes Mozilla's
// signature from them; unbranded builds accept them with this pref.
user_pref("extensions.langpacks.signatures.required", false);
