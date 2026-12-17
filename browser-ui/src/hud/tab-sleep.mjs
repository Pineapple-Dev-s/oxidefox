// @ts-check
/**
 * tab-sleep.mjs
 *
 * Tab sleep, the awake-tab budget, battery mode and the page loader's
 * registration, out of background.mjs (JS01): the state they share lives
 * here, behind {@link createTabSleep}. The decisions themselves are pure
 * functions of memory-model.mjs and power-model.mjs.
 */

import { pageScriptMatches, sleepCandidates, UNSENT_INPUT_PROBE, sleepMinutes, SLEEP_CHECK_MS, overBudget, awakeLimit } from "./memory-model.mjs";
import { BATTERY_KEY, POWER_CHECK_MS, batteryMode, batteryPlan } from "./power-model.mjs";

/**
 * The tab-sleep part of the background page.
 * @param {any} browser the WebExtension API (or a test fake)
 * @param {{ call: (method: string, params?: unknown) => Promise<any> }} daemon
 * @param {{ timers?: any, now?: () => number }} [deps]
 */
export function createTabSleep(browser, daemon, deps = {}) {
  /** The memory settings handed over through `storage.managed`. */
  async function memorySettings() {
    try {
      const m = (await browser.storage.managed?.get(["memory", "tabSleepMinutes", "sleepExceptions", "awakeTabs"])) ?? {};
      const exceptions = Array.isArray(m.sleepExceptions) ? m.sleepExceptions.filter((h) => typeof h === "string") : [];
      return { memory: m.memory ?? "saver", tabSleepMinutes: m.tabSleepMinutes ?? 0, sleepExceptions: exceptions, awakeTabs: awakeLimit(m.awakeTabs) };
    } catch {
      return { memory: "saver", tabSleepMinutes: 0, sleepExceptions: [], awakeTabs: 0 };
    }
  }

  let pageScript = null;
  /**
   * Register the HUD's page loader for the sites the memory level allows
   * (every site, or only local dev servers in `extreme`).
   * @param {unknown} memory
   * @returns {Promise<string[]>} the match patterns
   */
  async function registerPageScript(memory) {
    const matches = pageScriptMatches(memory);
    if (!browser.contentScripts?.register) return matches;
    await pageScript?.unregister?.().catch?.(() => {});
    pageScript = await browser.contentScripts.register({
      matches,
      js: [{ file: "/src/hud/content-loader.js" }],
      runAt: "document_idle",
      allFrames: false,
    });
    return matches;
  }

  let sleepAfter = 0;
  let sleepExceptions = [];
  let awakeBudget = 0;
  /** Battery mode: the setting, and what it asks for right now. */
  /** @type {"off" | "on"} */
  let batterySetting = "off";
  /** @type {any} the power check, armed only while battery mode is on */
  let powerTimer = null;
  /** Arm or stop the power check to match the battery-mode setting. */
  function armPowerCheck() {
    const timers = deps.timers ?? globalThis;
    if (batterySetting === "on" && powerTimer === null) {
      powerTimer = timers.setInterval?.(() => checkPower().catch(() => null), POWER_CHECK_MS) ?? null;
    } else if (batterySetting !== "on" && powerTimer !== null) {
      timers.clearInterval?.(powerTimer);
      powerTimer = null;
    }
  }
  let lastPower = null;
  let sleepTimer = null;
  /** What battery mode asks for right now (follows `tab_sleep` live). */
  const batteryNow = () => batteryPlan(lastPower, batterySetting, sleepAfter);

  /**
   * Ask the launcher whether the computer runs on battery and apply battery
   * mode (nothing changes when it is off or the state is unknown).
   * @returns {Promise<{ sleepMinutes: number, pauseWatches: boolean, saving: boolean }>}
   */
  async function checkPower() {
    lastPower = batterySetting === "on" ? ((await daemon.call("browser.power.get").catch(() => null))?.result ?? null) : null;
    ensureSleepTimer();
    return batteryNow();
  }

  /** The tab-sleep check runs while anything may put a tab to sleep. */
  function ensureSleepTimer() {
    const timers = deps.timers ?? globalThis;
    const needed = Boolean(sleepAfter || awakeBudget || batteryNow().sleepMinutes);
    if (needed && !sleepTimer) sleepTimer = timers.setInterval?.(() => sleepTabs().catch(() => []), SLEEP_CHECK_MS) ?? true;
  }

  /**
   * Load the battery-mode setting, follow its changes and check the power
   * state every two minutes while it is on.
   * @returns {Promise<"off" | "on">}
   */
  async function loadBatteryMode() {
    const got = await browser.storage?.local?.get?.(BATTERY_KEY)?.catch?.(() => ({}));
    batterySetting = batteryMode(got?.[BATTERY_KEY]);
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area !== "local" || !changes?.[BATTERY_KEY]) return;
      batterySetting = batteryMode(changes[BATTERY_KEY].newValue);
      checkPower().catch(() => null);
      armPowerCheck();
    });
    await checkPower().catch(() => null);
    // No wake-up at all while battery mode is off (the default).
    armPowerCheck();
    return batterySetting;
  }
  /**
   * Put to sleep the tabs unused for the `tab_sleep` delay and, past the
   * `awake_tabs` budget, the least recently used ones; never a tab holding
   * unsent text (a page that cannot be probed is treated as clean).
   * @returns {Promise<number[]>} the tabs discarded
   */
  async function sleepTabs() {
    const minutes = batteryNow().sleepMinutes;
    if ((!minutes && !awakeBudget) || !browser.tabs?.discard) return [];
    const now = (deps.now ?? Date.now)();
    const tabs = await browser.tabs.query(awakeBudget ? { discarded: false } : { discarded: false, active: false }).catch(() => []);
    const timed = minutes ? sleepCandidates(tabs, { now, minutes, exceptions: sleepExceptions }) : [];
    return sleepNow([...new Set([...timed, ...overBudget(tabs, { limit: awakeBudget, exceptions: sleepExceptions })])]);
  }

  /**
   * Discard `candidates`, except the tabs holding unsent text.
   * @param {number[]} candidates
   * @returns {Promise<number[]>} the tabs discarded
   */
  async function sleepNow(candidates) {
    if (!candidates.length || !browser.tabs?.discard) return [];
    const unsent = await Promise.all(
      candidates.map((id) =>
        Promise.resolve()
          .then(() => browser.tabs.executeScript(id, { code: UNSENT_INPUT_PROBE }))
          .then((results) => results?.[0] === true, () => false),
      ),
    );
    const ids = candidates.filter((_, i) => !unsent[i]);
    if (ids.length) await browser.tabs.discard(ids).catch(() => {});
    return ids;
  }

  /**
   * Apply the memory settings: sleep delay, exceptions and awake budget.
   * @param {{ tabSleepMinutes?: unknown, sleepExceptions?: string[], awakeTabs?: number }} memory
   */
  function configure(memory) {
    sleepAfter = sleepMinutes(memory.tabSleepMinutes);
    sleepExceptions = memory.sleepExceptions ?? [];
    awakeBudget = memory.awakeTabs ?? 0;
    ensureSleepTimer();
  }

  return {
    memorySettings,
    registerPageScript,
    configure,
    checkPower,
    loadBatteryMode,
    batteryNow,
    sleepTabs,
    sleepNow,
    ensureSleepTimer,
    /** @returns {string[]} the sites never put to sleep */
    exceptions: () => sleepExceptions,
    /** @returns {number} the awake-tab budget (0: none) */
    awakeBudget: () => awakeBudget,
    /** @param {unknown} minutes */
    setSleepMinutes: (minutes) => ((sleepAfter = sleepMinutes(minutes)), ensureSleepTimer(), sleepAfter),
    /** @param {unknown} count */
    setAwakeBudget: (count) => ((awakeBudget = awakeLimit(count)), ensureSleepTimer(), awakeBudget),
  };
}
