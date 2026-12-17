// @ts-check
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
import { allBangs, KEYWORDS, parseBang } from "./start-model.mjs";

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
    ["search-with", "Search With… (@keyword or !bang)", "browser"],
    ["copy-page-markdown", "Copy Page as Markdown", "browser"],
    ["read-later", "Read Later (add this tab to the reading list)", "browser"],
    ["open-library", "Open Library (reading list, sessions, bookmarks, extensions)", "browser"],
    ["free-memory", "Free Memory Now (put background tabs to sleep)", "browser"],
    ["fingerprint-check", "What This Page Can Read About You (fingerprint)", "browser"],
    ["page-note", "Note on This Page (shown in the address bar)", "browser"],
    ["a11y-check", "Accessibility Check (names, alt text, keyboard, roles)", "power"],
    ["open-in-editor", "Open in Editor (github.dev, GitLab Web IDE)", "power"],
    ["open-local-clone", "Open Local Clone in VS Code", "power"],
    ["forget-site", "Forget This Site (cookies, storage, cache, history)", "browser"],
    ["page-to-csv", "Table to CSV (the selected or biggest table)", "browser"],
    ["page-vitals", "Page Speed (LCP, CLS, FCP, TTFB)", "power"],
    ["screenshot-full", "Full-Page Screenshot", "browser"],
    ["annotate-screenshot", "Annotate a Screenshot (arrows, text, masks)", "browser"],
    ["view-as-device", "View as Phone or Tablet (its size and identification)", "power"],
    ["remind-tomorrow", "Remind Me Tomorrow (close now, reopen at 9:00)", "browser"],
    ["watch-page", "Watch This Page (notify when it changes)", "browser"],
    ["verify-download", "Verify the Last Download (SHA-256 against the page)", "browser"],
    ["api-sandbox", "API Sandbox (send HTTP requests, no cookies)", "power"],
    ["json-diff", "Compare JSON (differences between two documents)", "power"],
    ["summarize-page", "Summarize This Page (Ollama or another AI on this computer)", "power"],
    ["macros", "Macros (record, play again, Playwright test)", "power"],
    ["form-steps", "Fill This Form Step by Step (from my details, never sent for you)", "power"],
    ["snap-tabs", "Snap Tabs Side by Side (again to put them back)", "power"],
    ["snippets", "Snippets for This Site (your CSS and JavaScript)", "power"],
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

/** Most engines the command bar lists for `?` or a bare `@`. */
export const KEYWORD_LIST_MAX = 40;

/**
 * What the command bar does with a search query instead of matching
 * commands: `?` or a bare `@` (optionally followed by a filter, `@do`)
 * lists the `@` keyword engines and the `!` bangs; `@gh tokio spawn` or
 * `!w Guadeloupe` (bang first or last) searches that engine. Anything else
 * returns null and the command list is shown as usual.
 * @param {string} query
 * @returns {{ kind: "engines", engines: { prefix: "@" | "!", keyword: string, name: string }[] }
 *   | { kind: "search", prefix: "@" | "!", keyword: string, name: string, query: string, url: string }
 *   | null}
 */
export function keywordQuery(query) {
  const text = String(query ?? "").trim();
  const listing = /^(?:\?\s*([\w.-]*)|@([\w.-]*)|!([\w.-]*))$/.exec(text);
  if (listing) {
    const only = text.startsWith("@") ? "@" : text.startsWith("!") ? "!" : null;
    const filter = (listing[1] ?? listing[2] ?? listing[3] ?? "").toLowerCase();
    // Keywords that start with the filter come before names that contain it.
    const rank = ([key, engine]) => (!filter || key.startsWith(filter) ? 0 : engine.name.toLowerCase().includes(filter) ? 1 : 2);
    const pick = (table, prefix) =>
      Object.entries(table)
        .map((entry, i) => ({ entry, i, r: rank(entry) }))
        .filter((x) => x.r < 2)
        .sort((a, b) => a.r - b.r || a.i - b.i)
        .map(({ entry: [keyword, e] }) => ({ prefix, keyword, name: e.name }));
    const engines = [...(only === "!" ? [] : pick(KEYWORDS, "@")), ...(only === "@" ? [] : pick(allBangs(), "!"))];
    return { kind: "engines", engines: engines.slice(0, KEYWORD_LIST_MAX) };
  }
  const found = parseBang(text);
  if (!found || !found.query) return null;
  const keyword = (/^@(\w+)/.exec(text) ?? /^!(\w+)/.exec(text) ?? /!(\w+)$/.exec(text))[1].toLowerCase();
  const prefix = text.startsWith("@") ? "@" : "!";
  const name = (prefix === "@" ? KEYWORDS : allBangs())[keyword].name;
  return { kind: "search", prefix, keyword, name, query: found.query, url: found.url.replace("{q}", encodeURIComponent(found.query)) };
}
