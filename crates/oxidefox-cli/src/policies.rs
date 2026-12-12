//! Settings an administrator imposes: Group Policy on Windows (the
//! `OxideFox.admx` template writes `Software\Policies\OxideFox`, under
//! HKLM for the machine or HKCU for a user), `/etc/oxidefox/policies.json`
//! elsewhere. Each value overrides `config.json` and is locked: neither the
//! settings page nor an agent can change it.

use std::path::Path;

use oxidefox_protocol::Json;

use crate::config::{self, Config, KeyDoc, KEYS};

/// Registry key the policies live under (HKLM and HKCU).
pub const POLICY_KEY: &str = r"Software\Policies\OxideFox";

/// The JSON file read instead of the registry on Linux and macOS.
pub const POLICY_FILE: &str = "/etc/oxidefox/policies.json";

/// The `(name, value)` pairs of `reg query` output: `REG_SZ` text as is,
/// `REG_DWORD` as a decimal number. Other types are skipped.
pub fn parse_reg_query(text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        for kind in ["REG_SZ", "REG_EXPAND_SZ", "REG_DWORD"] {
            let marker = format!(" {kind} ");
            let found = line.find(&marker).or_else(|| {
                line.ends_with(&format!(" {kind}"))
                    .then(|| line.len() - kind.len() - 1)
            });
            let Some(at) = found else { continue };
            let name = line[..at].trim().to_string();
            let data = line[(at + marker.len()).min(line.len())..].trim();
            let value = if kind == "REG_DWORD" {
                match u32::from_str_radix(data.trim_start_matches("0x"), 16) {
                    Ok(n) => n.to_string(),
                    Err(_) => break,
                }
            } else {
                data.to_string()
            };
            if !name.is_empty() && !name.contains(char::is_whitespace) {
                out.push((name, value));
            }
            break;
        }
    }
    out
}

/// The policies of a `policies.json` document (an object of settings).
pub fn parse_policy_file(text: &str) -> Vec<(String, String)> {
    let Ok(Json::Object(map)) = Json::parse(text.trim_start_matches('\u{feff}').trim()) else {
        return Vec::new();
    };
    map.into_iter()
        .filter(|(k, _)| !k.starts_with('_'))
        .map(|(k, v)| {
            let text = match v {
                Json::String(s) => s,
                other => other.to_string(),
            };
            (k, text)
        })
        .collect()
}

/// The policies set on this computer (user ones first, machine ones
/// last so that they win).
pub fn read() -> Vec<(String, String)> {
    if cfg!(windows) {
        let mut out = Vec::new();
        for hive in ["HKCU", "HKLM"] {
            let output = crate::update::system_tool("reg")
                .args(["query", &format!(r"{hive}\{POLICY_KEY}")])
                .output();
            if let Some(output) = output.ok().filter(|o| o.status.success()) {
                out.extend(parse_reg_query(&String::from_utf8_lossy(&output.stdout)));
            }
        }
        out
    } else {
        std::fs::read_to_string(Path::new(POLICY_FILE))
            .map(|t| parse_policy_file(&t))
            .unwrap_or_default()
    }
}

/// Impose `policies` on `config`: each known key takes the value and joins
/// `locked`. Returns one warning per value that could not be applied.
pub fn impose(config: &mut Config, policies: &[(String, String)]) -> Vec<String> {
    let mut warnings = Vec::new();
    let mut locked = config::locked_keys(config);
    for (key, raw) in policies {
        if key == "locked" || !KEYS.iter().any(|d| d.key == key) {
            warnings.push(format!("policy {key}: not an OxideFox setting"));
            continue;
        }
        match config::apply(config, key, &config::value_from_cli(key, raw)) {
            Ok(()) => {
                if !locked.contains(key) {
                    locked.push(key.clone());
                }
            }
            Err(err) => warnings.push(format!("policy {key}: {err}")),
        }
    }
    config.locked = locked.join(", ");
    warnings
}

fn xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn is_switch(doc: &KeyDoc) -> bool {
    doc.values == "true | false"
}

