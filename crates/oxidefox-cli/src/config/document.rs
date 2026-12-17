//! Settings as a document: export to and import from a file, the keys that
//! stay on this machine.

#[allow(unused_imports)]
use super::*;

pub const MACHINE_KEYS: &[&str] = &["daemon_port", "rdp_port", "shortcuts", "backup_dir"];

/// Pretty-print a config as an editable `config.json`, with a help block.
pub fn to_document(config: &Config) -> String {
    document(config, false)
}

/// The settings to carry to another computer: [`to_document`] without the
/// [`MACHINE_KEYS`].
pub fn export_document(config: &Config) -> String {
    document(config, true)
}

/// Apply the settings of an exported (or hand-written) document on top of
/// `current`: keys the document does not mention, unknown keys and the
/// [`MACHINE_KEYS`] are left alone; bad values become warnings.
pub fn import_document(current: &Config, text: &str) -> Result<(Config, Vec<String>), String> {
    let text = text.trim_start_matches('\u{feff}').trim();
    let Ok(Json::Object(map)) = Json::parse(text) else {
        return Err("not a JSON object (expected an exported OxideFox settings file)".into());
    };
    let mut config = current.clone();
    let mut warnings = Vec::new();
    let mut applied = 0;
    for (key, value) in &map {
        if key.starts_with('_') || MACHINE_KEYS.contains(&key.as_str()) {
            continue;
        }
        if !KEYS.iter().any(|doc| doc.key == key) {
            warnings.push(format!("{key}: unknown key, skipped"));
            continue;
        }
        match apply(&mut config, key, value) {
            Ok(()) => applied += 1,
            Err(err) => warnings.push(format!("{key}: {err}")),
        }
    }
    if applied == 0 {
        return Err(if warnings.is_empty() {
            "no setting to import".into()
        } else {
            format!("no setting to import ({})", warnings.join("; "))
        });
    }
    Ok((config, warnings))
}

pub(crate) fn document(config: &Config, portable: bool) -> String {
    let mut out = String::from("{\n");
    out.push_str("  \"_help\": \"OxideFox settings. Edit, save, restart OxideFox. Reference: oxidefox config keys\",\n");
    let mut lines = Vec::new();
    for doc in KEYS
        .iter()
        .filter(|doc| !portable || !MACHINE_KEYS.contains(&doc.key))
    {
        if let Some(value) = get(config, doc.key) {
            lines.push(format!("  \"{}\": {}", doc.key, pretty(&value, 2)));
        }
    }
    out.push_str(&lines.join(",\n"));
    out.push_str("\n}\n");
    out
}
