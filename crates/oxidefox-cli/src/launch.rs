//! `oxidefox launch` — run the whole browser from one process.
//!
//! 1. Find the Gecko engine: the one bundled next to the executable
//!    (`gecko/`, shipped by the release packager), else an installed Firefox
//!    (Developer Edition, Nightly, ESR, release).
//! 2. Write the hardened profile ([`crate::profile::build`]) into the user's
//!    data directory and, for a bundled engine, the enterprise policies into
//!    `gecko/distribution/` — the only place Firefox reads them from.
//! 3. Serve the daemon on `127.0.0.1:<daemon-port>` from a thread of this
//!    process (or reuse a daemon that already answers there), so it lives
//!    exactly as long as the browser.
//! 4. Start Gecko on the profile. A bundled engine is a Mozilla *unbranded*
//!    build that honours `xpinstall.signatures.required = false`, so it loads
//!    the HUD from the profile directly. A branded Firefox refuses unsigned
//!    add-ons, so the HUD is installed as a temporary add-on over the Remote
//!    Debugging Protocol ([`crate::rdp`]) on a loopback-only port.
//! 5. Wait for the browser to exit.
//!
//! When the profile is already running, Gecko hands the launch to the running
//! instance (a new window) and this process exits.

use std::env;
use std::fs;
use std::io;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use oxidefox_daemon::server::{bind_loopback, HostMethods, Server, ServerConfig};
use oxidefox_protocol::json::Json;

use crate::browser_host::BrowserHost;
use oxidefox_daemon::CapabilityRegistry;

use crate::profile::{self, ProfileOptions};
use crate::rdp;
use crate::resilience::CrashGuard;

/// Marker the release packager writes into a bundled engine's directory.
pub const ENGINE_MARKER: &str = "oxidefox-engine.json";

/// How the HUD gets into the browser.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddonMode {
    /// Profile proxy for engines that accept unsigned add-ons, RDP otherwise.
    Auto,
    /// Always install over the Remote Debugging Protocol.
    Rdp,
    /// Never open a debugger port; rely on the profile proxy file.
    Profile,
}

/// Everything `launch` needs; [`LaunchOptions::default`] is the double-click
/// behaviour.
#[derive(Clone, Debug)]
pub struct LaunchOptions {
    /// Explicit engine binary (`firefox`, `firefox.exe`).
    pub gecko: Option<PathBuf>,
    /// Profile directory; defaults to [`default_profile_dir`].
    pub profile: Option<PathBuf>,
    /// Unpacked HUD; defaults to [`profile::default_extension_dir`].
    pub extension: Option<PathBuf>,
    /// Daemon port; `None` = `config.json` (default 9477).
    pub daemon_port: Option<u16>,
    /// Remote Debugging Protocol port (only opened when needed); `None` =
    /// `config.json` (default 9478).
    pub rdp_port: Option<u16>,
    /// Settings file; `None` = `config.json` in the data directory.
    pub config: Option<PathBuf>,
    /// How the HUD is installed.
    pub addon: AddonMode,
    /// Serve (or reuse) the daemon.
    pub daemon: bool,
    /// Extra arguments passed to Gecko (a URL, `--headless`, …).
    pub gecko_args: Vec<String>,
    /// Print the plan instead of running it.
    pub dry_run: bool,
}

impl Default for LaunchOptions {
    fn default() -> Self {
        LaunchOptions {
            gecko: None,
            profile: None,
            extension: None,
            daemon_port: None,
            rdp_port: None,
            config: None,
            addon: AddonMode::Auto,
            daemon: true,
            gecko_args: Vec::new(),
            dry_run: false,
        }
    }
}

/// A Gecko binary and what it allows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Engine {
    /// The executable.
    pub path: PathBuf,
    /// True for a packaged OxideFox engine (unbranded, policies writable).
    pub bundled: bool,
}

impl Engine {
    /// Inspect an engine binary: it is "bundled" when the packager's marker
    /// sits next to it.
    pub fn at(path: PathBuf) -> Engine {
        let bundled = path
            .parent()
            .is_some_and(|dir| dir.join(ENGINE_MARKER).is_file());
        Engine { path, bundled }
    }

    /// The engine's install directory.
    pub fn dir(&self) -> Option<&Path> {
        self.path.parent()
    }
}

/// The engine's executable name on this platform.
pub fn gecko_exe_name() -> &'static str {
    if cfg!(windows) {
        "firefox.exe"
    } else {
        "firefox"
    }
}

/// Engine candidates in preference order: bundled first, then installed
/// Firefox channels. `env_var` abstracts the environment for tests.
pub fn engine_candidates(
    exe_dir: Option<&Path>,
    env_var: &dyn Fn(&str) -> Option<String>,
) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(dir) = exe_dir {
        out.push(dir.join("gecko").join(gecko_exe_name()));
        if cfg!(target_os = "macos") {
            out.push(dir.join("gecko/OxideFox Engine.app/Contents/MacOS/firefox"));
        }
    }
    let channels = [
        "Firefox Developer Edition",
        "Firefox Nightly",
        "Mozilla Firefox ESR",
        "Mozilla Firefox",
    ];
    if cfg!(windows) {
        let roots: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
            .iter()
            .filter_map(|v| env_var(v))
            .map(PathBuf::from)
            .chain(env_var("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs")))
            .collect();
        for channel in channels {
            for root in &roots {
                out.push(root.join(channel).join("firefox.exe"));
            }
        }
    } else if cfg!(target_os = "macos") {
        let home = env_var("HOME").map(PathBuf::from);
        for app in ["Firefox Developer Edition", "Firefox Nightly", "Firefox"] {
            out.push(PathBuf::from(format!(
                "/Applications/{app}.app/Contents/MacOS/firefox"
            )));
            if let Some(home) = &home {
                out.push(home.join(format!("Applications/{app}.app/Contents/MacOS/firefox")));
            }
        }
    } else {
        let path = env_var("PATH").unwrap_or_default();
        for name in [
            "firefox-developer-edition",
            "firefox-nightly",
            "firefox-esr",
            "firefox",
        ] {
            for dir in env::split_paths(&path) {
                out.push(dir.join(name));
            }
        }
        for fixed in [
            "/usr/lib/firefox/firefox",
            "/opt/firefox/firefox",
            "/usr/lib/firefox-esr/firefox-esr",
        ] {
            out.push(PathBuf::from(fixed));
        }
    }
    out
}

/// Find the engine: `explicit` if given, else the first existing candidate.
pub fn find_engine(explicit: Option<&Path>) -> Result<Engine, String> {
    if let Some(path) = explicit {
        return if path.is_file() {
            Ok(Engine::at(path.to_path_buf()))
        } else {
            Err(format!("no Gecko binary at {}", path.display()))
        };
    }
    let exe_dir = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf));
    if let Some(dir) = &exe_dir {
        check_not_in_zip(dir)?;
        check_bundle(dir)?;
    }
    engine_candidates(exe_dir.as_deref(), &|name| env::var(name).ok())
        .into_iter()
        .find(|p| p.is_file())
        .map(Engine::at)
        .ok_or_else(|| {
            "no browser engine found: the release archive ships one in gecko/ (extract the whole archive), \
             or install Firefox (Developer Edition recommended), or pass --gecko <path>"
                .to_string()
        })
}

/// Refuse to run from inside a `.zip` opened in Windows Explorer: Explorer
/// copies only the clicked program to `%TEMP%\Temp1_<archive>.zip\…`,
/// without the engine next to it.
pub fn check_not_in_zip(exe_dir: &Path) -> Result<(), String> {
    let inside_zip = exe_dir.components().any(|c| {
        let name = c.as_os_str().to_string_lossy().to_ascii_lowercase();
        name.ends_with(".zip") && name.starts_with("temp")
    });
    if inside_zip && !exe_dir.join("gecko").is_dir() {
        Err(
            "OxideFox was opened from inside the .zip file. Extract the WHOLE archive first \
             (right-click the .zip > Extract All…), then run OxideFox.exe from the extracted folder"
                .to_string(),
        )
    } else {
        Ok(())
    }
}

/// Refuse a half-extracted release: a `gecko/` folder without its engine (or
/// an engine without `omni.ja`) means the archive was not fully extracted,
/// typically when it is run from inside the zip in Windows Explorer.
pub fn check_bundle(exe_dir: &Path) -> Result<(), String> {
    let gecko = exe_dir.join("gecko");
    if !gecko.is_dir() {
        return Ok(());
    }
    let missing: Vec<&str> = [gecko_exe_name(), "omni.ja", "application.ini"]
        .into_iter()
        .filter(|name| !gecko.join(name).is_file())
        .collect();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "the OxideFox engine in {} is incomplete (missing {}). Extract the WHOLE archive into a folder \
             (right-click > Extract All…) and run OxideFox from there",
            gecko.display(),
            missing.join(", ")
        ))
    }
}

