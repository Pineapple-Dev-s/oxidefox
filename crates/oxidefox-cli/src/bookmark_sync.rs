//! Bookmarks kept in step through a file the user chooses (`bookmarks_file`),
//! for instance in a OneDrive or Dropbox folder shared by several PCs.
//!
//! Gecko writes every bookmark to that HTML file when it closes
//! (`browser.bookmarks.autoExportHTML`). At the next launch, when the file
//! changed since this profile last closed (another PC wrote it), the
//! launcher asks Gecko to import it at startup
//! (`browser.places.importBookmarksHTML`), which replaces this profile's
//! bookmarks. The last PC to close wins; Gecko's daily bookmark backups
//! (Library > Import and Backup > Restore) keep the previous state.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// File, in the profile, that records the bookmarks file's modification
/// time as this profile last left it.
pub const MARKER: &str = "oxidefox-bookmarks-sync.txt";

/// The marker file of `profile`.
pub fn marker(profile: &Path) -> PathBuf {
    profile.join(MARKER)
}

/// Modification time of `file` in whole seconds, if it exists.
fn stamp(file: &Path) -> Option<u64> {
    let modified = fs::metadata(file).ok()?.modified().ok()?;
    Some(modified.duration_since(UNIX_EPOCH).ok()?.as_secs())
}

/// Whether Gecko should import `file` at this launch: it exists and changed
/// since `marker` was written (or was never seen by this profile).
pub fn needs_import(file: &Path, marker: &Path) -> bool {
    let Some(now) = stamp(file) else {
        return false;
    };
    let seen = fs::read_to_string(marker)
        .ok()
        .and_then(|t| t.trim().parse::<u64>().ok());
    seen != Some(now)
}

/// Record `file`'s modification time after the browser closed (and wrote
/// it), so this profile's own export does not trigger an import.
pub fn remember(file: &Path, marker: &Path) {
    if let Some(now) = stamp(file) {
        let _ = fs::write(marker, now.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_changed_elsewhere_is_imported_once() {
        let dir = std::env::temp_dir().join(format!("oxf-bsync-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("bookmarks.html");
        let mark = marker(&dir);
        assert!(
            !needs_import(&file, &mark),
            "no file yet: nothing to import"
        );
        fs::write(&file, "<!DOCTYPE NETSCAPE-Bookmark-file-1>").unwrap();
        assert!(needs_import(&file, &mark), "never seen: import");
        remember(&file, &mark);
        assert!(!needs_import(&file, &mark), "this profile wrote it last");
        fs::write(&mark, "1").unwrap();
        assert!(needs_import(&file, &mark), "another PC wrote it since");
        let _ = fs::remove_dir_all(&dir);
    }
}
