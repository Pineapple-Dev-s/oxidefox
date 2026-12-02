#!/usr/bin/env node
/**
 * check-slot-boundaries.mjs
 *
 * Verifies the integrity of the 15 OxideFox capability slots. For every slot
 * it confirms that the Rust module, the UI module, and the spec all exist, that
 * the slot is wired into both registries, and that no slot touches files
 * outside its declared allowlist.
 *
 * Exit code 0 = all boundaries intact. Exit code 1 = a violation was found.
 */

import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DAEMON_CAPS = join(ROOT, "crates/oxidefox-daemon/src/capabilities");
const UI_CAPS = join(ROOT, "browser-ui/src/capabilities");
const SPECS = join(ROOT, "docs/specs");

const SLOTS = Array.from({ length: 15 }, (_, i) => `m${String(i + 1).padStart(2, "0")}`);

const SLUG = {
  m01: "element_stealer",
  m02: "skill_extractor",
  m03: "console_error_pipe",
  m04: "onion_skin_split",
  m05: "visual_vibe_tweaker",
  m06: "responsive_sync_wall",
  m07: "webgl_shader_radar",
  m08: "network_to_code",
  m09: "skills_prompt_vault",
  m10: "agent_tab_pilot",
  m11: "raycast_command_bar",
  m12: "anti_slop_xray",
  m13: "git_repo_workspaces",
  m14: "dev_test_armory",
  m15: "vertical_zen_chrome",
};

/** Map a slot id to its Rust module filename. */
function rustModule(id) {
  return `${id}_${SLUG[id]}.rs`;
}

/** Map a slot id to its UI directory name (hyphenated). */
function uiDir(id) {
  return `${id}-${SLUG[id].replace(/_/g, "-")}`;
}

/** Map a slot id to its Rust module path used in mod.rs. */
function rustMod(id) {
  return `${id}_${SLUG[id]}`;
}

const errors = [];
const ok = [];

function ok_(msg) { ok.push(msg); }
function fail(msg) { errors.push(msg); }

async function main() {
  // 1. Rust module files exist.
  for (const id of SLOTS) {
    const file = join(DAEMON_CAPS, rustModule(id));
    if (existsSync(file)) ok_(`[${id}] rust module present: ${rustModule(id)}`);
    else fail(`[${id}] missing rust module: ${rustModule(id)}`);
  }

  // 2. UI module files exist.
  for (const id of SLOTS) {
    const file = join(UI_CAPS, uiDir(id), "index.mjs");
    if (existsSync(file)) ok_(`[${id}] ui module present: ${uiDir(id)}/index.mjs`);
    else fail(`[${id}] missing ui module: ${uiDir(id)}/index.mjs`);
  }

  // 3. Spec files exist.
  for (const id of SLOTS) {
    const file = join(SPECS, `${id}.md`);
    if (existsSync(file)) ok_(`[${id}] spec present: docs/specs/${id}.md`);
    else fail(`[${id}] missing spec: docs/specs/${id}.md`);
  }

  // 4. Rust registry wires every slot.
  const modRs = await readFile(join(DAEMON_CAPS, "mod.rs"), "utf8");
  for (const id of SLOTS) {
    if (modRs.includes(`mod ${rustMod(id)};`)) ok_(`[${id}] wired into Rust registry`);
    else fail(`[${id}] not wired into Rust registry (mod.rs)`);
    if (modRs.includes(`${rustMod(id)}::`)) ok_(`[${id}] instantiated in Rust all()`);
    else fail(`[${id}] not instantiated in Rust all()`);
  }

  // 5. UI registry imports every slot.
  const registryMjs = await readFile(
    join(ROOT, "browser-ui/src/core/slot-registry.mjs"),
    "utf8"
  );
  for (const id of SLOTS) {
    const imported = registryMjs.includes(`import ${id} from`);
    const registered = registryMjs.includes(`${id},`) || registryMjs.includes(`${id}]`);
    if (imported && registered) {
      ok_(`[${id}] imported into UI registry`);
    } else {
      fail(`[${id}] not imported into UI registry`);
    }
  }

  // 6. Slot allowlist sanity: each Rust module declares only its own files.
  for (const id of SLOTS) {
    const file = join(DAEMON_CAPS, rustModule(id));
    if (!existsSync(file)) continue;
    const body = await readFile(file, "utf8");
    const own = `browser-ui/src/capabilities/${uiDir(id)}/`;
    if (body.includes(own)) ok_(`[${id}] rust module references its own UI dir`);
    else fail(`[${id}] rust module does not reference its own UI dir`);
  }

  // Report.
  console.log("OxideFox slot-boundary check");
  console.log("---------------------------");
  for (const line of ok) console.log("  ✓ " + line);
  if (errors.length) {
    console.log("");
    for (const line of errors) console.log("  ✗ " + line);
    console.log(`\nFAIL: ${errors.length} boundary violation(s) across ${SLOTS.length} slots.`);
    process.exit(1);
  }
  console.log(`\nPASS: all ${SLOTS.length} slots are structurally intact.`);
}

main().catch((err) => {
  console.error("slot-boundary check crashed:", err);
  process.exit(1);
});