/// The per-user data directory holding `profile/`, `config.json`,
/// `user-overrides.js` and the launch logs.
pub fn data_dir(env_var: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    let profile = default_profile_dir(env_var);
    profile.parent().map(Path::to_path_buf).unwrap_or(profile)
}

/// Per-user profile location: `%LOCALAPPDATA%\OxideFox\profile`,
/// `~/Library/Application Support/OxideFox/profile`, or
/// `$XDG_DATA_HOME/oxidefox/profile` (`~/.local/share/oxidefox/profile`).
///
/// When [`USER_ENV`] names an OxideFox profile (`--user Travail`), it is
/// `<root>/users/Travail/profile` instead, so that profile has its own
/// settings, backups, logs and staged updates next to it.
pub fn default_profile_dir(env_var: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    match current_user(env_var) {
        Some(name) => users_dir(env_var).join(name).join("profile"),
        None => data_root(env_var).join("profile"),
    }
}

/// The OxideFox folder in the user's data directory: `%LOCALAPPDATA%\OxideFox`,
/// `~/Library/Application Support/OxideFox` or `~/.local/share/oxidefox`.
pub fn data_root(env_var: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    if let Some(home) = env_var(HOME_ENV).filter(|h| !h.trim().is_empty()) {
        return PathBuf::from(home);
    }
    if let Some(root) = portable_root() {
        return root;
    }
    standard_data_root(env_var)
}

/// The per-user OxideFox folder, whatever [`HOME_ENV`] or portable mode
/// say: where an installed OxideFox keeps its data.
pub fn standard_data_root(env_var: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    if cfg!(windows) {
        let base = env_var("LOCALAPPDATA")
            .or_else(|| env_var("APPDATA"))
            .unwrap_or_else(|| ".".into());
        PathBuf::from(base).join("OxideFox")
    } else if cfg!(target_os = "macos") {
        PathBuf::from(env_var("HOME").unwrap_or_else(|| ".".into()))
            .join("Library/Application Support/OxideFox")
    } else {
        env_var("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env_var("HOME").unwrap_or_else(|| ".".into())).join(".local/share")
            })
            .join("oxidefox")
    }
}

/// Environment variable that moves every OxideFox file (profile, settings,
/// backups, logs) to the folder it names.
pub const HOME_ENV: &str = "OXIDEFOX_HOME";

/// Marker file next to the executables that makes the install portable.
pub const PORTABLE_MARKER: &str = "portable.txt";

/// `<install>/data` when [`PORTABLE_MARKER`] sits next to the running
/// executable: everything then lives on the USB stick or folder the
/// install is in, nothing in the user's profile folder.
pub fn portable_root() -> Option<PathBuf> {
    let exe_dir = env::current_exe().ok()?.parent()?.to_path_buf();
    portable_root_in(&exe_dir)
}

/// [`portable_root`] for an explicit install folder.
pub fn portable_root_in(exe_dir: &Path) -> Option<PathBuf> {
    exe_dir
        .join(PORTABLE_MARKER)
        .is_file()
        .then(|| exe_dir.join("data"))
}

/// Environment variable naming the OxideFox profile to use; set from the
/// `--user <name>` argument of both executables, inherited by restarts.
pub const USER_ENV: &str = "OXIDEFOX_USER";

/// Environment variable that asks for one session in safe mode.
pub const SAFE_MODE_ENV: &str = "OXIDEFOX_SAFE_MODE";

/// Whether the user asked for safe mode: `OXIDEFOX_SAFE_MODE` set to
/// anything but `0` or empty, or (Windows) Shift held down right now.
pub fn safe_mode_requested(env_var: &dyn Fn(&str) -> Option<String>) -> bool {
    env_var(SAFE_MODE_ENV).is_some_and(|v| !v.trim().is_empty() && v.trim() != "0") || shift_held()
}

#[cfg(windows)]
#[allow(unsafe_code)] // Win32 FFI, documented at each `unsafe` block
fn shift_held() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(key: i32) -> i16;
    }
    const VK_SHIFT: i32 = 0x10;
    // SAFETY: reads the global keyboard state; no pointers involved.
    unsafe { GetAsyncKeyState(VK_SHIFT) < 0 }
}

#[cfg(not(windows))]
fn shift_held() -> bool {
    false
}

/// The folder shared by every OxideFox profile (staged updates go there,
/// since all profiles run the same install): the data root for
/// `<root>/users/<name>`, `data_dir` itself otherwise.
pub fn shared_dir(data_dir: &Path) -> PathBuf {
    match data_dir.parent() {
        Some(users) if users.file_name().is_some_and(|n| n == "users") => users
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| data_dir.to_path_buf()),
        _ => data_dir.to_path_buf(),
    }
}

/// The name of an OxideFox profile other than the current one whose
/// engine is running (`main` for the main profile), if any.
pub fn running_profile(env_var: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let current = current_user(env_var);
    let root = data_root(env_var);
    let main = (current.is_some() && profile_locked(&root.join("profile"))).then(|| "main".into());
    main.or_else(|| {
        list_users(env_var)
            .into_iter()
            .filter(|u| current.as_deref() != Some(u.as_str()))
            .find(|u| profile_locked(&users_dir(env_var).join(u).join("profile")))
    })
}

/// Where the extra OxideFox profiles live: `<root>/users`.
pub fn users_dir(env_var: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    data_root(env_var).join("users")
}

/// Whether `name` can name an OxideFox profile: 1–32 letters, digits, `-`
/// or `_` (it becomes a folder and a shortcut name), and not `default`.
pub fn valid_user_name(name: &str) -> bool {
    let count = name.chars().count();
    (1..=32).contains(&count)
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
        && !name.eq_ignore_ascii_case("default")
}

/// The OxideFox profile selected by [`USER_ENV`], if it is a valid name.
pub fn current_user(env_var: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    env_var(USER_ENV).filter(|name| valid_user_name(name))
}

/// The extra OxideFox profiles that exist, sorted by name.
pub fn list_users(env_var: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(users_dir(env_var))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| valid_user_name(name))
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    names
}

/// Remove `--user <name>` / `--user=<name>` from `args` (before a `--`
/// separator) and return the name. `default` selects the main profile.
pub fn take_user_flag(args: &mut Vec<String>) -> Result<Option<String>, String> {
    let end = args.iter().position(|a| a == "--").unwrap_or(args.len());
    let Some(at) = args[..end]
        .iter()
        .position(|a| a == "--user" || a.starts_with("--user="))
    else {
        return Ok(None);
    };
    let name = match args[at].strip_prefix("--user=") {
        Some(value) => {
            let value = value.to_string();
            args.remove(at);
            value
        }
        None => {
            if at + 1 >= end {
                return Err("--user needs a profile name".into());
            }
            let value = args.remove(at + 1);
            args.remove(at);
            value
        }
    };
    if name.eq_ignore_ascii_case("default") {
        return Ok(Some("default".into()));
    }
    if !valid_user_name(&name) {
        return Err(format!(
            "invalid profile name {name:?}: use 1-32 letters, digits, '-' or '_'"
        ));
    }
    Ok(Some(name))
}

/// Apply `--user` from `args` to this process: sets (or, for `default`,
/// clears) [`USER_ENV`] so every path and every restarted launcher follows.
pub fn select_user(args: &mut Vec<String>) -> Result<(), String> {
    match take_user_flag(args)? {
        Some(name) if name == "default" => env::remove_var(USER_ENV),
        Some(name) => env::set_var(USER_ENV, name),
        None => {}
    }
    Ok(())
}

/// Whether the HUD must be installed over RDP for this engine.
pub fn needs_rdp(mode: AddonMode, engine: &Engine) -> bool {
    match mode {
        AddonMode::Rdp => true,
        AddonMode::Profile => false,
        AddonMode::Auto => !engine.bundled,
    }
}

/// The environment Gecko starts with. `MOZ_CRASHREPORTER_DISABLE` turns the
/// crash reporter off entirely: no crash-helper process at start-up (one
/// process and a few MB less), no dump written, and no crash window (the
/// packager removes it; crash reports are never sent anyway).
pub fn gecko_env() -> Vec<(&'static str, &'static str)> {
    vec![("MOZ_CRASHREPORTER_DISABLE", "1")]
}

/// Gecko's command line.
pub fn gecko_args(profile_dir: &Path, rdp_port: Option<u16>, extra: &[String]) -> Vec<String> {
    let mut args = Vec::new();
    if cfg!(windows) {
        // Keep the launcher process alive until the browser exits.
        args.push("--wait-for-browser".to_string());
    }
    args.push("--profile".to_string());
    args.push(profile_dir.display().to_string());
    if let Some(port) = rdp_port {
        // A port, not host:port (that would be read as a socket path);
        // `devtools.debugger.force-local` keeps it on loopback.
        args.push("--start-debugger-server".to_string());
        args.push(port.to_string());
    }
    args.extend(extra.iter().cloned());
    args
}

