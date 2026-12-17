// @ts-check
/**
 * snap-model.mjs
 *
 * Pure rules behind *Snap Tabs Side by Side*: which tabs go (the selected
 * ones, else the current tab and the next), and where each window goes, in
 * the layouts of Windows 11's Snap (two halves; a half and two quarters;
 * four quarters), over the area of the current window.
 */

/** Tabs snapped at most (Snap's own layouts hold four). */
export const SNAP_MAX = 4;

/**
 * The tabs to snap: the highlighted (Ctrl+Click) ones when there are
 * several, else the active tab and the one after it (or before it, at the
 * end of the strip). Pinned tabs count like the others.
 * @param {{ id: number, index: number, active?: boolean, highlighted?: boolean }[]} tabs the window's tabs
 * @returns {number[]} tab ids, in strip order (at most {@link SNAP_MAX})
 */
export function tabsToSnap(tabs) {
  const list = [...(Array.isArray(tabs) ? tabs : [])].filter(Boolean).sort((a, b) => a.index - b.index);
  const picked = list.filter((t) => t.highlighted);
  if (picked.length >= 2) return picked.slice(0, SNAP_MAX).map((t) => t.id);
  const at = list.findIndex((t) => t.active);
  if (at < 0 || list.length < 2) return [];
  const other = at + 1 < list.length ? list[at + 1] : list[at - 1];
  return [list[at], other].sort((a, b) => a.index - b.index).map((t) => t.id);
}

/**
 * Where `count` windows go in `area`, Snap-style: 2 → halves; 3 → the left
 * half and two right quarters; 4 → quarters. Sizes are whole pixels and
 * cover the area exactly.
 * @param {number} count
 * @param {{ left: number, top: number, width: number, height: number }} area
 * @returns {{ left: number, top: number, width: number, height: number }[]}
 */
export function snapRects(count, area) {
  const { left, top, width, height } = area;
  const half = Math.floor(width / 2);
  const mid = Math.floor(height / 2);
  const leftHalf = { left, top, width: half, height };
  const right = { left: left + half, width: width - half };
  switch (count) {
    case 2:
      return [leftHalf, { ...right, top, height }];
    case 3:
      return [leftHalf, { ...right, top, height: mid }, { ...right, top: top + mid, height: height - mid }];
    case 4:
      return [
        { left, top, width: half, height: mid },
        { ...right, top, height: mid },
        { left, top: top + mid, width: half, height: height - mid },
        { ...right, top: top + mid, height: height - mid },
      ];
    default:
      return count === 1 ? [{ left, top, width, height }] : [];
  }
}

/**
 * The area to snap into: the current window's, from its position and
 * size (a maximized or fullscreen window gives the whole screen it covers).
 * At least 400×300, so that a tiny window still gives usable halves.
 * @param {{ left?: number, top?: number, width?: number, height?: number }} win
 */
export function snapArea(win) {
  return {
    left: Math.round(win?.left ?? 0),
    top: Math.round(win?.top ?? 0),
    width: Math.max(400, Math.round(win?.width ?? 1280)),
    height: Math.max(300, Math.round(win?.height ?? 800)),
  };
}
