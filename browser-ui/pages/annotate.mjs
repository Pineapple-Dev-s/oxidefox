// OxideFox screenshot annotator: the capture the background page took, with
// arrows, frames, drawing, text and opaque masks (annotate-model.mjs).
// Everything happens in this page; nothing is sent.

import { normalizeSettings, accentProperties, pickLanguage } from "../src/hud/start-model.mjs";
import { ANNOTATE_STRINGS, COLORS, TOOLS, TOOL_KEYS, addShape, createHistory, makeShape, redo, render, strokeFor, toImagePoint, undo } from "../src/hud/annotate-model.mjs";
import { fileNameFor } from "../src/hud/tools-model.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
const $ = (id) => document.getElementById(id);
let S = ANNOTATE_STRINGS.en;
const state = { tool: "arrow", color: COLORS[0], history: createHistory(), image: null, title: "", draft: null, start: null, points: [] };

/** Draw everything again. */
function paint() {
  const canvas = $("canvas");
  render(canvas.getContext("2d"), state.image, state.history.shapes, state.draft);
  $("undo").disabled = !state.history.shapes.length;
  $("redo").disabled = !state.history.undone.length;
  $("hint").textContent = state.tool === "mask" ? S.maskHint : S.count(state.history.shapes.length);
}

/** Pick a tool (and show the text field for the text tool). */
function pickTool(tool) {
  state.tool = tool;
  for (const button of $("tools").children) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  $("text-line").hidden = tool !== "text";
  if (tool === "text") $("text").focus();
  paint();
}

/** Pick a colour. */
function pickColor(color) {
  state.color = color;
  for (const button of $("colors").children) button.setAttribute("aria-pressed", String(button.dataset.color === color));
}

/** The shape between the press and `end`. */
function shapeTo(end) {
  const size = { width: state.image.width, height: state.image.height };
  const { line, font } = strokeFor(size);
  return makeShape(state.tool, { start: state.start, end, points: state.points, text: $("text").value, color: state.color, line, font });
}

/** Pointer handling on the canvas: press, drag, release. */
function wireCanvas() {
  const canvas = $("canvas");
  const at = (event) => toImagePoint(event.clientX, event.clientY, canvas.getBoundingClientRect(), { width: canvas.width, height: canvas.height });
  canvas.addEventListener("pointerdown", (event) => {
    if (!state.image || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    state.start = at(event);
    state.points = [state.start];
    if (state.tool === "text") {
      state.history = addShape(state.history, shapeTo(state.start));
      state.start = null;
      paint();
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!state.start) return;
    const point = at(event);
    if (state.tool === "pen") state.points.push(point);
    state.draft = shapeTo(point);
    paint();
  });
  const finish = (event) => {
    if (!state.start) return;
    const point = at(event);
    if (state.tool === "pen") state.points.push(point);
    state.history = addShape(state.history, shapeTo(point));
    state.start = null;
    state.draft = null;
    state.points = [];
    paint();
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", () => {
    state.start = null;
    state.draft = null;
    paint();
  });
}

/** The annotated image as a PNG blob. */
function pngBlob() {
  return new Promise((resolve) => $("canvas").toBlob(resolve, "image/png"));
}

/** Save the PNG to the downloads. */
async function save() {
  const blob = await pngBlob();
  if (!blob) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileNameFor(`${state.title || "screenshot"} annotated`, "png");
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  $("status").textContent = S.saved;
}

/** Copy the PNG to the clipboard. */
async function copy() {
  try {
    const blob = await pngBlob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    $("status").textContent = S.copied;
  } catch {
    $("status").textContent = S.copyFailed;
  }
}

/** Load the capture handed over by the background page (once). */
async function loadShot() {
  const id = decodeURIComponent(location.hash.slice(1));
  const reply = id ? await api?.runtime?.sendMessage?.({ type: MSG.ANNOTATE_SHOT, id }).catch(() => null) : null;
  if (!reply?.ok || !reply.dataUrl) {
    $("status").textContent = S.gone;
    return;
  }
  state.title = reply.title ?? "";
  const image = new Image();
  image.decoding = "async";
  image.src = reply.dataUrl;
  await image.decode();
  const canvas = $("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  state.image = image;
  // The address keeps no key once used: a reload says the capture is gone.
  history.replaceState(null, "", location.pathname);
  paint();
}

/** Start the page. */
async function main() {
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    // No policy (an installed Firefox): defaults.
  }
  const settings = normalizeSettings(managed, api?.runtime?.getManifest?.().version ?? "");
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  for (const [name, value] of Object.entries(accentProperties(settings.accent))) root.style.setProperty(name, value);
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  S = ANNOTATE_STRINGS[lang] ?? ANNOTATE_STRINGS.en;
  root.lang = lang;
  document.title = S.title;
  for (const [id, value] of Object.entries({ title: S.title, subtitle: S.subtitle, undo: S.undo, redo: S.redo, save: S.save, copy: S.copy, "text-label": S.textLabel })) $(id).textContent = value;
  $("toolbar").setAttribute("aria-label", S.title);
  $("text").placeholder = S.textPlaceholder;
  const keyOf = Object.fromEntries(Object.entries(TOOL_KEYS).map(([k, t]) => [t, k]));
  $("tools").replaceChildren(
    ...TOOLS.map((tool) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.tool = tool;
      button.textContent = S[tool];
      button.title = `${S[tool]} (${keyOf[tool].toUpperCase()})`;
      button.setAttribute("aria-keyshortcuts", keyOf[tool].toUpperCase());
      button.addEventListener("click", () => pickTool(tool));
      return button;
    }),
  );
  $("colors").replaceChildren(
    ...COLORS.map((color) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.color = color;
      button.style.background = color;
      button.setAttribute("aria-label", S.color(color));
      button.addEventListener("click", () => pickColor(color));
      return button;
    }),
  );
  $("undo").addEventListener("click", () => {
    state.history = undo(state.history);
    paint();
  });
  $("redo").addEventListener("click", () => {
    state.history = redo(state.history);
    paint();
  });
  $("save").addEventListener("click", save);
  $("copy").addEventListener("click", copy);
  document.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      state.history = event.shiftKey ? redo(state.history) : undo(state.history);
      paint();
    } else if ((event.ctrlKey || event.metaKey) && key === "y") {
      event.preventDefault();
      state.history = redo(state.history);
      paint();
    } else if ((event.ctrlKey || event.metaKey) && key === "s") {
      event.preventDefault();
      save();
    } else if ((event.ctrlKey || event.metaKey) && key === "c") {
      event.preventDefault();
      copy();
    } else if (!event.ctrlKey && !event.metaKey && !event.altKey && TOOL_KEYS[key]) {
      // The key picks the tool; it is not typed into the text field.
      event.preventDefault();
      pickTool(TOOL_KEYS[key]);
    }
  });
  pickTool("arrow");
  pickColor(COLORS[0]);
  wireCanvas();
  await loadShot();
}

main();