/// The Group Policy template: `OxideFox.admx` and its English
/// `OxideFox.adml`, one policy per setting (on/off settings as a switch,
/// the others as a text box).
pub fn admx() -> (String, String) {
    let keys: Vec<&KeyDoc> = KEYS
        .iter()
        .filter(|d| !matches!(d.key, "locked" | "prefs" | "agent_permissions"))
        .collect();
    let mut policies = String::new();
    let mut strings = String::new();
    let mut presentations = String::new();
    for doc in &keys {
        let id = doc.key;
        let head = format!(
            "    <policy name=\"{id}\" class=\"Both\" displayName=\"$(string.{id})\" explainText=\"$(string.{id}_Explain)\" key=\"{POLICY_KEY}\""
        );
        let tail = "      <parentCategory ref=\"OxideFox\" />\n      <supportedOn ref=\"SUPPORTED_OxideFox\" />\n";
        if is_switch(doc) {
            policies.push_str(&format!(
                "{head} valueName=\"{id}\">\n{tail}      <enabledValue><decimal value=\"1\" /></enabledValue>\n      <disabledValue><decimal value=\"0\" /></disabledValue>\n    </policy>\n"
            ));
        } else {
            policies.push_str(&format!(
                "{head} presentation=\"$(presentation.{id})\">\n{tail}      <elements><text id=\"{id}\" valueName=\"{id}\" /></elements>\n    </policy>\n"
            ));
            presentations.push_str(&format!(
                "      <presentation id=\"{id}\"><textBox refId=\"{id}\"><label>{}</label></textBox></presentation>\n",
                xml(doc.values)
            ));
        }
        strings.push_str(&format!(
            "      <string id=\"{id}\">{id}</string>\n      <string id=\"{id}_Explain\">{} (values: {}). The value is locked: the settings page and agents cannot change it.</string>\n",
            xml(doc.help),
            xml(doc.values)
        ));
    }
    let admx = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!-- OxideFox Group Policy template, generated by `oxidefox policies admx`. -->\n<policyDefinitions xmlns:xsd=\"http://www.w3.org/2001/XMLSchema\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" revision=\"1.0\" schemaVersion=\"1.0\" xmlns=\"http://schemas.microsoft.com/GroupPolicy/2006/07/PolicyDefinitions\">\n  <policyNamespaces>\n    <target prefix=\"oxidefox\" namespace=\"OxideFox.Policies\" />\n  </policyNamespaces>\n  <resources minRequiredRevision=\"1.0\" />\n  <supportedOn>\n    <definitions>\n      <definition name=\"SUPPORTED_OxideFox\" displayName=\"$(string.SUPPORTED_OxideFox)\" />\n    </definitions>\n  </supportedOn>\n  <categories>\n    <category name=\"OxideFox\" displayName=\"$(string.OxideFox)\" />\n  </categories>\n  <policies>\n{policies}  </policies>\n</policyDefinitions>\n"
    );
    let adml = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<policyDefinitionResources xmlns:xsd=\"http://www.w3.org/2001/XMLSchema\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" revision=\"1.0\" schemaVersion=\"1.0\" xmlns=\"http://schemas.microsoft.com/GroupPolicy/2006/07/PolicyDefinitions\">\n  <displayName>OxideFox</displayName>\n  <description>Settings an administrator imposes on OxideFox.</description>\n  <resources>\n    <stringTable>\n      <string id=\"OxideFox\">OxideFox</string>\n      <string id=\"SUPPORTED_OxideFox\">OxideFox 0.9 or later</string>\n{strings}    </stringTable>\n    <presentationTable>\n{presentations}    </presentationTable>\n  </resources>\n</policyDefinitionResources>\n"
    );
    (admx, adml)
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    #[test]
    fn reg_query_output_becomes_settings() {
        let out = "\r\nHKEY_LOCAL_MACHINE\\Software\\Policies\\OxideFox\r\n    privacy    REG_SZ    paranoid\r\n    check_updates    REG_DWORD    0x0\r\n    download_dir    REG_SZ    D:\\My Downloads\r\n    history_days    REG_DWORD    0x1e\r\n    blob    REG_BINARY    00FF\r\n    homepage    REG_SZ\r\n";
        assert_eq!(
            parse_reg_query(out),
            vec![
                ("privacy".to_string(), "paranoid".to_string()),
                ("check_updates".into(), "0".into()),
                ("download_dir".into(), r"D:\My Downloads".into()),
                ("history_days".into(), "30".into()),
                ("homepage".into(), "".into()),
            ]
        );
    }

    #[test]
    fn policies_override_and_lock() {
        let mut c = Config::default();
        c.locked = "adblock".into();
        let policies = parse_policy_file(
            r#"{"_comment":"x","privacy":"paranoid","check_updates":false,"history_days":30,"nope":1,"memory":"turbo"}"#,
        );
        let warnings = impose(&mut c, &policies);
        assert_eq!(
            config::get(&c, "privacy"),
            Some(Json::String("paranoid".into()))
        );
        assert_eq!(config::get(&c, "check_updates"), Some(Json::Bool(false)));
        assert_eq!(c.history_days, 30);
        let locked = config::locked_keys(&c);
        for key in ["adblock", "privacy", "check_updates", "history_days"] {
            assert!(locked.iter().any(|k| k == key), "{key} locked: {locked:?}");
        }
        assert!(
            !locked.iter().any(|k| k == "memory"),
            "a refused value is not locked"
        );
        assert_eq!(warnings.len(), 2, "{warnings:?}");
    }

    #[test]
    fn the_template_covers_the_settings() {
        let (admx, adml) = admx();
        for text in [&admx, &adml] {
            assert_eq!(text.matches('<').count(), text.matches('>').count());
        }
        assert!(
            admx.contains("<policy name=\"privacy\"")
                && admx.contains("valueName=\"check_updates\">")
        );
        assert!(admx.contains("<text id=\"download_dir\" valueName=\"download_dir\" />"));
        assert!(adml.contains("<presentation id=\"download_dir\">"));
        assert!(!admx.contains("name=\"locked\""));
        let policies = admx.matches("<policy ").count();
        assert_eq!(policies, KEYS.len() - 3);
        assert_eq!(adml.matches("_Explain\">").count(), policies);
    }
}
