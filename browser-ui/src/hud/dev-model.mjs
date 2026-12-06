/**
 * dev-model.mjs
 *
 * Pure rules behind the HUD's developer context, unit-tested in Node. The
 * data comes from the launcher's read-only host methods:
 *
 * - `browser.dev.docker` → `{ available, containers: [{ id, name, image,
 *   status, ports: [{ host, container, proto }] }], message }`
 * - `browser.dev.git {path}` → `{ path, repo, branch, upstream, ahead,
 *   behind, changed, untracked, conflicts, files, message }`
 *
 * Docker's published ports join the m13 server radar, so a database or an
 * app started with `docker compose up` shows up next to `npm run dev`.
 */

/**
 * HUD commands that are not in the m11 registry (which stays at its 24
 * commands), shown in the command bar after them. Same shape as an m11
 * command.
 * @type {readonly { id: string, title: string, category: string, action: { type: string } }[]}
 */
export const HUD_COMMANDS = Object.freeze(
  [
    ["docker-containers", "Docker Containers", "power"],
    ["open-in-tor", "Open in Tor Browser", "browser"],
    ["duplicate-tab", "Duplicate Tab", "browser"],
    ["close-duplicate-tabs", "Close Duplicate Tabs", "browser"],
    ["open-help", "Open Help", "browser"],
  ].map(([id, title, category]) => Object.freeze({ id, title, category, action: Object.freeze({ type: "hud" }) })),
);

/**
 * Host ports published by running containers, without duplicates, valid
 * TCP ports only.
 * @param {{ containers?: Array<{ ports?: Array<{ host?: number, proto?: string }> }> } | null | undefined} docker
 * @returns {number[]}
 */
export function dockerPorts(docker) {
  const seen = [];
  for (const c of docker?.containers ?? []) {
    for (const p of c?.ports ?? []) {
      const port = Number(p?.host);
      if (Number.isInteger(port) && port > 0 && port < 65536 && (p?.proto ?? "tcp") === "tcp" && !seen.includes(port)) seen.push(port);
    }
  }
  return seen;
}

/**
 * The radar's port list: the usual dev ports, then Docker's published ones,
 * capped at `max` (m13's limit).
 * @param {readonly number[]} base
 * @param {object | null | undefined} docker
 * @param {number} max
 * @returns {number[]}
 */
export function radarPorts(base, docker, max) {
  const ports = [...base];
  for (const p of dockerPorts(docker)) if (!ports.includes(p)) ports.push(p);
  return ports.slice(0, Math.max(0, max));
}

/**
 * One line per container, e.g. `db · postgres:16 · Up 2 minutes · :5432`.
 * @param {object | null | undefined} docker
 * @returns {string[]}
 */
export function dockerLines(docker) {
  return (docker?.containers ?? []).map((c) => {
    const ports = (c.ports ?? []).map((p) => `:${p.host}${p.proto === "udp" ? "/udp" : ""}`);
    return [c.name || c.id, c.image, c.status, ports.join(" ")].filter(Boolean).join(" · ");
  });
}

/**
 * A one-line summary for a toast: how many containers run and where, or why
 * Docker could not be read.
 * @param {object | null | undefined} docker
 * @returns {string}
 */
export function dockerSummary(docker) {
  if (!docker) return "Docker state unavailable (is OxideFox started by its launcher?)";
  if (docker.available === false) return docker.message || "Docker is not running.";
  const list = docker.containers ?? [];
  if (list.length === 0) return "Docker: no running container.";
  const lines = dockerLines(docker);
  const shown = lines.slice(0, 3).join(" — ");
  return `Docker: ${list.length} running — ${shown}${lines.length > 3 ? " — …" : ""}`;
}

/**
 * A one-line Git summary, e.g. `main · 2 ahead · 3 changed · 1 untracked`.
 * @param {object | null | undefined} git
 * @returns {string}
 */
export function gitSummary(git) {
  if (!git) return "Git state unavailable";
  if (git.repo === false) return git.message || "Not a Git repository.";
  const parts = [git.branch ?? "(unknown)"];
  if (!git.upstream) parts.push("no upstream");
  if (git.ahead) parts.push(`${git.ahead} ahead`);
  if (git.behind) parts.push(`${git.behind} behind`);
  if (git.changed) parts.push(`${git.changed} changed`);
  if (git.untracked) parts.push(`${git.untracked} untracked`);
  if (git.conflicts) parts.push(`${git.conflicts} in conflict`);
  if (!git.changed && !git.untracked && !git.conflicts) parts.push("clean");
  return parts.join(" · ");
}
