// @ts-check
/**
 * retry.mjs — wait for something that is not up yet, with a growing pause.
 *
 * A HUD page can open before the background page listens: Firefox restores
 * an open sidebar at start, sometimes before the extension's background
 * page has run, and `runtime.sendMessage` then rejects with "Receiving end
 * does not exist". The page asks again instead of staying broken until it
 * is reopened.
 */

/**
 * The pause before try `n` (0-based): 250 ms, doubled each time, at most `max`.
 * @param {number} n
 * @param {number} [max]
 * @returns {number}
 */
export function retryDelay(n, max = 2000) {
  return Math.min(250 * 2 ** Math.max(0, n), max);
}

/**
 * Call `attempt` until it gives a usable value (not null, undefined, or a
 * rejection), at most `tries` times.
 * @template T
 * @param {() => Promise<T>} attempt
 * @param {{ tries?: number, sleep?: (ms: number) => Promise<void>, onMiss?: (n: number) => void }} [options]
 * @returns {Promise<{ value: T | null, tries: number }>}
 */
export async function untilAnswered(attempt, { tries = 20, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onMiss } = {}) {
  for (let n = 0; n < tries; n++) {
    let value = null;
    try {
      value = await attempt();
    } catch {
      value = null;
    }
    if (value !== null && value !== undefined) return { value, tries: n + 1 };
    onMiss?.(n);
    if (n < tries - 1) await sleep(retryDelay(n));
  }
  return { value: null, tries };
}
