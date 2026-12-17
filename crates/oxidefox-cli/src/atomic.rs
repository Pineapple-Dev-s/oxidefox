//! Writes that survive a power cut or a crash halfway through.
//!
//! [`write`] puts the new contents in a temporary file next to the target,
//! flushes it to the disk, then renames it over the target (on Windows,
//! `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING`). A reader, OxideFox's
//! next start included, sees either the old file or the new one, never a
//! truncated or empty one: what `user.js`, `config.json` and `policies.json`
//! need, since a broken one is a browser that starts without its settings.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// The temporary sibling of `path` (same folder, so the rename stays on one
/// volume): `.<name>.<pid>.tmp`.
fn temporary(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    path.with_file_name(format!(".{name}.{}.tmp", std::process::id()))
}

/// Replace `path` with `contents` atomically (see the module notes). The
/// temporary file is removed when anything fails.
pub fn write(path: &Path, contents: impl AsRef<[u8]>) -> io::Result<()> {
    let tmp = temporary(path);
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(contents.as_ref())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_the_file_and_leaves_no_temporary_behind() {
        let dir = std::env::temp_dir().join(format!("oxidefox-atomic-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("user.js");
        write(&target, "one").unwrap();
        write(&target, "two").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "two");
        let names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names.len(), 1, "{names:?}");
        // A failed write (the folder is gone) keeps nothing half-written.
        assert!(write(&dir.join("missing").join("x"), "y").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
