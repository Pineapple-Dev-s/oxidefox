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
//! - one pass [`STARTUP_SECS`] after the start (uBlock's lists are compiled
//!   by then),
//! - one pass each time the user has been idle for [`IDLE_SECS`],
//! - never two passes less than [`MIN_GAP_SECS`] apart.
//!
//! It counts its passes in the default-branch pref `oxidefox.memory.trims`
//! (never saved) and sets `oxidefox.autoconfig` so tests can see it ran.
//!
//! **HTTPS-Only exceptions** (`https_exceptions`): the listed sites get
//! Gecko's "load insecurely" permission (the one the HTTPS-Only error page's
//! *Continue to HTTP Site* button grants); sites removed from the list lose
//! it. The list is remembered in `oxidefox.https_exceptions`.

use std::fs;
use std::io;
use std::path::Path;

/// The pref file that enables AutoConfig, in `<engine>/defaults/pref/`.
pub const PREF_FILE: &str = "oxidefox-autoconfig.js";
/// The AutoConfig script, in the engine folder.
pub const CFG_FILE: &str = "oxidefox.cfg";
/// First pass, seconds after the start.
pub const STARTUP_SECS: u32 = 120;
/// A pass after this many idle seconds.
pub const IDLE_SECS: u32 = 300;
/// Shortest interval between two passes.
pub const MIN_GAP_SECS: u32 = 600;

/// The per-profile settings file the script reads, in the profile folder.
pub const SETTINGS_FILE: &str = "oxidefox-autoconfig.json";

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
// Memory trimmer: Gecko's "Minimize memory usage" {STARTUP_SECS} s after the start and after
// {IDLE_SECS} s of inactivity, at most once every {MIN_GAP_SECS} s, with every tab still loaded.
// HTTPS-Only exceptions: the sites the user listed in https_exceptions, and no other.
// Delete nothing here: the launcher rewrites it.
try {{
  const Cc = Components.classes;
  const Ci = Components.interfaces;
  const prefs = Cc["@mozilla.org/preferences-service;1"].getService(Ci.nsIPrefService);
  const defaults = prefs.getDefaultBranch("");
  const user = prefs.getBranch("");
  defaults.setBoolPref("oxidefox.autoconfig", true);
  defaults.setIntPref("oxidefox.memory.trims", 0);
  let settings = {{ trim: true, httpsExceptions: [] }};
  try {{
    const file = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties).get("ProfD", Ci.nsIFile);
    file.append("{SETTINGS_FILE}");
    if (file.exists()) {{
      const input = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
      input.init(file, 0x01, 0, 0);
      const text = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(Ci.nsIScriptableInputStream);
      text.init(input);
      settings = Object.assign(settings, JSON.parse(text.read(text.available())));
      text.close();
      input.close();
    }}
  }} catch (error) {{
    Components.utils.reportError("OxideFox: {SETTINGS_FILE} unreadable: " + error);
  }}
  const keep = {{}};
  if (settings.trim) {{
    const memory = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
    let last = 0;
    const trim = () => {{
      const now = Date.now();
      if (now - last < {MIN_GAP_SECS} * 1000) return;
      last = now;
      memory.minimizeMemoryUsage(() => {{}});
      defaults.setIntPref("oxidefox.memory.trims", defaults.getIntPref("oxidefox.memory.trims", 0) + 1);
    }};
    const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    timer.initWithCallback({{ notify: trim }}, {STARTUP_SECS} * 1000, Ci.nsITimer.TYPE_ONE_SHOT);
    const idleObserver = {{ observe: (_subject, topic) => topic === "idle" && trim() }};
    Cc["@mozilla.org/widget/useridleservice;1"].getService(Ci.nsIUserIdleService).addIdleObserver(idleObserver, {IDLE_SECS});
    keep.timer = timer;
    keep.idleObserver = idleObserver;
  }}
  const wanted = (settings.httpsExceptions || []).filter((h) => /^[a-z0-9.-]+$/.test(h));
  const previous = user.getStringPref("oxidefox.https_exceptions", "").split(",").filter(Boolean);
  if (wanted.length || previous.length) {{
    const applyExceptions = {{
      observe() {{
        Cc["@mozilla.org/observer-service;1"].getService(Ci.nsIObserverService).removeObserver(applyExceptions, "final-ui-startup");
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
    Cc["@mozilla.org/observer-service;1"].getService(Ci.nsIObserverService).addObserver(applyExceptions, "final-ui-startup");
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
    write_if_changed(&engine_dir.join(CFG_FILE), &cfg_file())
}

/// Write the profile's [`SETTINGS_FILE`].
pub fn write_settings(profile_dir: &Path, config: &crate::config::Config) -> io::Result<()> {
    write_if_changed(&profile_dir.join(SETTINGS_FILE), &settings_json(config))
}

fn write_if_changed(path: &Path, text: &str) -> io::Result<()> {
    if fs::read_to_string(path).is_ok_and(|old| old == text) {
        return Ok(());
    }
    fs::write(path, text)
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
        assert!(cfg.contains(&format!("{STARTUP_SECS} * 1000")));
        assert!(cfg.contains(&format!("addIdleObserver(idleObserver, {IDLE_SECS})")));
        assert!(cfg.contains(&format!("{MIN_GAP_SECS} * 1000")));
    }
}
