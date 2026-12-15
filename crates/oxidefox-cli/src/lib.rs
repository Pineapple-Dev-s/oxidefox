//! # oxidefox-cli (library)
//!
//! The pieces shared by the `oxidefox` command-line tool and the
//! `oxidefox-browser` desktop entry point:
//!
//! - [`profile`] — writes the hardened Gecko profile.
//! - [`rdp`] — a std-only Firefox Remote Debugging Protocol client.
//! - [`config`] — the user's `config.json`.
//! - [`personalize`] — turns the config into prefs, CSS and policies.
//! - [`launch`] — finds the engine and runs the whole browser.
//! - [`browser_host`] — the `browser.*` settings methods of the daemon.
//! - [`shortcuts`] — Start-menu / application-menu integration.
//! - [`default_browser`] — registers OxideFox as the default browser.
//! - [`backup`] — automatic and manual profile backups.
//! - [`update`] — self-update of the portable release.
//! - [`resilience`] — crash guard (safe mode) and launch-log rotation.
//! - [`firefox_import`] — copies bookmarks, history, passwords and cookies
//!   from an existing Firefox profile.
//! - [`users`] — the separate OxideFox profiles ("Work", "Personal"…).
//! - [`install`] — per-user installation and uninstallation.
//! - [`memory`] — memory used by the running browser.
//! - [`term`] — terminal colours (`NO_COLOR` turns them off).
//! - [`tor`] — hands `.onion` addresses to the official Tor Browser.
//! - [`agent_log`] — the bounded log of AI-agent actions.
//! - [`links`] — on-demand dead-bookmark and extension-update checks.

// Unsafe code only where Windows APIs need it, each place allowed by name
// (the DPAPI calls in `ai`).
#![deny(unsafe_code)]
// No `unwrap()` outside tests: a panicking launcher is a browser that does
// not start. The few `expect`s left state an invariant on built-in data
// (checked by a test), never on a file, a setting or the network.
#![cfg_attr(not(test), deny(clippy::unwrap_used))]

pub mod agent_bridge;
pub mod agent_log;
pub mod ai;
pub mod atomic;
pub mod audit;
pub mod autoconfig;
pub mod backup;
pub mod bookmark_sync;
pub mod browser_host;
pub mod config;
pub mod default_browser;
pub mod dev;
pub mod engine_check;
pub mod firefox_import;
pub mod http_sandbox;
pub mod install;
pub mod launch;
pub mod links;
pub mod memory;
pub mod netcheck;
pub mod personalize;
pub mod policies;
pub mod power;
pub mod profile;
pub mod rdp;
pub mod resilience;
pub mod shortcuts;
pub mod term;
pub mod tor;
pub mod update;
pub mod users;
pub mod working_set;