/// How long a local daemon may take to accept a connection, and to answer
/// a ping, before it is considered absent.
pub const DAEMON_CONNECT_TIMEOUT: Duration = Duration::from_millis(300);
/// See [`DAEMON_CONNECT_TIMEOUT`].
pub const DAEMON_PING_TIMEOUT: Duration = Duration::from_secs(2);
/// Polling step, and number of steps (10 s in all), when waiting for an old
/// daemon to stop or for Gecko to release the profile lock.
const RELEASE_POLL: Duration = Duration::from_millis(200);
/// See [`RELEASE_POLL`].
const RELEASE_POLLS: u32 = 50;
/// How long Gecko may take to open its debugger port so that the HUD can be
/// installed over it (a cold start on a slow disk).
const RDP_START_TIMEOUT: Duration = Duration::from_secs(45);

/// How long after the start `auto_update` looks for a new release.
const AUTO_UPDATE_DELAY: Duration = Duration::from_secs(180);

/// Start-up steps that run before the engine, with the time they normally
/// stay under and what to do when one is slower (written to `launch.log`).
const SLOW_STEPS: &[(&str, Duration, &str)] = &[
    (
        "profile backup",
        Duration::from_secs(15),
        "a large profile or a slow disk (an external backup_dir?); backups run every backup_every days",
    ),
    (
        "requested backup or restore",
        Duration::from_secs(30),
        "a large profile or a slow disk",
    ),
    (
        "profile preparation",
        Duration::from_secs(5),
        "a slow or busy disk, or an antivirus scanning the profile folder",
    ),
];

/// The `launch.log` warning for a start-up `step` that took `took`, or
/// `None` when it stayed within its usual time.
pub fn slow_step_warning(step: &str, took: Duration) -> Option<String> {
    let (_, budget, hint) = SLOW_STEPS.iter().find(|(name, _, _)| *name == step)?;
    (took > *budget).then(|| {
        format!(
            "warning: {step} took {:.1} s (usually under {} s): {hint}",
            took.as_secs_f64(),
            budget.as_secs()
        )
    })
}

/// Run a start-up `step`, warning in the log when it is unusually slow.
fn timed<T>(
    step: &str,
    log: &mut dyn FnMut(&str),
    run: impl FnOnce(&mut dyn FnMut(&str)) -> T,
) -> T {
    let started = Instant::now();
    let out = run(log);
    if let Some(warning) = slow_step_warning(step, started.elapsed()) {
        log(&warning);
    }
    out
}

/// File, next to the settings, that holds the daemon's client token while
/// `daemon_token` is on (`oxidefox call` reads it).
pub const DAEMON_TOKEN_FILE: &str = "daemon-token.txt";

/// Write `text` to `path`, readable by the current user only: mode 0600
/// on Unix, an owner-only ACL on Windows (a portable copy may sit in a
/// folder every account can read).
fn write_private(path: &Path, text: &str) -> io::Result<()> {
    crate::ai::write_private(path, text.as_bytes())
}

/// Ping a daemon on `127.0.0.1:port` with the line protocol.
pub fn daemon_answers(port: u16) -> bool {
    use std::io::{BufRead, BufReader, Write};
    let Ok(stream) =
        TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), DAEMON_CONNECT_TIMEOUT)
    else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(DAEMON_PING_TIMEOUT));
    let Ok(mut writer) = stream.try_clone() else {
        return false;
    };
    if writer
        .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n")
        .is_err()
    {
        return false;
    }
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).is_ok() && line.contains("pong")
}

/// Times the daemon is restarted after it stopped or panicked, before the
/// launcher gives up (the browser keeps running without it).
pub const DAEMON_RESTARTS: u32 = 5;

/// Run `serve` again whenever it returns or panics, at most `restarts`
/// more times, pausing a little longer each time; returns the restarts
/// made. A panic inside the daemon thus never leaves the HUD without it.
pub fn supervise(mut serve: impl FnMut() -> io::Result<()>, restarts: u32, pause: Duration) -> u32 {
    let mut made = 0;
    loop {
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(&mut serve));
        if made >= restarts {
            return made;
        }
        made += 1;
        thread::sleep(pause * made);
    }
}

/// The daemon served by this process: drained when dropped, so requests
/// being answered finish before OxideFox exits.
pub struct DaemonHandle(Server);

impl DaemonHandle {
    /// Stop taking requests and wait up to `timeout` for running ones.
    pub fn drain(&self, timeout: Duration) -> usize {
        self.0.drain(timeout)
    }
}

impl Drop for DaemonHandle {
    fn drop(&mut self) {
        let _ = self.0.drain(Duration::from_secs(2));
    }
}

/// The HUD's internal UUID in `profile`, as Gecko recorded it (`user.js`
/// first, where a preset one lives, then `prefs.js`).
fn hud_uuid(profile: &Path) -> Option<String> {
    ["user.js", "prefs.js"].iter().find_map(|name| {
        let text = fs::read_to_string(profile.join(name)).ok()?;
        crate::backup::extension_uuids(&text)
            .into_iter()
            .find(|(id, _)| id == crate::profile::EXTENSION_ID)
            .map(|(_, uuid)| uuid)
    })
}

/// Let only the HUD's own pages (`moz-extension://<its uuid>`) use the
/// daemon, so another installed extension cannot drive it. The UUID is
/// read from the profile, again at most every two seconds when an unknown
/// one knocks (the HUD was just reinstalled); before Gecko has recorded
/// any (the very first start) every extension is let in.
pub fn hud_gate(profile: PathBuf) -> oxidefox_daemon::server::ExtensionGate {
    let known: Mutex<(Option<String>, Option<Instant>)> = Mutex::new((None, None));
    Arc::new(move |origin: &str| {
        let Some(uuid) = origin
            .strip_prefix("moz-extension://")
            .map(|rest| rest.trim_end_matches('/'))
        else {
            return false;
        };
        let Ok(mut known) = known.lock() else {
            return false;
        };
        if known.0.as_deref() == Some(uuid) {
            return true;
        }
        if known
            .1
            .map_or(true, |at| at.elapsed() >= Duration::from_secs(2))
        {
            known.0 = hud_uuid(&profile);
            known.1 = Some(Instant::now());
        }
        match known.0.as_deref() {
            Some(hud) => hud.eq_ignore_ascii_case(uuid),
            None => true,
        }
    })
}

/// Serve the daemon from a background thread of this process, with the
/// launcher's `browser.*` methods when `host` is given; `vault_file` and
/// `traps_file` keep the vault and the error feed between launches. The thread is
/// supervised ([`supervise`]): if the daemon stops or panics, it is bound
/// again on the same port.
pub fn serve_in_background(
    port: u16,
    host: Option<Arc<dyn HostMethods>>,
    vault_file: Option<PathBuf>,
    traps_file: Option<PathBuf>,
    gate: Option<oxidefox_daemon::server::ExtensionGate>,
    client_token: Option<String>,
) -> io::Result<DaemonHandle> {
    let listener = bind_loopback(port)?;
    // The browser's daemon (it has the launcher's methods): with the token
    // turned off, outside programs may still read but no longer act.
    let read_only_without_token = host.is_some() && client_token.is_none();
    let mut server = Server::with_config(
        Arc::new(CapabilityRegistry::with_builtin_slots()),
        ServerConfig {
            port,
            allowed_origins: Vec::new(),
        },
    );
    if let Some(host) = host {
        server = server.with_host_methods(host);
    }
    if let Some(path) = vault_file {
        server = server.with_vault_file(path);
    }
    if let Some(path) = traps_file {
        server = server.with_traps_file(path);
    }
    if let Some(gate) = gate {
        server = server.with_extension_gate(gate);
    }
    if let Some(token) = client_token {
        server = server.with_client_token(token);
    }
    server = server.read_only_without_token(read_only_without_token);
    let handle = DaemonHandle(server.clone());
    thread::Builder::new()
        .name("oxidefox-daemon".into())
        .spawn(move || {
            let mut first = Some(listener);
            supervise(
                || {
                    if server.is_draining() {
                        return Ok(());
                    }
                    let listener = match first.take() {
                        Some(listener) => listener,
                        None => bind_loopback(port)?,
                    };
                    server.serve(listener)
                },
                DAEMON_RESTARTS,
                Duration::from_millis(500),
            );
        })?;
    Ok(handle)
}

/// Whether a running Gecko holds the profile.
///
/// Windows keeps `parent.lock` open while running (so it cannot be deleted);
/// Linux leaves a `lock` symlink to `<ip>:+<pid>`. A stale lock after a crash
/// reads as "not running".
///
/// A ghost lock — its pid now belongs to another program, typically after a
/// reboot — is removed: Gecko would otherwise refuse the profile with
/// "already running, but is not responding". A lock whose pid is simply gone
/// is left to Gecko, which clears it itself.
pub fn profile_locked(profile_dir: &Path) -> bool {
    if cfg!(windows) {
        let lock = profile_dir.join("parent.lock");
        lock.exists() && fs::remove_file(&lock).is_err()
    } else {
        let link = profile_dir.join("lock");
        let Ok(target) = fs::read_link(&link) else {
            return false;
        };
        match unix_lock_state(&target.to_string_lossy(), Path::new("/proc")) {
            UnixLock::Held => true,
            UnixLock::Dead => false,
            UnixLock::Ghost => {
                let _ = fs::remove_file(&link);
                false
            }
        }
    }
}

