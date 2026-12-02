//! `m13` — Git-repo-bound tab workspaces, local dev-server port radar
//! (3000/5173/8080), and cookie isolation.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct GitRepoWorkspaces;

impl_handler!(
    GitRepoWorkspaces,
    id = "m13",
    name = "Git Repo Workspaces",
    summary = "Group tabs by Git repo with a local dev-server port radar and per-workspace cookie isolation.",
    shortcut = "Alt+W",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m13_git_repo_workspaces.rs",
        "browser-ui/src/capabilities/m13-git-repo-workspaces/index.mjs",
        "docs/specs/m13.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("radar_ports", Json::Array(vec![Json::Number(3000.0), Json::Number(5173.0), Json::Number(8080.0)])),
            ("isolated", Json::Bool(true)),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = GitRepoWorkspaces;
        assert_eq!(cap.id(), "m13");
    }

    #[test]
    fn sample_radars_standard_ports() {
        let cap = GitRepoWorkspaces;
        let out = cap.execute_sample(&Json::Null);
        let ports = out.get("radar_ports").unwrap();
        assert!(matches!(ports, Json::Array(a) if a.len() == 3));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = GitRepoWorkspaces;
        assert!(cap.target_files().iter().any(|f| f.contains("m13")));
    }
}
