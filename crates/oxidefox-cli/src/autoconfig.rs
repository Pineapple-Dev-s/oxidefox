//! # Memory trimmer (Gecko AutoConfig)
//!
//! CI measured that, with every tab still loaded, Gecko's *Minimize memory
//! usage* (about:memory) gives back a lot once uBlock Origin has compiled its
//! lists: 20 mixed tabs went from 2,439 MB to 1,964 MB (Linux PSS). Nothing
//! is unloaded; garbage is collected and caches (decoded images, fonts…) are
//! dropped, then rebuilt when needed.
//!
//! An extension cannot ask for that, so the launcher of a bundled engine
//! writes a small AutoConfig script next to it: `defaults/pref/` points
//! Gecko at [`CFG_FILE`] in the engine folder, which runs once at start-up
//! with chrome privileges and only does this:
//!
//! - one pass [`STARTUP_SECS`] after the start (uBlock's lists are compiled
//!   by then),
//! - one pass each time the user has been idle for [`IDLE_SECS`],
//! - never two passes less than [`MIN_GAP_SECS`] apart.
//!
//! It counts its passes in the default-branch pref `oxidefox.memory.trims`
//! (never saved) and sets `oxidefox.autoconfig` so tests can see it ran.
//! With `memory: standard` the files are removed: Firefox's own behaviour.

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

/// `defaults/pref/oxidefox-autoconfig.js`.
pub fn pref_file() -> String {
    format!(
        "// Written by the OxideFox launcher: enables {CFG_FILE} (the memory trimmer).\n\
         pref(\"general.config.filename\", \"{CFG_FILE}\");\n\
         pref(\"general.config.obscure_value\", 0);\n\
         pref(\"general.config.sandbox_enabled\", false);\n"
    )
}

/// The AutoConfig script (its first line must be a comment).
pub fn cfg_file() -> String {
    format!(
        r#"// OxideFox memory trimmer, written by the launcher (memory: saver or extreme).
// Gives memory back with every tab still loaded: Gecko's "Minimize memory
// usage" {STARTUP_SECS} s after the start and after {IDLE_SECS} s of inactivity,
// at most once every {MIN_GAP_SECS} s. Delete nothing here: the launcher rewrites it.
try {{
  const Cc = Components.classes;
  const Ci = Components.interfaces;
  const defaults = Cc["@mozilla.org/preferences-service;1"].getService(Ci.nsIPrefService).getDefaultBranch("");
  defaults.setBoolPref("oxidefox.autoconfig", true);
  defaults.setIntPref("oxidefox.memory.trims", 0);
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
  // Keep both alive for the whole session.
  this.oxidefoxTrimmer = {{ timer, idleObserver }};
}} catch (error) {{
  Components.utils.reportError("OxideFox memory trimmer: " + error);
}}
"#
    )
}

/// Write (for `saver` and `extreme`) or remove (for `standard`) the trimmer
/// in a bundled engine folder. Returns whether it is installed.
pub fn sync(engine_dir: &Path, memory_level: &str) -> io::Result<bool> {
    let pref_dir = engine_dir.join("defaults").join("pref");
    let pref = pref_dir.join(PREF_FILE);
    let cfg = engine_dir.join(CFG_FILE);
    if memory_level == "standard" {
        for path in [&pref, &cfg] {
            match fs::remove_file(path) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
        return Ok(false);
    }
    fs::create_dir_all(&pref_dir)?;
    write_if_changed(&pref, &pref_file())?;
    write_if_changed(&cfg, &cfg_file())?;
    Ok(true)
}

fn write_if_changed(path: &Path, text: &str) -> io::Result<()> {
    if fs::read_to_string(path).map_or(false, |old| old == text) {
        return Ok(());
    }
    fs::write(path, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_trimmer_is_written_for_saver_and_removed_for_standard() {
        let dir = std::env::temp_dir().join(format!("oxidefox-autoconfig-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(sync(&dir, "saver").unwrap());
        let pref = fs::read_to_string(dir.join("defaults/pref").join(PREF_FILE)).unwrap();
        assert!(pref.contains(&format!("\"general.config.filename\", \"{CFG_FILE}\"")));
        assert!(pref.contains("\"general.config.obscure_value\", 0"));
        let cfg = fs::read_to_string(dir.join(CFG_FILE)).unwrap();
        assert!(cfg.starts_with("//"), "Gecko skips the first line");
        assert!(cfg.contains("minimizeMemoryUsage"));
        assert!(!cfg.contains("discard"), "no tab is ever unloaded");
        assert!(sync(&dir, "extreme").unwrap());
        assert!(!sync(&dir, "standard").unwrap());
        assert!(!dir.join(CFG_FILE).exists());
        assert!(!dir.join("defaults/pref").join(PREF_FILE).exists());
        assert!(!sync(&dir, "standard").unwrap(), "removing twice is fine");
        let _ = fs::remove_dir_all(&dir);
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