/// Names (lower case) of the process that holds a Gecko profile.
const GECKO_PROCESS_NAMES: &[&str] = &["firefox", "gecko", "oxidefox"];

/// What a Unix profile `lock` symlink says about its owner.
#[derive(Debug, PartialEq, Eq)]
enum UnixLock {
    /// Held by a running Gecko (or it cannot be told otherwise).
    Held,
    /// The owner is gone (or the target is not `<ip>:+<pid>`).
    Dead,
    /// The pid is alive but now names another program.
    Ghost,
}

/// Classify a lock target (`<ip>:+<pid>`) against `proc_root` (`/proc`).
fn unix_lock_state(target: &str, proc_root: &Path) -> UnixLock {
    let Some(pid) = target
        .rsplit_once('+')
        .and_then(|(_, pid)| pid.parse::<u32>().ok())
    else {
        return UnixLock::Dead;
    };
    if !proc_root.is_dir() {
        return UnixLock::Held;
    }
    let dir = proc_root.join(pid.to_string());
    if !dir.exists() {
        return UnixLock::Dead;
    }
    match fs::read_to_string(dir.join("comm")) {
        Ok(comm) => {
            let comm = comm.trim().to_ascii_lowercase();
            if GECKO_PROCESS_NAMES.iter().any(|name| comm.contains(name)) {
                UnixLock::Held
            } else {
                UnixLock::Ghost
            }
        }
        Err(_) => UnixLock::Held,
    }
}

/// The first port in `preferred..preferred+20` that is free or already
/// serves an OxideFox daemon. Returns `(port, already_running)`.
pub fn pick_daemon_port(preferred: u16) -> Option<(u16, bool)> {
    (0..20u16)
        .filter_map(|i| preferred.checked_add(i))
        .find_map(|port| {
            if daemon_answers(port) {
                Some((port, true))
            } else if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
                Some((port, false))
            } else {
                None
            }
        })
}

/// The Gecko version of an engine (`Version=` in its `application.ini`).
pub fn engine_version(engine: &Engine) -> Option<String> {
    engine.dir().and_then(crate::backup::engine_version)
}

/// The first of `preferred` and the 19 ports after it that is free on
/// 127.0.0.1, never `avoid` (the daemon's port).
pub fn pick_free_port(preferred: u16, avoid: u16) -> Option<u16> {
    (0..20u16)
        .filter_map(|i| preferred.checked_add(i))
        .filter(|&port| port != avoid)
        .find(|&port| std::net::TcpListener::bind(("127.0.0.1", port)).is_ok())
}

/// Read `config.json` (writing a documented default file on first run) and
/// `user-overrides.js`.
pub fn load_settings(
    config_file: &Path,
    log: &mut dyn FnMut(&str),
) -> (crate::config::Config, Option<String>) {
    if !config_file.exists() {
        match crate::config::save(config_file, &crate::config::Config::default()) {
            Ok(()) => log(&format!(
                "config: wrote the defaults to {}",
                config_file.display()
            )),
            Err(err) => log(&format!(
                "warning: could not write {}: {err}",
                config_file.display()
            )),
        }
    }
    let loaded = crate::config::load_effective(config_file);
    log(&format!("config: {}", config_file.display()));
    for warning in &loaded.warnings {
        log(&format!("warning: config.json: {warning}"));
    }
    let overrides_file = config_file.with_file_name("user-overrides.js");
    let overrides = fs::read_to_string(&overrides_file).ok();
    if overrides.is_some() {
        log(&format!("overrides: {}", overrides_file.display()));
    }
    (loaded.config, overrides)
}

