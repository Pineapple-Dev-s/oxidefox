// @ts-check
// View as Device: the page opens in its own window whose viewport has a
// phone's or a tablet's size (the sizes of the m06 wall), and that window's
// requests carry the device's identification (User-Agent). Media queries,
// layouts and server-side mobile pages follow; the screen density, touch
// and the identification read by scripts stay those of the PC.

/**
 * The devices offered, in order; the sizes are the m06 wall's `PRESETS`
 * (a test keeps them equal, without loading m06 in the background page).
 */
/** @type {[string, string, string, string, number, number][]} */
const OFFERED = [
  ["iphone-se", "iPhone SE", "phone", "ios", 375, 667],
  ["iphone-15", "iPhone 15", "phone", "ios", 393, 852],
  ["pixel-8", "Pixel 8", "phone", "android", 412, 915],
  ["galaxy-s24", "Galaxy S24", "phone", "android", 360, 780],
  ["ipad-mini", "iPad mini", "tablet", "ios", 744, 1133],
  ["ipad-air", "iPad Air", "tablet", "ios", 820, 1180],
  ["ipad-pro", "iPad Pro", "tablet", "ios", 1024, 1366],
];

/** @type {readonly { key: string, name: string, kind: string, platform: string, width: number, height: number }[]} */
export const DEVICES = Object.freeze(OFFERED.map(([key, name, kind, platform, width, height]) => Object.freeze({ key, name, kind, platform, width, height })));

/** The smallest window side accepted when fitting (window managers refuse less). */
export const MIN_WINDOW = 200;

/**
 * A device by key, or null.
 * @param {unknown} key
 * @returns {typeof DEVICES[number] | null}
 */
export function deviceByKey(key) {
  return DEVICES.find((d) => d.key === key) ?? null;
}

/**
 * The Gecko major version in a Firefox User-Agent (`rv:162.0`), or 128.
 * @param {string} ua
 * @returns {number}
 */
export function geckoMajor(ua) {
  const match = /rv:(\d+)/.exec(String(ua ?? ""));
  return match ? Number(match[1]) : 128;
}

/**
 * The identification sent for a device: Safari on iOS for Apple devices (as
 * Firefox's responsive mode does), Firefox for Android for the others.
 * @param {{ kind: string, platform: string }} device
 * @param {number} gecko
 * @returns {string}
 */
export function deviceUserAgent(device, gecko) {
  if (device.platform === "ios") {
    const what = device.kind === "tablet" ? "iPad; CPU OS 17_5" : "iPhone; CPU iPhone OS 17_5";
    return `Mozilla/5.0 (${what} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1`;
  }
  const v = Math.max(1, Math.trunc(Number(gecko) || 128));
  return `Mozilla/5.0 (Android 14; ${device.kind === "tablet" ? "Tablet" : "Mobile"}; rv:${v}.0) Gecko/${v}.0 Firefox/${v}.0`;
}

/**
 * The outer window size that gives `target` inside, from the outer and
 * inner sizes measured once (what the frame and toolbars take stays).
 * @param {{ width: number, height: number }} outer
 * @param {{ width: number, height: number }} inner
 * @param {{ width: number, height: number }} target
 * @returns {{ width: number, height: number }}
 */
export function fitWindow(outer, inner, target) {
  const side = (o, i, t) => Math.max(MIN_WINDOW, Math.round(Number(o) + Number(t) - Number(i)) || MIN_WINDOW);
  return { width: side(outer.width, inner.width, target.width), height: side(outer.height, inner.height, target.height) };
}

/**
 * The first window size: the viewport plus a usual frame (refined by
 * {@link fitWindow} once the page reports its size).
 * @param {{ width: number, height: number }} device
 * @returns {{ width: number, height: number }}
 */
export function firstWindow(device) {
  return { width: device.width + 16, height: device.height + 90 };
}

/**
 * Whether an address can be opened as a device (web pages only).
 * @param {unknown} url
 * @returns {boolean}
 */
export function deviceViewable(url) {
  return /^https?:\/\//i.test(String(url ?? ""));
}
