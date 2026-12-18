# Contributing to OxideFox

*En français : [docs/CONTRIBUER.fr.md](docs/CONTRIBUER.fr.md).*

OxideFox is built for **humans and an agent swarm, in parallel**. The design
goal is that anyone — person or agent — can ship real work on a capability
slot without ever colliding with another contributor. This document explains
how.

## The Zero-Conflict Slot Model

OxideFox ships **15 capability slots** (`m01`–`m15`). Each slot owns a strict,
non-overlapping set of files on the Rust side, the UI side, and in `docs/specs/`.

```
crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs   ← Rust
browser-ui/src/capabilities/m01-element-stealer/index.mjs          ← UI
docs/specs/m01.md                                                  ← spec
```

The rule is simple:

> **Touch only the files your slot declares.** Do not edit another slot's
> Rust module, UI module, or spec. Do not edit shared core files
> (`slot-registry.mjs`, `CapabilityRegistry`, `lib.rs`) without a proposal.

CI enforces this with `scripts/check-slot-boundaries.mjs`. A PR that breaks a
boundary fails verification.

## Reporting a problem

- A site, a sign-in or memory use got worse, or works in Firefox but not in
  OxideFox: the [regression form](.github/ISSUE_TEMPLATE/regression.yml)
  (it asks for `oxidefox version --json`, the protection and memory levels,
  and whether a private window or pausing uBlock Origin changes anything).
- Anything else: the [bug report](.github/ISSUE_TEMPLATE/bug_report.yml).
- A security issue: privately, as [SECURITY.md](SECURITY.md) explains.

## New contributor flow (5 minutes)

1. Pick an unclaimed slot from the table in the [README](README.md), or open a
   [capability proposal](.github/ISSUE_TEMPLATE/capability_proposal.yml).
2. Claim it in the matching issue (`[m01]` … `[m15]`).
3. Work only inside your slot's **Allowed Files**.
4. Run `bash scripts/verify.sh`. It must be green. It includes
   `node scripts/lint-js.mjs` (JSDoc on every export, no `eval`, no
   `innerHTML` in the browser UI, no `console.log`, no trailing spaces).
   CI also type-checks, from the JSDoc, every file that starts with
   `// @ts-check` (all HUD models must): locally,
   `npx -y typescript@5.9.3 tsc -p browser-ui/jsconfig.json`.
5. Open a PR referencing your issue with `Closes #<number>`.

## Coexisting with AI agents

Agents work on the same slots using the same contracts. To avoid churn:

- Claim the slot in the issue before starting.
- Keep `execute_sample` deterministic and offline.
- Do not introduce external dependencies. Rust crates use `std` only; UI code
  uses `node --test` with no `npm install`.
- The oldest supported Rust is the `rust-version` in `Cargo.toml` (1.82,
  checked in CI). OxideFox ships binaries, so it is raised when a newer
  standard-library call is worth it, never above the Rust of Debian stable.

## Development environment

```bash
# Rust (zero network, < 1s):
cargo test --workspace --offline

# JS / UI (zero network, < 1s):
node --test browser-ui/tests/*.test.mjs

# Everything, the same command CI runs:
bash scripts/verify.sh

# Mutation testing of one module against its tests (a survivor is a line
# no test checks):
node scripts/mutate.mjs browser-ui/src/hud/guard-model.mjs browser-ui/tests/guard.test.mjs
```

No `npm install` is required. No `crates.io` access is required.