/// Run the browser. `log` receives one human-readable line per step.
/// Returns Gecko's exit code.
pub fn run(options: &LaunchOptions, log: &mut dyn FnMut(&str)) -> Result<i32, String> {
    let env_var = |name: &str| env::var(name).ok();
    log(&format!(
        "oxidefox {} on {}-{}{}",
        env!("CARGO_PKG_VERSION"),
        env::consts::OS,
        env::consts::ARCH,
        env::current_exe()
            .map(|exe| format!(", from {}", exe.display()))
            .unwrap_or_default()
    ));
    let engine = find_engine(options.gecko.as_deref())?;
    let extension = match &options.extension {
        Some(dir) => dir.clone(),
        None => profile::default_extension_dir().ok_or(
            "the HUD (browser-ui/) was not found next to the executable; extract the whole archive",
        )?,
    };
    let profile_dir = options
        .profile
        .clone()
        .unwrap_or_else(|| default_profile_dir(&env_var));
    let config_file = options
        .config
        .clone()
        .unwrap_or_else(|| crate::config::config_path(&data_dir(&env_var)));

    log(&format!(
        "engine: {} ({})",
        engine.path.display(),
        if engine.bundled {
            "bundled OxideFox engine"
        } else {
            "installed Firefox"
        }
    ));
    // Sizes only: a few stat calls. `oxidefox doctor` compares contents.
    if let Some(problems) = engine
        .dir()
        .and_then(|dir| crate::engine_check::check(dir, false))
    {
        if !problems.is_empty() {
            log(&format!(
                "warning: {}",
                crate::engine_check::summary(&problems)
            ));
        }
    }

    // A second launch while OxideFox runs: Gecko forwards the arguments to
    // the running instance (new window / URL). Leave its profile alone.
    if !options.dry_run && profile_locked(&profile_dir) {
        log("browser: already running, opening a new window");
        let mut args = vec!["--profile".to_string(), profile_dir.display().to_string()];
        args.extend(options.gecko_args.iter().cloned());
        let status = Command::new(&engine.path)
            .args(&args)
            .envs(gecko_env())
            .status()
            .map_err(|err| format!("could not start {}: {err}", engine.path.display()))?;
        return Ok(status.code().unwrap_or(0));
    }

    // Install a staged update while the engine is stopped, then hand over to
    // the new launcher.
    if !options.dry_run && install_pending_update(&engine, log) {
        return Ok(0);
    }

    let (config, overrides) = if options.dry_run {
        let loaded = crate::config::load_effective(&config_file);
        for warning in &loaded.warnings {
            log(&format!("warning: config.json: {warning}"));
        }
        (loaded.config, None)
    } else {
        load_settings(&config_file, log)
    };
    let preferred_port = options.daemon_port.unwrap_or(config.daemon_port);
    let rdp_port = options.rdp_port.unwrap_or(config.rdp_port);
    let rdp = needs_rdp(options.addon, &engine);

    if options.dry_run {
        let args = gecko_args(&profile_dir, rdp.then_some(rdp_port), &options.gecko_args);
        log(&format!("config: {}", config_file.display()));
        log(&format!("profile: {}", profile_dir.display()));
        log(&format!("hud: {}", extension.display()));
        log(&format!(
            "look: theme {}, accent {}, language {}, search {}, privacy {}",
            crate::config::theme_name(config.theme),
            config.accent,
            config.language,
            crate::config::search_engine(&config).name,
            crate::config::privacy_name(config.privacy)
        ));
        if options.daemon {
            log(&format!("daemon: 127.0.0.1:{preferred_port} (in-process)"));
        }
        log(&format!(
            "run: {} {}",
            engine.path.display(),
            args.join(" ")
        ));
        if rdp {
            log(&format!(
                "then: install the HUD over RDP on 127.0.0.1:{rdp_port}"
            ));
        }
        return Ok(0);
    }

    // Started by a launcher that just updated itself: wait until the old
    // process (and its daemon) is gone instead of reusing its daemon.
    if env::var_os(AFTER_UPDATE_ENV).is_some() {
        for _ in 0..RELEASE_POLLS {
            if !daemon_answers(preferred_port) {
                break;
            }
            thread::sleep(RELEASE_POLL);
        }
    }

    // Daemon port: the preferred one, or the next free one (the bundled
    // engine learns it from the policies written below).
    let (daemon_port, reused) = if options.daemon {
        match pick_daemon_port(preferred_port) {
            Some(found) => found,
            None => {
                return Err(format!(
                    "ports {preferred_port}–{} are all taken",
                    preferred_port.saturating_add(19)
                ))
            }
        }
    } else {
        (preferred_port, false)
    };
    if daemon_port != preferred_port {
        log(&format!(
            "warning: port {preferred_port} is taken by another program; using {daemon_port}"
        ));
        if !engine.bundled {
            log("warning: an installed Firefox does not read OxideFox policies, so the HUD will look for the daemon on its default port");
        }
    }
    // Debugger port (only used to install the HUD over RDP): the next free
    // one when another program holds it.
    let rdp_port = if rdp {
        match pick_free_port(rdp_port, daemon_port) {
            Some(port) if port != rdp_port => {
                log(&format!(
                    "warning: port {rdp_port} is taken by another program; the debugger uses {port}"
                ));
                port
            }
            _ => rdp_port,
        }
    } else {
        rdp_port
    };

    // Agents' requests on real tabs go through the HUD, which proves itself
    // with this secret (delivered by the policies of the bundled engine).
    let agent_secret =
        (engine.bundled && options.daemon && !reused).then(crate::agent_bridge::new_secret);
    let host = Arc::new(
        BrowserHost::new(
            config_file.clone(),
            config.clone(),
            Json::obj(vec![
                (
                    "version",
                    Json::String(crate::personalize::release_version().into()),
                ),
                ("engine", Json::String(engine.path.display().to_string())),
                (
                    "engineVersion",
                    engine_version(&engine).map_or(Json::Null, Json::String),
                ),
                (
                    "engineAgeDays",
                    engine
                        .dir()
                        .and_then(crate::backup::engine_age)
                        .map_or(Json::Null, |days| Json::Number(days as f64)),
                ),
                ("bundled", Json::Bool(engine.bundled)),
                ("profile", Json::String(profile_dir.display().to_string())),
                ("config", Json::String(config_file.display().to_string())),
                ("daemonPort", Json::Number(daemon_port as f64)),
                (
                    "user",
                    current_user(&|name| env::var(name).ok()).map_or(Json::Null, Json::String),
                ),
            ]),
        )
        .with_browser_exe(desktop_exe(&engine))
        .with_agent_secret(agent_secret.clone()),
    );

    // Daemon: drained (running requests finish) when this function returns.
    let mut _daemon: Option<DaemonHandle> = None;
    if options.daemon {
        if reused {
            log(&format!("daemon: reusing 127.0.0.1:{daemon_port}"));
        } else {
            let methods: Arc<dyn HostMethods> = host.clone();
            // The m09 vault's own entries are kept next to the settings.
            let vault = config_file.with_file_name("vault.json");
            // The error feed too, when the user asked to keep it.
            let errors = config
                .keep_error_log
                .then(|| config_file.with_file_name("errors.json"));
            // A fresh client token at each launch, when the user asked
            // for one; scripts read it from daemon-token.txt.
            let token_file = config_file.with_file_name(DAEMON_TOKEN_FILE);
            let token = if config.daemon_token {
                let token = crate::agent_bridge::new_secret();
                // A full disk or a read-only folder must not keep the
                // browser from opening: the token is still required, so
                // outside programs simply cannot connect this time.
                if let Err(err) = write_private(&token_file, &token) {
                    log(&format!(
                        "daemon: could not write {} ({err}); outside programs cannot connect this time",
                        token_file.display()
                    ));
                }
                Some(token)
            } else {
                let _ = fs::remove_file(&token_file);
                None
            };
            _daemon = Some(
                serve_in_background(
                    daemon_port,
                    Some(methods),
                    Some(vault),
                    errors,
                    Some(hud_gate(profile_dir.clone())),
                    token,
                )
                .map_err(|err| {
                    format!("could not serve the daemon on port {daemon_port}: {err}")
                })?,
            );
            log(&format!(
                "daemon: 127.0.0.1:{daemon_port} (with browser.* settings methods)"
            ));
        }
    }

    if config.shortcuts && engine.bundled {
        spawn_shortcut_refresh(&engine, log);
    }
    // Silent updates (opt-in): a while after the start, so the first pages
    // load at full speed; the release installs at the next start.
    if config.auto_update && config.check_updates && options.daemon && !options.dry_run {
        let host = Arc::clone(&host);
        let _ = std::thread::Builder::new()
            .name("oxidefox-auto-update".into())
            .spawn(move || {
                std::thread::sleep(AUTO_UPDATE_DELAY);
                let _ = host.call(
                    "browser.update.start",
                    &Json::obj(vec![("auto", Json::Bool(true))]),
                );
            });
        log("updates: automatic (background download, installed at the next start)");
    }

    let mut config = config;
    let mut overrides = overrides;
    let guard = CrashGuard::new(&data_dir(&env_var));
    // Safe mode on request: Shift held while OxideFox starts (Windows), or
    // `OXIDEFOX_SAFE_MODE=1`; it covers the first session only.
    let mut asked_safe_mode = safe_mode_requested(&env_var);
    let mut crash_restarts = Vec::new();
    timed("profile backup", log, |log| {
        auto_backup(&engine, &profile_dir, &data_dir(&env_var), log)
    });
    loop {
        // Backups and restores requested from the settings page run here,
        // while the engine is stopped and the SQLite files are consistent.
        if !options.dry_run {
            let dir = crate::backup::backups_dir(&data_dir(&env_var));
            let pending = timed("requested backup or restore", log, |_| {
                crate::backup::run_pending(&profile_dir, &dir)
            });
            match pending {
                Some(Ok(report)) => log(&report),
                Some(Err(err)) => log(&format!("warning: {err}")),
                None => {}
            }
        }
        // Safe mode after repeated start-up crashes: leave out the user's
        // extra prefs, the usual culprits, for one session.
        let safe_mode = guard.safe_mode() || std::mem::take(&mut asked_safe_mode);
        host.set_safe_mode(safe_mode);
        let mut session_config = config.clone();
        let mut session_overrides = overrides.clone();
        if safe_mode {
            log(if guard.safe_mode() {
                "warning: OxideFox crashed at start-up twice in a row; starting in safe mode (without the extra prefs of config.json and user-overrides.js)"
            } else {
                "safe mode requested (Shift held or OXIDEFOX_SAFE_MODE): starting without the extra prefs of config.json and user-overrides.js"
            });
            session_config.prefs.clear();
            session_overrides = None;
        }
        let started = Instant::now();
        let code = run_engine_once(
            &engine,
            &profile_dir,
            &extension,
            &session_config,
            session_overrides,
            daemon_port,
            rdp_port,
            rdp && !reused,
            &options.gecko_args,
            agent_secret.as_deref(),
            log,
        )?;
        let failures = guard.record(code, started.elapsed(), safe_mode);
        if failures > 0 {
            log(&format!("warning: start-up crash {failures} in a row"));
        }
        if !options.dry_run
            && after_update_check(
                &engine,
                code,
                started.elapsed(),
                failures,
                safe_mode,
                &guard,
                log,
            )
        {
            return Ok(0);
        }
        // A crash in the middle of a session: start the engine again (Gecko
        // offers to restore the tabs), a limited number of times.
        let mid_session_crash = !crate::resilience::is_quick_crash(code, started.elapsed())
            && crate::resilience::is_engine_crash(code);
        let restart = host.take_restart();
        if mid_session_crash && !restart {
            if !crate::resilience::allow_crash_restart(&mut crash_restarts, Instant::now()) {
                log("warning: the browser crashed again soon after an automatic restart; not restarting it (see launch.log, and try safe mode: hold Shift while starting OxideFox)");
                return Ok(code);
            }
            let ran = started.elapsed().as_secs();
            let ran = if ran < 120 {
                format!("{ran} s")
            } else {
                format!("{} min", ran / 60)
            };
            log(&format!(
                "browser: crashed after {ran} (code {code}); starting it again, your tabs can be restored"
            ));
            for _ in 0..RELEASE_POLLS {
                if !profile_locked(&profile_dir) {
                    break;
                }
                thread::sleep(RELEASE_POLL);
            }
            continue;
        }
        if !restart {
            return Ok(code);
        }
        if install_pending_update(&engine, log) {
            return Ok(0);
        }
        log("browser: restarting to apply the new settings");
        let (next, next_overrides) = load_settings(&config_file, log);
        config = next;
        overrides = next_overrides;
        host.set_applied(config.clone());
        // The browser is gone; wait until Gecko released the profile lock.
        for _ in 0..RELEASE_POLLS {
            if !profile_locked(&profile_dir) {
                break;
            }
            thread::sleep(RELEASE_POLL);
        }
    }
}

