//! Default-browser integration.
//!
//! OxideFox is a portable folder, so it registers itself per user, without
//! administrator rights:
//!
//! - **Windows**: the registry entries a browser needs to appear in
//!   *Settings › Apps › Default apps* (`StartMenuInternet`, a `ProgID` for
//!   web pages and links, `RegisteredApplications`), all under `HKCU`.
//!   Windows 10/11 let only the user pick the default, so OxideFox opens that
//!   settings page on its own entry afterwards.
//! - **Linux**: the `.desktop` entry (see [`crate::shortcuts`]) and
//!   `xdg-settings set default-web-browser`.
//!
//! The registry layout is a pure function ([`windows_registry_entries`]) so
//! it is unit-tested on every platform.

use std::io;
use std::path::Path;
use std::process::{Command, Stdio};

use crate::shortcuts::{self, Place};

/// Registered application name (also the `StartMenuInternet` key).
pub const APP_NAME: &str = "OxideFox";
/// Windows ProgID for web pages and `http(s)` links.
pub const PROG_ID: &str = "OxideFoxHTML";
/// File types offered to Windows.
pub const FILE_TYPES: [&str; 6] = [".htm", ".html", ".shtml", ".xht", ".xhtml", ".svg"];
/// Windows ProgID for PDF documents (opened in the built-in PDF viewer).
pub const PDF_PROG_ID: &str = "OxideFoxPDF";
/// Document types offered to Windows with their own ProgID.
pub const DOCUMENT_TYPES: [&str; 1] = [".pdf"];
/// URL schemes offered to Windows.
pub const URL_SCHEMES: [&str; 2] = ["http", "https"];
/// The Windows settings page, scrolled to OxideFox's entry.
pub const WINDOWS_SETTINGS_URI: &str = "ms-settings:defaultapps?registeredAppUser=OxideFox";

const START_MENU_KEY: &str = r"HKCU\Software\Clients\StartMenuInternet\OxideFox";
const CLASS_KEY: &str = r"HKCU\Software\Classes\OxideFoxHTML";
const PDF_CLASS_KEY: &str = r"HKCU\Software\Classes\OxideFoxPDF";
const REGISTERED_APPS: &str = r"HKCU\Software\RegisteredApplications";

/// One registry value: key, value name (`None` = the default value), data.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegValue {
    /// Full key path, starting with `HKCU\`.
    pub key: String,
    /// Value name; `None` for the key's default value.
    pub name: Option<String>,
    /// String data (`REG_SZ`).
    pub data: String,
}

fn value(key: &str, name: Option<&str>, data: impl Into<String>) -> RegValue {
    RegValue {
        key: key.to_string(),
        name: name.map(str::to_string),
        data: data.into(),
    }
}

/// Every registry value that makes `exe` a per-user browser on Windows.
pub fn windows_registry_entries(exe: &Path) -> Vec<RegValue> {
    let exe = exe.display().to_string();
    let icon = format!("{exe},0");
    let open_url = format!("\"{exe}\" \"%1\"");
    let description = "The hardened, AI-native browser";
    let caps = format!(r"{START_MENU_KEY}\Capabilities");
    let mut out = vec![
        value(CLASS_KEY, None, "OxideFox HTML Document"),
        value(
            CLASS_KEY,
            Some("FriendlyTypeName"),
            "OxideFox HTML Document",
        ),
        value(CLASS_KEY, Some("URL Protocol"), ""),
        value(
            &format!(r"{CLASS_KEY}\Application"),
            Some("ApplicationName"),
            APP_NAME,
        ),
        value(
            &format!(r"{CLASS_KEY}\Application"),
            Some("ApplicationIcon"),
            &icon,
        ),
        value(
            &format!(r"{CLASS_KEY}\Application"),
            Some("ApplicationDescription"),
            description,
        ),
        value(&format!(r"{CLASS_KEY}\DefaultIcon"), None, &icon),
        value(&format!(r"{CLASS_KEY}\shell\open\command"), None, &open_url),
        value(START_MENU_KEY, None, APP_NAME),
        value(&format!(r"{START_MENU_KEY}\DefaultIcon"), None, &icon),
        value(
            &format!(r"{START_MENU_KEY}\shell\open\command"),
            None,
            format!("\"{exe}\""),
        ),
        value(&caps, Some("ApplicationName"), APP_NAME),
        value(&caps, Some("ApplicationIcon"), &icon),
        value(&caps, Some("ApplicationDescription"), description),
        value(
            &format!(r"{caps}\StartMenu"),
            Some("StartMenuInternet"),
            APP_NAME,
        ),
    ];
    for ext in FILE_TYPES {
        out.push(value(
            &format!(r"{caps}\FileAssociations"),
            Some(ext),
            PROG_ID,
        ));
    }
    // PDF documents: their own ProgID, so Explorer shows "OxideFox PDF
    // Document" with OxideFox's icon, and opening one uses pdf.js.
    out.extend([
        value(PDF_CLASS_KEY, None, "OxideFox PDF Document"),
        value(
            PDF_CLASS_KEY,
            Some("FriendlyTypeName"),
            "OxideFox PDF Document",
        ),
        value(&format!(r"{PDF_CLASS_KEY}\DefaultIcon"), None, &icon),
        value(
            &format!(r"{PDF_CLASS_KEY}\shell\open\command"),
            None,
            &open_url,
        ),
    ]);
    for ext in DOCUMENT_TYPES {
        out.push(value(
            &format!(r"{caps}\FileAssociations"),
            Some(ext),
            PDF_PROG_ID,
        ));
    }
    for scheme in URL_SCHEMES {
        out.push(value(
            &format!(r"{caps}\URLAssociations"),
            Some(scheme),
            PROG_ID,
        ));
    }
    out.push(value(
        REGISTERED_APPS,
        Some(APP_NAME),
        r"Software\Clients\StartMenuInternet\OxideFox\Capabilities",
    ));
    out
}

