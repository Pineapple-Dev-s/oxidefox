// OxideFox hardened Gecko preferences.
// Sectioned, documented, and split into: telemetry & studies, bloat & ads,
// GPU / WebRender, WebGPU, DevTools, privacy, and the UI shell.
//
// This file is applied to the generated profile by `oxidefox profile-build`
// and by `scripts/launch-gecko.sh`. Every pref is intentional.

/* =============================================================================
 * 1. TELEMETRY & STUDIES — zero data leaves the machine
 * =========================================================================== */
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("datareporting.healthreport.documentsToReport", 0);
user_pref("datareporting.healthreport.reportInterval", 0);
user_pref("toolkit.telemetry.enabled", false);
user_pref("toolkit.telemetry.unlimited", false);
user_pref("toolkit.telemetry.serverURL", "https://telemetry.invalid.oxidefox");
user_pref("toolkit.telemetry.firstRunHint", false);
user_pref("toolkit.telemetry.startupCleanup", true);
user_pref("toolkit.studies.enabled", false);
user_pref("toolkit.studies.autoSetup", false);
user_pref("app.shield.crashreporter.enabled", false);
user_pref("app.shield.crashreporter.submitDumps", false);
user_pref("browser.safebrowsing.malware.enabled", false);
user_pref("browser.safebrowsing.phishing.enabled", false);
user_pref("browser.safebrowsing.downloads.enabled", false);
user_pref("services.sync.prefs.sync.default", false);

/* =============================================================================
 * 2. BLOAT, ADS, POCKET & STARTUP
 * =========================================================================== */
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.shell.integration.pocket.enabled", false);
user_pref("browser.newtabpage.enabled", false);
user_pref("browser.newtabpage.activity-stream.enabled", false);
user_pref("browser.newtabpage.activity-stream.feeds.section.topsites", false);
user_pref("browser.newtabpage.activity-stream.feeds.snippets", false);
user_pref("browser.newtabpage.activity-stream.feeds.section.time", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("browser.startup.page", 0);
user_pref("browser.startup.homepage", "about:blank");
user_pref("browser.startup.homepage_override.enabled", false);
user_pref("browser.shell.integration.search.enabled", false);
user_pref("browser.search.update.enabled", false);
user_pref("browser.search.manage.engines", false);
user_pref("app.update.enabled", false);
user_pref("app.update.auto", false);
user_pref("app.update.interval", 86400);
user_pref("app.update.staging.enabled", false);
user_pref("app.update.serveur", "https://update.invalid.oxidefox");
user_pref("browser.shell.integration.defaultBrowserAgent.enabled", false);
user_pref("browser.defaultBrowserAgent.enabled", false);
user_pref("browser.shell.integration.feeds.enabled", false);
user_pref("browser.contentnotifications.enabled", false);
user_pref("browser.contentnotifications.backgroundAPI.enabled", false);
user_pref("dom.push.enabled", false);
user_pref("dom.push.registrationsToKeep", 0);

/* =============================================================================
 * 3. GPU & WEBRENDER — pinned to 120 Hz
 * =========================================================================== */
user_pref("gecko.webrender.all_compositor_stages_visible", true);
user_pref("gecko.webrender.force_120hz", true);
user_pref("gecko.webrender.target_framerate", 120);
user_pref("gecko.webrender.disable_tau_compositor", false);
user_pref("gecko.webrender.use_angle", true);
user_pref("gecko.webrender.angle_backend", "gl");
user_pref("gecko.webrender.use_gl", false);
user_pref("gecko.webrender.gpu_process", true);
user_pref("gecko.webrender.gpu_process_share", true);
user_pref("gecko.webrender.webgpu.enabled", true);
user_pref("gecko.webrender.webgpu.powerPreference", "high-performance");
user_pref("gecko.webrender.frame_rate_cap", 0);
user_pref("gecko.webrender.vsync_override", 120);
user_pref("gecko.webrender.compositor_enabled", true);
user_pref("gecko.webrender.frame_budget", 16);

/* =============================================================================
 * 4. WEBGPU & EXPERIMENTAL
 * =========================================================================== */
user_pref("gecko.webgpu.enabled", true);
user_pref("gecko.webgpu.force_enabled", true);
user_pref("dom.webgpu.enabled", true);
user_pref("gecko.media.webrtc.enabled", true);
user_pref("gear.webrtc.enabled", true);

/* =============================================================================
 * 5. DEV TOOLS — remote only on loopback
 * =========================================================================== */
user_pref("devtools.debugger.remote-enabled", true);
user_pref("devtools.debugger.remote-host", "127.0.0.1");
user_pref("devtools.debugger.remote-port", 9477);
user_pref("devtools.toolbox.host", "bottom");
user_pref("devtools.toolbox.splitconsoleEnabled", true);
user_pref("devtools.toolbox.splitconsole.orientation", "vertical");
user_pref("devtools.toolbox.sidebar.width", 320);
user_pref("devtools.toolbox.sidebar.hide", false);
user_pref("devtools.toolbox.toolbuttons.hidden", false);
user_pref("devtools.toolbox.buttons.hidden", "");
user_pref("devtools.toolbox.splitconsole.height", 220);

/* =============================================================================
 * 6. PRIVACY & CACHE
 * =========================================================================== */
user_pref("privacy.history.customCookiesOnly", true);
user_pref("privacy.userContext.enabled", true);
user_pref("privacy.userContext.ui.enabled", true);
user_pref("privacy.userContext.ui.button.image", "chrome://usercontext/content/icon.svg");
user_pref("privacy.userContext.ui.label", "OxideFox Profile");
user_pref("browser.cache.disk.smart_size.enabled", false);
user_pref("browser.cache.memory.capacity", 0);
user_pref("browser.cache.disk.capacity", 0);
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.sessionstore.resume_from_crash.timeout", 0);
user_pref("browser.sessionstore.max_resumed_crashes", 0);
user_pref("signon.remember.sites", 0);

/* =============================================================================
 * 7. UI SHELL — chrome CSS enabled, zen chrome ready
 * =========================================================================== */
user_pref("toolkit.theme.selected", "oxidefox");
user_pref("ui.useGtkTheme", "oxidefox");
user_pref("ui.useGtkCSD", false);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.tabs.insertRelated", false);
user_pref("browser.tabs.closeButtonsPolicy", 0);
user_pref("browser.tabs.stripe.enabled", false);
user_pref("browser.tabs.tabsInNewWindow", false);
user_pref("browser.tabs.closeWindowAfterLastTab", false);
user_pref("browser.tabs.warning.onClose", false);
user_pref("browser.tabs.containers.enabled", false);
user_pref("browser.tabs.vertical.enabled", true);
user_pref("browser.tabs.vertical.width", 40);
user_pref("browser.tabs.vertical.collapseOnHover", true);
user_pref("browser.zen.enabled", true);
user_pref("browser.zen.borderless", true);
user_pref("browser.zen.autoActivate", false);
user_pref("browser.statusbar.enabled", true);
user_pref("browser.statusbar.monospace", true);
user_pref("browser.compact.force", true);