/// Write the profile (and, for the bundled engine, its policies), start Gecko,
/// install the HUD when needed, and wait for Gecko to exit.
#[allow(clippy::too_many_arguments)]
fn run_engine_once(
    engine: &Engine,
    profile_dir: &Path,
    extension: &Path,
    config: &crate::config::Config,
    overrides: Option<String>,
    daemon_port: u16,
    rdp_port: u16,
    install_over_rdp: bool,
    gecko_extra: &[String],
    agent_secret: Option<&str>,
    log: &mut dyn FnMut(&str),
) -> Result<i32, String> {
    let mut profile_options = ProfileOptions::new(profile_dir);
    profile_options.daemon_port = daemon_port;
    profile_options.rdp_port = rdp_port;
    profile_options.debugger_server = install_over_rdp;
    profile_options.extension = Some(extension.to_path_buf());
    profile_options.config = config.clone();
    profile_options.overrides = overrides;
    // Bookmarks file changed by another PC: Gecko imports it at startup.
    let bookmarks = (!config.bookmarks_file.is_empty()).then(|| {
        (
            PathBuf::from(&config.bookmarks_file),
            crate::bookmark_sync::marker(profile_dir),
        )
    });
    if let Some((file, marker)) = &bookmarks {
        if crate::bookmark_sync::needs_import(file, marker) {
            profile_options.config.prefs.insert(
                "browser.places.importBookmarksHTML".into(),
                Json::Bool(true),
            );
            log(&format!("bookmarks: importing {}", file.display()));
        }
    }
    timed("profile preparation", log, |_| {
        profile::build(&profile_options)
    })?;
    log(&format!("profile: {}", profile_dir.display()));
    if engine.bundled {
        if let Some(dir) = engine.dir() {
            let target = dir.join("distribution").join("policies.json");
            let mut policies = profile::policies_json(&profile_options);
            // An administrator's additions, next to OxideFox.exe.
            if let Some(admin) = dir
                .parent()
                .map(|root| root.join(crate::personalize::ADMIN_POLICIES))
                .filter(|p| p.is_file())
            {
                match fs::read_to_string(&admin)
                    .map_err(|e| e.to_string())
                    .and_then(|text| crate::personalize::with_admin_policies(&policies, &text))
                {
                    Ok(merged) => {
                        policies = merged;
                        log(&format!("admin policies: {}", admin.display()));
                    }
                    Err(err) => log(&format!("warning: {err}; admin policies ignored")),
                }
            }
            if let Some(secret) = agent_secret {
                policies = crate::personalize::with_agent_secret(&policies, secret);
            }
            match crate::autoconfig::sync(dir)
                .and_then(|_| crate::autoconfig::write_settings(profile_dir, config))
            {
                Ok(()) => {
                    if config.memory != "standard" {
                        log("memory trimmer: on (minimize memory after the start and when idle; no tab unloaded)");
                    }
                    if config.memory == "extreme" && crate::personalize::screen_reader_active() {
                        log("screen reader running: Ultra-light keeps the accessibility engine on");
                    }
                    let exceptions = crate::config::https_exception_hosts(config);
                    if !exceptions.is_empty() {
                        log(&format!("HTTPS-Only exceptions: {}", exceptions.join(", ")));
                    }
                }
                Err(err) => log(&format!("warning: engine script not written ({err})")),
            }
            let written = fs::create_dir_all(dir.join("distribution"))
                .and_then(|_| crate::atomic::write(&target, policies));
            match written {
                Ok(()) => log(&format!("policies: {}", target.display())),
                Err(err) => log(&format!(
                    "warning: could not write {} ({err}); move OxideFox to a folder you can write to, such as Documents",
                    target.display()
                )),
            }
        }
    }

    let rdp = install_over_rdp.then_some(rdp_port);
    let args = gecko_args(profile_dir, rdp, gecko_extra);
    // A list of resting processes from an earlier session would name ids
    // that mean other processes now.
    let _ = fs::remove_file(profile_dir.join(crate::working_set::QUIET_FILE));
    let mut child: Child = Command::new(&engine.path)
        .args(&args)
        .envs(gecko_env())
        .spawn()
        .map_err(|err| format!("could not start {}: {err}", engine.path.display()))?;
    log(&format!("browser: started (pid {})", child.id()));

    if install_over_rdp {
        let addr = format!("127.0.0.1:{rdp_port}");
        match rdp::connect_with_retry(&addr, RDP_START_TIMEOUT)
            .and_then(|mut client| client.install_temporary_addon(&profile::hud_in_use(profile_dir, extension)))
        {
            Ok(id) => log(&format!("hud: installed {id} over the debugger protocol")),
            Err(err) => log(&format!(
                "warning: the HUD could not be installed over RDP ({err}); load {} from about:debugging",
                extension.join("manifest.json").display()
            )),
        }
    } else {
        log("hud: loaded from the profile");
    }

    // Windows: background tabs give their working set back (saver, extreme).
    #[cfg(windows)]
    let trimmer = (config.memory != "standard").then(|| {
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stats =
            std::sync::Arc::new(std::sync::Mutex::new(crate::working_set::Stats::default()));
        // OXIDEFOX_TRIM (off | quiet): a memory-lab switch, not a setting.
        let mode =
            crate::working_set::TrimMode::from_env(std::env::var("OXIDEFOX_TRIM").ok().as_deref());
        let thread = crate::working_set::watch(
            child.id(),
            mode,
            profile_dir.to_path_buf(),
            stop.clone(),
            stats.clone(),
        );
        (stop, stats, thread)
    });
    let status = child
        .wait()
        .map_err(|err| format!("waiting for the browser: {err}"))?;
    #[cfg(windows)]
    let _ = trimmer.map(|(stop, stats, thread)| {
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(thread) = thread {
            let _ = thread.join();
        }
        if let Ok(s) = stats.lock() {
            log(&format!(
                "memory: background tabs and the resting extension process gave their working set back {} time(s) ({} refused)",
                s.trims, s.failures
            ));
        }
    });
    let code = exit_code(&status);
    if let Some((file, marker)) = &bookmarks {
        crate::bookmark_sync::remember(file, marker);
    }
    match code {
        0 => log("browser: exited"),
        code => log(&format!(
            "warning: the browser exited with code {code}; your tabs are restored at the next start"
        )),
    }
    Ok(code)
}

/// The engine's exit code; on Unix a crash signal becomes `128 + signal`
/// (other signals, such as a log-out's SIGTERM, count as a normal exit).
fn exit_code(status: &std::process::ExitStatus) -> i32 {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = status.signal() {
            return if crate::resilience::CRASH_SIGNALS.contains(&signal) {
                128 + signal
            } else {
                0
            };
        }
    }
    status.code().unwrap_or(0)
}

/// Set in the environment of a launcher started by [`install_pending_update`].
const AFTER_UPDATE_ENV: &str = "OXIDEFOX_AFTER_UPDATE";

/// Install a staged update (bundled engine only, engine stopped) and start
/// the new launcher with the same arguments. Returns `true` when the new
/// launcher took over and this one must exit.
fn install_pending_update(engine: &Engine, log: &mut dyn FnMut(&str)) -> bool {
    if !engine.bundled {
        return false;
    }
    let Some(install_dir) = engine.dir().and_then(Path::parent) else {
        return false;
    };
    let data = shared_dir(&data_dir(&|name| env::var(name).ok()));
    // An install cut short (power cut, antivirus): the previous version
    // comes back before anything counts its copies as leftovers.
    if let Some(tag) = crate::update::recover_interrupted(&data, install_dir) {
        log(&format!(
            "update: the install of {tag} was interrupted; previous version put back"
        ));
    }
    // The previous version stays until the new one has started once.
    if crate::update::on_probation(&data).is_none() {
        crate::update::cleanup(install_dir);
    }
    let Some(tag) = crate::update::pending(&data) else {
        return false;
    };
    // Another OxideFox profile still runs from this folder: its files are
    // in use, so the update waits for a start with every profile closed.
    if let Some(busy) = running_profile(&|name| env::var(name).ok()) {
        log(&format!(
            "update: {tag} waits until OxideFox ({busy}) is closed"
        ));
        return false;
    }
    let exe_name = env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_owned()));
    match crate::update::apply(&data, install_dir) {
        Ok(Some(_)) => {
            log(&format!("update: OxideFox {tag} installed"));
            let Some(new_exe) = exe_name
                .map(|n| install_dir.join(n))
                .filter(|p| p.is_file())
            else {
                return false;
            };
            let args: Vec<String> = env::args().skip(1).collect();
            match Command::new(&new_exe)
                .args(&args)
                .env(AFTER_UPDATE_ENV, &tag)
                .spawn()
            {
                Ok(_) => {
                    log("update: restarting with the new version");
                    true
                }
                Err(err) => {
                    log(&format!("warning: could not start the new version ({err})"));
                    false
                }
            }
        }
        Ok(None) => false,
        Err(err) => {
            log(&format!(
                "warning: the update to {tag} could not be installed ({err}); keeping the current version"
            ));
            false
        }
    }
}

