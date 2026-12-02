/**
 * m13 — Git Repo Workspaces.
 *
 * Git-repo-bound tab workspaces, a local dev-server port radar
 * (3000 / 5173 / 8080), and per-workspace cookie isolation.
 */

const RADAR_PORTS = [3000, 5173, 8080];

/**
 * Build a workspace grouping for a repo with a port radar snapshot.
 * @param {{ repo?: string, livePorts?: number[] }} [params]
 * @returns {object}
 */
function buildWorkspace(params = {}) {
  const repo = params.repo ?? "oxidefox";
  const livePorts = params.livePorts ?? RADAR_PORTS;
  return {
    repo,
    radarPorts: RADAR_PORTS,
    livePorts,
    isolated: true,
    workspaces: livePorts.map((port) => ({ port, bound: true, repo })),
  };
}

export default {
  id: "m13",
  name: "Git Repo Workspaces",
  summary: "Group tabs by Git repo with a local dev-server port radar and per-workspace cookie isolation.",
  keyboardShortcut: "Alt+W",
  targetFiles: [
    "browser-ui/src/capabilities/m13-git-repo-workspaces/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m13_git_repo_workspaces.rs",
    "docs/specs/m13.md",
  ],

  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
    };
  },

  executeSample(params = {}) {
    return buildWorkspace(params);
  },
};
