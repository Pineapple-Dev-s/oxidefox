// @ts-check
/**
 * power-model.mjs — battery mode: what changes while the computer runs on
 * battery (or with Windows' Battery saver on), when the user turned it on.
 *
 * The power state comes from the launcher (`browser.power.get`): a web
 * extension cannot read it. Unknown (no launcher, a desktop, macOS) changes
 * nothing.
 */

/** storage.local key of the setting. */
export const BATTERY_KEY = "oxidefox:battery-mode";
/** The choices in Settings; off is the default (it puts tabs to sleep). */
export const BATTERY_MODES = Object.freeze(["off", "on"]);
/** On battery, a background tab unused this long sleeps. */
export const BATTERY_SLEEP_MINUTES = 15;
/** How often the power state is asked. */
export const POWER_CHECK_MS = 120_000;

/**
 * The stored setting made safe.
 * @param {unknown} value
 * @returns {"off" | "on"}
 */
export function batteryMode(value) {
  return value === "on" ? "on" : "off";
}

/**
 * Whether the power state calls for saving energy.
 * @param {{ known?: boolean, onBattery?: boolean, saver?: boolean } | null | undefined} power
 * @returns {boolean}
 */
export function onBatteryPower(power) {
  return Boolean(power?.known && (power.onBattery || power.saver));
}

/**
 * What the HUD does now: the tab-sleep delay in minutes (0 = never) and
 * whether page watches wait for the mains.
 * @param {{ known?: boolean, onBattery?: boolean, saver?: boolean } | null | undefined} power
 * @param {"off" | "on"} mode
 * @param {number} sleepAfter the user's own `tab_sleep`, in minutes (0 = off)
 * @returns {{ sleepMinutes: number, pauseWatches: boolean, saving: boolean }}
 */
export function batteryPlan(power, mode, sleepAfter) {
  const own = Number(sleepAfter) > 0 ? Number(sleepAfter) : 0;
  if (mode !== "on" || !onBatteryPower(power)) return { sleepMinutes: own, pauseWatches: false, saving: false };
  return { sleepMinutes: own ? Math.min(own, BATTERY_SLEEP_MINUTES) : BATTERY_SLEEP_MINUTES, pauseWatches: true, saving: true };
}