/// After a session of a freshly updated OxideFox: a session without a
/// start-up crash proves the update (its previous version goes at the next
/// launch); a start-up crash in safe mode, after the crashes that led to it,
/// puts the previous version back ([`crate::update::revert`]) and starts it.
/// Returns `true` when the previous launcher took over.
fn after_update_check(
    engine: &Engine,
    code: i32,
    ran_for: Duration,
    failures: u32,
    safe_mode: bool,
    guard: &CrashGuard,
    log: &mut dyn FnMut(&str),
) -> bool {
    let Some(install_dir) = engine
        .dir()
        .and_then(Path::parent)
        .filter(|_| engine.bundled)
    else {
        return false;
    };
    let data = shared_dir(&data_dir(&|name| env::var(name).ok()));
    if !crate::resilience::is_quick_crash(code, ran_for) {
        if crate::update::prove(&data) {
            log("update: the new version started fine; the previous one is removed at the next launch");
        }
        return false;
    }
    if !safe_mode
        || failures <= crate::resilience::SAFE_MODE_AFTER
        || crate::update::on_probation(&data).is_none()
    {
        return false;
    }
    match crate::update::revert(&data, install_dir) {
        Ok(tag) => {
            log(&format!(
                "warning: OxideFox {tag} crashed at every start, safe mode included; the previous version is back and automatic updates skip {tag}"
            ));
            guard.reset();
            let exe = env::current_exe()
                .ok()
                .and_then(|p| p.file_name().map(|n| install_dir.join(n)))
                .filter(|p| p.is_file());
            let Some(exe) = exe else {
                return false;
            };
            let args: Vec<String> = env::args().skip(1).collect();
            match Command::new(&exe).args(&args).spawn() {
                Ok(_) => {
                    log("update: starting the previous version");
                    true
                }
                Err(err) => {
                    log(&format!("warning: could not start the previous version ({err}); start OxideFox again"));
                    false
                }
            }
        }
        Err(err) => {
            log(&format!("warning: the update could not be undone ({err})"));
            false
        }
    }
}

/// Back the profile up before the engine starts, when a backup is due
/// (weekly) or the engine version changed since the profile last ran.
fn auto_backup(engine: &Engine, profile_dir: &Path, data: &Path, log: &mut dyn FnMut(&str)) {
    use crate::backup;
    if !backup::has_user_data(profile_dir) {
        return;
    }
    let settings = crate::config::load(&crate::config::config_path(data)).config;
    let keep = usize::from(settings.backup_keep);
    let every = std::time::Duration::from_secs(u64::from(settings.backup_every) * 24 * 3600);
    let dir = backup::backups_dir(data);
    let engine_version = engine.dir().and_then(backup::engine_version);
    let profile_version = backup::profile_gecko_version(profile_dir);
    let label = match (&engine_version, &profile_version) {
        (Some(new), Some(old)) if new != old => format!("before-gecko-{new}"),
        _ if backup::due(&dir, every) => "auto".to_string(),
        _ => return,
    };
    match backup::create_keeping(profile_dir, &dir, &label, keep) {
        Ok(done) => {
            backup::record_outcome(&dir, None);
            log(&format!(
                "backup: {} ({})",
                done.path.display(),
                backup::human_size(done.bytes)
            ))
        }
        Err(err) => {
            backup::record_outcome(&dir, Some(&err.to_string()));
            log(&format!("warning: profile backup failed ({err})"))
        }
    }
}

/// The release's desktop entry point (`OxideFox.exe` next to `gecko/`), when
/// running the bundled engine.
pub fn desktop_exe(engine: &Engine) -> Option<PathBuf> {
    if !engine.bundled {
        return None;
    }
    let exe = engine.dir()?.parent()?.join(if cfg!(windows) {
        "OxideFox.exe"
    } else {
        "OxideFox"
    });
    exe.is_file().then_some(exe)
}

/// Create or refresh the menu shortcut in the background (a network path
/// still goes through PowerShell, which can take a second; the browser must
/// not wait for it).
fn spawn_shortcut_refresh(engine: &Engine, log: &mut dyn FnMut(&str)) {
    let Some(exe) = desktop_exe(engine) else {
        return;
    };
    // Extra profiles get their shortcuts from `oxidefox users new`.
    if current_user(&|name| env::var(name).ok()).is_some() {
        return;
    }
    let icon = engine
        .dir()
        .map(|d| d.join("browser/chrome/icons/default/default128.png"))
        .filter(|p| !cfg!(windows) && p.is_file());
    let marker = data_dir(&|name| env::var(name).ok()).join("shortcut-target.txt");
    log("shortcuts: checking the menu shortcut");
    let _ = thread::Builder::new()
        .name("oxidefox-shortcuts".into())
        .spawn(move || {
            let _ = crate::shortcuts::ensure_menu_shortcut(&exe, icon.as_deref(), &marker);
        });
}

#[cfg(test)]
mod tests {
    /// Start-up never waits on the network: the launcher only talks to
    /// loopback, and updates are checked by the start page afterwards.
    #[test]
    fn start_up_does_not_touch_the_network() {
        let source = include_str!("launch.rs");
        let code = &source[..source.find("#[cfg(test)]").unwrap()];
        for call in [
            "update::check(",
            "update::fetch(",
            "update::download(",
            "\"curl\"",
        ] {
            assert!(!code.contains(call), "launch.rs calls {call}");
        }
    }