**Every CI job stays under two minutes** (issue #2). Keep it so when you add
a check: split it rather than make one job longer. What already does:

- `cargo build --profile ci` (in `Cargo.toml`: the release profile without
  LTO, 16 codegen units, about 20 s instead of a minute) builds the package
  the checks run on; releases and the reproducible-build check keep
  `--release`. The Windows job smoke-tests a debug build.
- `scripts/package-browser.py --engine-cache DIR` keeps the prepared engine
  (CI caches it a week) and `--no-archive` skips the zip that checks do not
  need.
- `scripts/browser-e2e.mjs --tour-part a|b|c|d` runs a quarter of the
  screenshot tour, `--parallel-load` opens the memory sites together,
  `--trim-wait S` sets how long the Windows trimmer gets, and
  `--site-shard i/n` checks one share of the popular sites.
- `scripts/mutate-all.sh` runs the mutation testing of every module;
  `scripts/repro-check.sh --copy a|b DIR` then `--compare A B` makes the two
  reproducible builds on two runners.

## The memory lab

`.github/workflows/memory-lab.yml` measures OxideFox against Brave on the
same Windows runner. It runs on every pull request that touches the
memory prefs, the lab scripts or the Windows trimmer, and by hand from
Actions › Memory lab › Run workflow. It stays within five minutes
(issue #2). What each round found is in `docs/MEMORY-LAB.md`.

**Add a row** (one lever = one row): copy a row of
`scripts/lab-rows.json` (both the `warm` job, which uses the row's two
profiles once, and the `measure` job, which measures it three times, read
that list) and give it a new `id`:

```json
{ "id": "windows-saver-20-mylever", "os": "windows", "name": "saver, 20 sites, my lever", "workload": "mixed20", "args": "--pref foo.bar=0", "admin": "", "against": "Brave" }
```

- `workload`: `six` (six sites), `mixed20` (twenty) or `browse` (links
  followed in six tabs).
- `args`: the lever, as `scripts/browser-e2e.mjs` options placed first (so
  they win). `admin`: an administrator's policies JSON (another blocker,
  for example). A row with either is a **lever**; a row with neither is a
  **shipped** baseline.
- `against`: the browser measured beside OxideFox, `Brave` by default;
  `Edge`, `Chrome` or `Firefox` (already on GitHub's Windows runner, each
  with its own defaults). `"manual": true` keeps a row out of the usual
  run: it runs only from Actions › Memory lab › Run workflow with *more
  browsers* ticked (the Edge, Chrome and Firefox rows, T03). *only* runs
  just the rows whose id contains a word (`firefox`), manual or not, to
  measure one browser again without the rest.
- Remove the row once its verdict is written in `docs/MEMORY-LAB.md`: rows
  cost runner time.

**Read the result**, in the summary job's annotations:

| Annotation | What it says |
|---|---|
| `lab <id>` | the row's medians, minimum and maximum over its three jobs, OxideFox against Brave, idle CPU, and whether the idle CPU target is met |
| `lab verdict <id>` | for a lever: **gain** only when its highest settled figure is below the lowest of the shipped row of the same workload; overlapping ranges are **no claim** |
| `lab json` | the same figures as numbers; `lab-summary.json` (artifact) has them all |
| `report`, `idle CPU`, `profile`, `modules` | first job of each row: Gecko's memory reports, idle CPU by process and thread, what the main threads run, the system modules loaded and the session's size |

A figure reaches the README, the CHANGELOG or a release note only with a
**gain** verdict (`docs/MEMORY-LAB.md` › The rule for claiming a gain).
Locally, `node scripts/memory-lab.mjs lab.log` summarises a log and
`node scripts/memory-lab.mjs --compare lever.log shipped.log` gives the
verdict.

## Common additions

**A search shortcut (`@alias` in the address bar).** Add
`(name, "@alias", "https://…{searchTerms}")` to `SEARCH_SHORTCUTS` in
`crates/oxidefox-cli/src/personalize/search.rs`, and the same alias (without `@`)
to `KEYWORDS` in `browser-ui/src/hud/start-model.mjs` so the start-page box
understands it. Tests check that both lists match, that aliases are unique,
one plain word, and never hide one of Firefox's own (`@google`, `@tabs`…).
The help page and the guide list them from the catalog. A start-page bang
(`!x`) goes in `BANGS` in the same file, with a parity case in
`browser-ui/tests/parity-cases.mjs` if the Rust side knows it.

**A uBlock Origin list for the Maximum blocker.** Add its id to
`MAX_BLOCKER_LISTS` (or a language to `regional_blocker_lists`) in
`personalize/blocker.rs`. The id must exist in uBlock's `assets.json`: the test keeps
a frozen copy (`UBLOCK_CATALOG`); refresh it from uBlock's repository when a
new list appears. Prefer lists that block (ads, trackers, malware, cookie
notices) over cosmetic ones, and say in the PR what it costs in memory and
which sites you checked.

**A setting.** Add the field to `Config` with its default, a `KeyDoc`, the
fr/en labels and descriptions in `browser-ui/src/hud/settings-model.mjs`,
and a row in the settings table of [docs/USAGE.md](docs/USAGE.md#personalise-it): tests fail until all exist. If the
new value can lower a protection, add it to `config::weakened()`.

**A daemon or launcher method.** Route it (`browser_host.rs` for
`browser.*`), add its row to the method tables of `docs/API.md`, then run
`node scripts/openrpc.mjs` to refresh `docs/openrpc.json`; the docs test
fails while a routed method is undocumented or the OpenRPC file is stale.

**A Gecko preference or enterprise policy.** Gecko ignores a name it does
not know without any error, so every pref in `personalize.rs` (and its
modules in `personalize/`), `profile.rs`
and `engine/prefs/`, and every policy (and each of its settings) in
`engine/policies/policies.json`, is checked against Gecko's source by the
*Gecko prefs and policies* CI job. Run it locally before opening the PR:

```bash
mkdir -p /tmp/gecko
curl -sSfL https://codeload.github.com/mozilla-firefox/firefox/tar.gz/refs/heads/release \
  | tar xz -C /tmp/gecko --strip-components=1 --wildcards --no-anchored \
      --exclude='*/testing/*' --exclude='*/third_party/*' --exclude='*/tests/*' --exclude='*/test/*' \
      '*.js' '*.mjs' '*.cpp' '*.h' '*.yaml' '*.rs' '*.py' '*.inc' '*.idl' 'browser/config/version.txt'
python3 scripts/gecko-prefs.py /tmp/gecko    # "0 unknown" twice, or the names to fix
```

Quote in the PR the Gecko file and line that reads the pref, and what it
costs (memory, a site that breaks).

## Commit & PR guidelines

- Commits are concise and describe *what changed and why*.
- One logical change per PR. A slot-boundary PR that touches one slot is ideal.
- Link the issue you are closing.
- Never merge a PR whose `scripts/verify.sh` is not green.

**Release notes.** The update notice (start page and `oxidefox update
--check`) shows the first bullet points of the GitHub release body, so put
the most useful ones first. When a release fixes a security flaw, say so in
words the notice recognises: "Security fix:" / "Correctif de sécurité :", a
Mozilla advisory id (`MFSA 2026-41`) or a CVE id; the notice then marks it 🔒.
The release body is `.github/release-notes.md` followed by the version's
`CHANGELOG.md` section (`node scripts/release-notes.mjs v0.9.0-preview.1`
prints it), so rename `## Unreleased` to the version before tagging. The
Release workflow only builds a tag whose commit passed CI, and appends the
memory that CI measured on that commit and `docs/KNOWN_ISSUES.md`.

**New engine.** The packager takes Mozilla's latest Firefox, never older
than `packaging/engine-floor.txt`. When Mozilla ships a newer one, the daily
engine watch opens an issue and a pull request `Engine: Gecko <version>`
that raises the floor and adds the CHANGELOG line, and starts CI on it:
merge it when the real-browser jobs are green, then release.

**Versions (PR02).** Tags are SemVer, `vMAJOR.MINOR.PATCH-preview.N`:

| Part | Goes up for | Example |
|---|---|---|
| `MINOR` | a feature release: new features, changed defaults (with the *Rétablir* bullet below), a key of `config.json` renamed or removed (announced one minor release before, like the API) | `v0.14.0-preview.1` → `v0.15.0-preview.1` |
| `PATCH`, or `N` while in preview | fixes only, and engine-only releases (a new Gecko, nothing else: `engine-release.yml` tags it by itself, `scripts/engine-bump.mjs`) | `v0.14.0-preview.1` → `v0.14.0-preview.2` |
| `MAJOR` | 1.0: the end of the preview | `v1.0.0` |

`-preview` stays until the Windows builds are signed and a release has been
checked on a real Windows 11 PC (docs/KNOWN_ISSUES.md). Within a version, an
unknown or old key of `config.json` never stops the browser (it is reported
and ignored), and the daemon API keeps `api_version` 1.x
(docs/API.md › Stability promise).

**Calendar.** Mozilla ships a Firefox release every four weeks, with
security dot releases between. The engine follows that calendar, not ours:
the daily engine watch opens the pull request the day Mozilla publishes, and
an engine-only release goes out once its real-browser jobs are green, aimed
at within three days for a security fix. Feature releases have no date: they
go out when the changelog is worth it and CI is green, not to fill a slot.

**Releasing, step by step:**

1. Bump the version (`Cargo.toml`, `Cargo.lock`, `browser-ui/manifest.json`,
   `docs/openrpc.json`, the AppStream release list), add the version to
   `RELEASE_NOTES` (`browser-ui/src/hud/whats-new-model.mjs`) and
   regenerate `docs/AUTOCRITIQUE.md` for it (tests fail until both carry
   the new version). Leave the packaging manifests (Scoop, winget,
   Chocolatey, AUR, Flatpak) and the workbench's `RELEASED` on the
   **published** release: CI builds AUR and Flatpak from the published
   archive, and the release waits for a green CI.
2. Rename `## Unreleased` in `CHANGELOG.md`; update `docs/KNOWN_ISSUES.md`
   (remove what is fixed, add what users reported).
3. Write the summary in `.github/release-notes.md` from this model, French
   first, then English:

   ```markdown
   **Nouveau dans X.Y — <thème> :**
   - **<Le plus utile>** : <ce que ça change pour vous>.
   - Correctif de sécurité : <si c'en est un>.
   - Une installation existante garde ses réglages : pour adopter les
     nouveaux défauts, cliquez « Rétablir » sur <réglages changés> (ou
     `oxidefox-cli config reset`).
   ```

   The last bullet is required whenever a default changed: existing
   installs never get a new default silently.
4. Push, wait for CI to be green, then tag `vX.Y.Z-preview.N` and push the
   tag.
5. Once the release is published, move the packaging manifests and
   `RELEASED` to it, with the SHA-256 of its archives (the release's
   `SHA256SUMS.txt`, or the `digest` the GitHub API gives for each asset).

## Code of Conduct

By participating you agree to uphold the [Code of Conduct](CODE_OF_CONDUCT.md).