/// The `reg.exe` arguments that write `entry`.
pub fn reg_add_args(entry: &RegValue) -> Vec<String> {
    let mut args = vec!["add".to_string(), entry.key.clone()];
    match &entry.name {
        Some(name) => {
            args.push("/v".into());
            args.push(name.clone());
        }
        None => args.push("/ve".into()),
    }
    args.extend([
        "/t".into(),
        "REG_SZ".into(),
        "/d".into(),
        entry.data.clone(),
        "/f".into(),
    ]);
    args
}

fn run_quietly(program: &str, args: &[String]) -> io::Result<std::process::Output> {
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.output()
}

fn checked(program: &str, args: &[String]) -> io::Result<String> {
    let output = run_quietly(program, args)?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(io::Error::new(
            io::ErrorKind::Other,
            format!(
                "{program} {}: {}",
                args.first().map(String::as_str).unwrap_or(""),
                String::from_utf8_lossy(&output.stderr).trim()
            ),
        ))
    }
}

/// What [`register`] did, for the user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Registered {
    /// OxideFox is now the default browser.
    Default,
    /// OxideFox is registered; the user confirms the choice in the system
    /// settings page that was just opened.
    ConfirmInSettings,
}

/// Register `exe` as a browser for the current user and make it (or let the
/// user make it) the default. `icon` is used for the Linux `.desktop` entry.
pub fn register(exe: &Path, icon: Option<&Path>) -> io::Result<Registered> {
    if cfg!(windows) {
        for entry in windows_registry_entries(exe) {
            checked("reg", &reg_add_args(&entry))?;
        }
        // Explorer returns 1 even when it opened the page.
        let _ = run_quietly("explorer.exe", &[WINDOWS_SETTINGS_URI.to_string()]);
        Ok(Registered::ConfirmInSettings)
    } else if cfg!(target_os = "macos") {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "on macOS, choose the default browser in System Settings › Desktop & Dock",
        ))
    } else {
        shortcuts::create(Place::Menu, exe, icon)?;
        checked(
            "xdg-settings",
            &[
                "set".into(),
                "default-web-browser".into(),
                "oxidefox.desktop".into(),
            ],
        )?;
        Ok(Registered::Default)
    }
}

/// Undo [`register`] (Windows: delete the registry entries; Linux: nothing to
/// undo beyond choosing another browser).
pub fn unregister() -> io::Result<()> {
    if cfg!(windows) {
        for key in [CLASS_KEY, PDF_CLASS_KEY, START_MENU_KEY] {
            let _ = checked("reg", &["delete".into(), key.into(), "/f".into()]);
        }
        let _ = checked(
            "reg",
            &[
                "delete".into(),
                REGISTERED_APPS.into(),
                "/v".into(),
                APP_NAME.into(),
                "/f".into(),
            ],
        );
    }
    Ok(())
}

/// Whether OxideFox currently handles `https` links (`None` when unknown).
pub fn is_default() -> Option<bool> {
    if cfg!(windows) {
        let out = checked(
            "reg",
            &[
                "query".into(),
                r"HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice"
                    .into(),
                "/v".into(),
                "ProgId".into(),
            ],
        )
        .ok()?;
        Some(out.contains(PROG_ID))
    } else if cfg!(target_os = "macos") {
        None
    } else {
        let out = checked(
            "xdg-settings",
            &["get".into(), "default-web-browser".into()],
        )
        .ok()?;
        Some(out.trim() == "oxidefox.desktop")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_layout_makes_a_complete_per_user_browser() {
        let entries = windows_registry_entries(Path::new(r"C:\Apps\OxideFox\OxideFox.exe"));
        assert!(
            entries.iter().all(|e| e.key.starts_with(r"HKCU\")),
            "no admin rights needed"
        );
        let find = |key_suffix: &str, name: Option<&str>| {
            entries
                .iter()
                .find(|e| e.key.ends_with(key_suffix) && e.name.as_deref() == name)
                .map(|e| e.data.clone())
        };
        assert_eq!(
            find(r"OxideFoxHTML\shell\open\command", None).unwrap(),
            r#""C:\Apps\OxideFox\OxideFox.exe" "%1""#
        );
        assert_eq!(
            find(r"Capabilities\URLAssociations", Some("https")).unwrap(),
            PROG_ID
        );
        assert_eq!(
            find(r"Capabilities\FileAssociations", Some(".html")).unwrap(),
            PROG_ID
        );
        assert_eq!(
            find("RegisteredApplications", Some("OxideFox")).unwrap(),
            r"Software\Clients\StartMenuInternet\OxideFox\Capabilities"
        );
        assert_eq!(
            find(r"StartMenuInternet\OxideFox\DefaultIcon", None).unwrap(),
            r"C:\Apps\OxideFox\OxideFox.exe,0"
        );
        assert_eq!(
            find(r"Capabilities\FileAssociations", Some(".pdf")).unwrap(),
            PDF_PROG_ID
        );
        assert_eq!(
            find(r"OxideFoxPDF\DefaultIcon", None).unwrap(),
            r"C:\Apps\OxideFox\OxideFox.exe,0"
        );
    }

    #[test]
    fn reg_arguments_distinguish_default_and_named_values() {
        let named = value(r"HKCU\A", Some("B"), "c d");
        assert_eq!(
            reg_add_args(&named),
            ["add", r"HKCU\A", "/v", "B", "/t", "REG_SZ", "/d", "c d", "/f"]
        );
        let default = value(r"HKCU\A", None, "x");
        assert_eq!(reg_add_args(&default)[2], "/ve");
    }
}
