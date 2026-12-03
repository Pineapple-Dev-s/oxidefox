//! # oxidefox-cli (library)
//!
//! The pieces shared by the `oxidefox` command-line tool and the
//! `oxidefox-browser` desktop entry point:
//!
//! - [`profile`] — writes the hardened Gecko profile.
//! - [`rdp`] — a std-only Firefox Remote Debugging Protocol client.
//! - [`launch`] — finds the engine and runs the whole browser.

pub mod launch;
pub mod profile;
pub mod rdp;