    #[test]
    fn only_the_huds_pages_pass_the_gate_once_its_uuid_is_known() {
        let dir = std::env::temp_dir().join(format!("oxidefox-gate-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let gate = super::hud_gate(dir.clone());
        // First start: nothing recorded yet, so the HUD is not locked out.
        assert!(gate("moz-extension://11111111-2222-4333-8444-555555555555"));
        assert!(!gate("chrome-extension://abc"));
        let hud = "0f0e0d0c-0b0a-4908-8706-050403020100";
        fs::write(
            dir.join("prefs.js"),
            format!("user_pref(\"extensions.webextensions.uuids\", \"{{\\\"oxidefox@oxidefox.dev\\\":\\\"{hud}\\\"}}\");\n"),
        )
        .unwrap();
        std::thread::sleep(Duration::from_millis(2100));
        assert!(gate(&format!("moz-extension://{hud}")));
        assert!(gate(&format!("moz-extension://{hud}/")));
        assert!(!gate(
            "moz-extension://11111111-2222-4333-8444-555555555555"
        ));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_panicking_daemon_is_restarted_a_bounded_number_of_times() {
        let mut runs = 0;
        let made = super::supervise(
            || {
                runs += 1;
                if runs < 3 {
                    panic!("simulated daemon crash");
                }
                Ok(())
            },
            super::DAEMON_RESTARTS,
            std::time::Duration::from_millis(1),
        );
        assert_eq!(made, super::DAEMON_RESTARTS, "it keeps coming back");
        assert_eq!(runs, super::DAEMON_RESTARTS + 1);
        let mut calls = 0;
        assert_eq!(
            super::supervise(
                || {
                    calls += 1;
                    Ok(())
                },
                0,
                std::time::Duration::from_millis(1)
            ),
            0
        );
        assert_eq!(calls, 1);
    }

    #[test]
    fn safe_mode_on_request() {
        let env = |value: &'static str| {
            move |name: &str| (name == super::SAFE_MODE_ENV).then(|| value.to_string())
        };
        assert!(super::safe_mode_requested(&env("1")));
        assert!(!super::safe_mode_requested(&env("0")));
        assert!(!super::safe_mode_requested(&env(" ")));
    }

    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("oxidefox-launch-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn slow_start_up_steps_are_explained() {
        assert_eq!(
            slow_step_warning("profile backup", Duration::from_secs(3)),
            None
        );
        let slow = slow_step_warning("profile backup", Duration::from_millis(41_500)).unwrap();
        assert!(
            slow.starts_with("warning: profile backup took 41.5 s (usually under 15 s): "),
            "{slow}"
        );
        assert_eq!(
            slow_step_warning("unknown step", Duration::from_secs(999)),
            None
        );
        let mut lines = Vec::new();
        let value = timed(
            "profile preparation",
            &mut |l: &str| lines.push(l.to_string()),
            |_| 7,
        );
        assert_eq!((value, lines.len()), (7, 0));
    }

    #[test]
    fn ghost_profile_locks_are_told_apart() {
        let proc_root = temp_dir("proc");
        for (pid, comm) in [(10, "firefox\n"), (11, "GeckoMain\n"), (12, "sshd\n")] {
            fs::create_dir_all(proc_root.join(pid.to_string())).unwrap();
            fs::write(proc_root.join(pid.to_string()).join("comm"), comm).unwrap();
        }
        fs::create_dir_all(proc_root.join("13")).unwrap();
        let state = |target: &str| unix_lock_state(target, &proc_root);
        assert_eq!(state("127.0.1.1:+10"), UnixLock::Held);
        assert_eq!(state("127.0.1.1:+11"), UnixLock::Held);
        // After a reboot the pid belongs to another program.
        assert_eq!(state("127.0.1.1:+12"), UnixLock::Ghost);
        // Unreadable name: assume Gecko.
        assert_eq!(state("127.0.1.1:+13"), UnixLock::Held);
        assert_eq!(state("127.0.1.1:+99"), UnixLock::Dead);
        assert_eq!(state("garbage"), UnixLock::Dead);
        // Without /proc nothing can be told: keep the lock.
        assert_eq!(
            unix_lock_state("1:+12", &proc_root.join("none")),
            UnixLock::Held
        );
        let _ = fs::remove_dir_all(&proc_root);
    }

    #[cfg(unix)]
    #[test]
    fn a_ghost_lock_is_removed() {
        let profile = temp_dir("ghost");
        // pid 1 (init/systemd) is alive and never Gecko.
        std::os::unix::fs::symlink("127.0.1.1:+1", profile.join("lock")).unwrap();
        let init = fs::read_to_string("/proc/1/comm").unwrap_or_default();
        if Path::new("/proc/1").is_dir() && !init.is_empty() && !init.contains("fox") {
            assert!(!profile_locked(&profile));
            assert!(fs::symlink_metadata(profile.join("lock")).is_err());
        }
        let _ = fs::remove_dir_all(&profile);
    }

    /// Gecko holds `parent.lock` open without sharing deletion while it
    /// runs; after a crash the file stays but nothing holds it.
    #[cfg(windows)]
    #[test]
    fn a_held_windows_lock_means_running_and_a_stale_one_is_cleared() {
        use std::os::windows::fs::OpenOptionsExt;
        let profile = temp_dir("winlock");
        let lock = profile.join("parent.lock");
        let held = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .share_mode(0)
            .open(&lock)
            .unwrap();
        assert!(profile_locked(&profile), "a running Gecko holds it");
        assert!(lock.exists(), "never deleted while held");
        drop(held);
        assert!(!profile_locked(&profile), "a crash leaves it unheld");
        assert!(!lock.exists(), "the stale lock is cleared");
        assert!(!profile_locked(&profile), "no lock at all");
        let _ = fs::remove_dir_all(&profile);
    }

    #[test]
    fn running_from_inside_a_zip_is_explained() {
        let base = env::temp_dir().join(format!("ox-zip-{}", std::process::id()));
        let inside = base
            .join("Temp1_OxideFox-v0.6.1-windows-x64.zip")
            .join("OxideFox-v0.6.1-windows-x64");
        fs::create_dir_all(&inside).unwrap();
        let err = check_not_in_zip(&inside).unwrap_err();
        assert!(err.contains("inside the .zip"));
        // Extracted next to its engine, even under such a name: fine.
        fs::create_dir_all(inside.join("gecko")).unwrap();
        assert!(check_not_in_zip(&inside).is_ok());
        assert!(check_not_in_zip(&base).is_ok());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn bundled_engine_comes_first_and_is_detected_by_its_marker() {
        let dir = temp_dir("bundled");
        let gecko = dir.join("gecko");
        fs::create_dir_all(&gecko).unwrap();
        fs::write(gecko.join(gecko_exe_name()), "").unwrap();
        let candidates = engine_candidates(Some(&dir), &|_| None);
        assert_eq!(candidates[0], gecko.join(gecko_exe_name()));
        assert!(!Engine::at(candidates[0].clone()).bundled);
        fs::write(gecko.join(ENGINE_MARKER), "{}").unwrap();
        let engine = find_engine(Some(&candidates[0])).unwrap();
        assert!(engine.bundled);
        assert!(!needs_rdp(AddonMode::Auto, &engine));
        assert!(needs_rdp(AddonMode::Rdp, &engine));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn installed_firefox_needs_rdp_unless_told_otherwise() {
        let engine = Engine {
            path: PathBuf::from("firefox"),
            bundled: false,
        };
        assert!(needs_rdp(AddonMode::Auto, &engine));
        assert!(!needs_rdp(AddonMode::Profile, &engine));
    }

    #[test]
    fn gecko_starts_without_the_crash_reporter() {
        assert!(gecko_env().contains(&("MOZ_CRASHREPORTER_DISABLE", "1")));
    }

    #[test]
    fn gecko_args_use_a_bare_rdp_port() {
        let args = gecko_args(Path::new("/p"), Some(9478), &["--headless".to_string()]);
        let tail: Vec<&str> = args
            .iter()
            .map(String::as_str)
            .skip_while(|a| *a != "--profile")
            .collect();
        assert_eq!(
            tail,
            [
                "--profile",
                "/p",
                "--start-debugger-server",
                "9478",
                "--headless"
            ]
        );
        assert!(!gecko_args(Path::new("/p"), None, &[])
            .contains(&"--start-debugger-server".to_string()));
    }

    #[test]
    fn missing_engine_is_a_clear_error() {
        let err = find_engine(Some(Path::new("/definitely/not/firefox"))).unwrap_err();
        assert!(err.contains("no Gecko binary"));
    }

    #[test]
    fn profile_dir_follows_platform_conventions() {
        let env = |name: &str| match name {
            "LOCALAPPDATA" => Some("C:\\Users\\a\\AppData\\Local".to_string()),
            "HOME" => Some("/home/a".to_string()),
            _ => None,
        };
        let dir = default_profile_dir(&env);
        if cfg!(windows) {
            assert!(dir.ends_with("OxideFox\\profile"));
        } else if cfg!(target_os = "macos") {
            assert_eq!(
                dir,
                PathBuf::from("/home/a/Library/Application Support/OxideFox/profile")
            );
        } else {
            assert_eq!(dir, PathBuf::from("/home/a/.local/share/oxidefox/profile"));
        }
    }

    #[test]
    fn a_busy_daemon_port_moves_to_the_next_free_one() {
        // A foreign program holds the preferred port and never answers.
        let squatter = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let busy = squatter.local_addr().unwrap().port();
        match pick_daemon_port(busy) {
            Some((port, running)) => {
                assert!(port > busy, "the busy port is skipped");
                assert!(!running, "a squatter is not an OxideFox daemon");
            }
            None => panic!("a free port follows {busy}"),
        }
    }

    #[test]
    fn the_debugger_port_skips_busy_ports_and_the_daemon() {
        let squatter = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let busy = squatter.local_addr().unwrap().port();
        let next = busy.checked_add(1).unwrap();
        let picked = pick_free_port(busy, next).unwrap();
        assert!(picked > next, "skips the busy port and the daemon's");
    }

    #[test]
    fn oxidefox_home_and_portable_mode_move_the_data() {
        let env = |name: &str| match name {
            "OXIDEFOX_HOME" => Some("/mnt/usb/OxideFox-data".to_string()),
            "HOME" => Some("/home/a".to_string()),
            _ => None,
        };
        assert_eq!(
            default_profile_dir(&env),
            PathBuf::from("/mnt/usb/OxideFox-data/profile")
        );
        let install =
            std::env::temp_dir().join(format!("oxidefox-portable-{}", std::process::id()));
        fs::create_dir_all(&install).unwrap();
        assert_eq!(portable_root_in(&install), None);
        fs::write(install.join(PORTABLE_MARKER), "").unwrap();
        assert_eq!(portable_root_in(&install), Some(install.join("data")));
        let _ = fs::remove_dir_all(&install);
    }

    #[test]
    fn extra_profiles_live_under_users() {
        let env = |name: &str| match name {
            "LOCALAPPDATA" => Some("C:\\L".to_string()),
            "HOME" => Some("/home/a".to_string()),
            "OXIDEFOX_USER" => Some("Travail".to_string()),
            _ => None,
        };
        let dir = default_profile_dir(&env);
        assert!(dir.ends_with(Path::new("users").join("Travail").join("profile")));
        assert_eq!(
            data_dir(&env),
            data_root(&env).join("users").join("Travail")
        );
        assert_eq!(shared_dir(&data_dir(&env)), data_root(&env));
        assert_eq!(shared_dir(&data_root(&env)), data_root(&env));
        let bad = |name: &str| (name == "OXIDEFOX_USER").then(|| "../x".to_string());
        assert_eq!(default_profile_dir(&bad), data_root(&bad).join("profile"));
    }

    #[test]
    fn user_names_and_the_user_flag() {
        assert!(valid_user_name("Travail") && valid_user_name("école_2"));
        assert!(!valid_user_name("") && !valid_user_name("a b") && !valid_user_name("../x"));
        assert!(!valid_user_name("Default") && !valid_user_name(&"x".repeat(33)));
        let mut args: Vec<String> = ["--user", "Perso", "https://a.b"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(take_user_flag(&mut args).unwrap(), Some("Perso".into()));
        assert_eq!(args, ["https://a.b"]);
        let mut args = vec!["launch".to_string(), "--user=Pro".to_string()];
        assert_eq!(take_user_flag(&mut args).unwrap(), Some("Pro".into()));
        assert_eq!(args, ["launch"]);
        let mut args = vec!["--".to_string(), "--user".to_string(), "x".to_string()];
        assert_eq!(take_user_flag(&mut args).unwrap(), None);
        assert!(take_user_flag(&mut vec!["--user".to_string()]).is_err());
        assert!(take_user_flag(&mut vec!["--user=a/b".to_string()]).is_err());
    }

    #[test]
    fn in_process_daemon_answers_pings() {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        assert!(!daemon_answers(port));
        let _daemon = serve_in_background(port, None, None, None, None, None).unwrap();
        assert!(daemon_answers(port));
    }
}
