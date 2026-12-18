// @ts-check
/**
 * slot-registry.mjs
 *
 * The UI-side counterpart of the Rust `CapabilityRegistry`. It imports the 15
 * capability modules, validates their shape, and exposes a single registry the
 * HUD, the workbench, and the tests all consume.
 *
 * Slot boundaries are strict: a slot owns exactly the files it declares in
 * `targetFiles`. `scripts/check-slot-boundaries.mjs` keeps the Rust, UI, and
 * spec sets aligned with the declarations here.
 */

import m01 from "../capabilities/m01-element-stealer/index.mjs";
import m02 from "../capabilities/m02-skill-extractor/index.mjs";
import m03 from "../capabilities/m03-console-error-pipe/index.mjs";
import m04 from "../capabilities/m04-onion-skin-split/index.mjs";
import m05 from "../capabilities/m05-visual-vibe-tweaker/index.mjs";
import m06 from "../capabilities/m06-responsive-sync-wall/index.mjs";
import m07 from "../capabilities/m07-webgl-shader-radar/index.mjs";
import m08 from "../capabilities/m08-network-to-code/index.mjs";
import m09 from "../capabilities/m09-skills-prompt-vault/index.mjs";
import m10 from "../capabilities/m10-agent-tab-pilot/index.mjs";
import m11 from "../capabilities/m11-raycast-command-bar/index.mjs";
import m12 from "../capabilities/m12-anti-slop-xray/index.mjs";
import m13 from "../capabilities/m13-git-repo-workspaces/index.mjs";
import m14 from "../capabilities/m14-dev-test-armory/index.mjs";
import m15 from "../capabilities/m15-vertical-zen-chrome/index.mjs";

const CANONICAL_IDS = [
  "m01", "m02", "m03", "m04", "m05", "m06", "m07", "m08", "m09", "m10",
  "m11", "m12", "m13", "m14", "m15",
];

/**
 * Validate that a capability module has the required shape.
 * @param {object} capability
 * @returns {boolean}
 */
export function isValidCapability(capability) {
  return Boolean(
    capability &&
      typeof capability.id === "string" &&
      typeof capability.name === "string" &&
      typeof capability.summary === "string" &&
      typeof capability.keyboardShortcut === "string" &&
      Array.isArray(capability.targetFiles) &&
      typeof capability.ping === "function" &&
      typeof capability.describe === "function" &&
      typeof capability.executeSample === "function"
  );
}

/**
 * Build the UI capability registry from the 15 imported modules.
 * @returns {Map<string, object>}
 */
export function buildRegistry() {
  const modules = [m01, m02, m03, m04, m05, m06, m07, m08, m09, m10, m11, m12, m13, m14, m15];
  const registry = new Map();
  for (const module of modules) {
    if (!isValidCapability(module)) {
      throw new Error(`invalid capability module: ${module?.id ?? "<unknown>"}`);
    }
    if (registry.has(module.id)) {
      throw new Error(`duplicate capability id: ${module.id}`);
    }
    registry.set(module.id, module);
  }
  return registry;
}

/** Shared, ready-to-use UI registry. */
export const registry = buildRegistry();

/** All canonical slot IDs, in order. */
export const slotIds = [...registry.keys()];

/**
 * Look up a capability by ID.
 * @param {string} id
 * @returns {object | undefined}
 */
export function getCapability(id) {
  return registry.get(id);
}

/**
 * Describe every capability, in canonical order.
 * @returns {object[]}
 */
export function describeAll() {
  return CANONICAL_IDS.map((id) => registry.get(id).describe());
}
