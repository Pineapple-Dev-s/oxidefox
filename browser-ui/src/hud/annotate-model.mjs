// @ts-check
/**
 * annotate-model.mjs — the screenshot annotator (`pages/annotate.html`):
 * arrows, frames, free drawing, text and opaque masks over a capture of the
 * visible part of a page, saved as a PNG or copied. Everything stays in the
 * page; nothing is sent.
 *
 * A mask is an opaque box, never a blur or pixelation: those can sometimes
 * be reversed (text pixelated in blocks has been read back), a filled box
 * cannot.
 *
 * Pure: shapes, geometry, history and drawing through a 2D context passed
 * in, so the tests run without a canvas.
 */

/** Tools, in toolbar order. */
export const TOOLS = Object.freeze(["arrow", "rect", "pen", "text", "mask"]);

/** One-key shortcuts for the tools. */
export const TOOL_KEYS = Object.freeze({ a: "arrow", r: "rect", p: "pen", t: "text", m: "mask" });

/** Colours offered (red first: the usual "look here"). */
export const COLORS = Object.freeze(["#e5484d", "#ffb224", "#30a46c", "#0090ff", "#ffffff", "#111111"]);

/** At most this many shapes, and points in one free drawing. */
export const LIMITS = Object.freeze({ shapes: 500, points: 4000, text: 200 });

/**
 * A point of the image under a pointer position: the canvas is shown scaled
 * (`box`, from getBoundingClientRect) over an image of `size`. Clamped to
 * the image.
 * @param {number} clientX
 * @param {number} clientY
 * @param {{ left: number, top: number, width: number, height: number }} box
 * @param {{ width: number, height: number }} size
 * @returns {{ x: number, y: number }}
 */
export function toImagePoint(clientX, clientY, box, size) {
  const sx = box.width > 0 ? size.width / box.width : 1;
  const sy = box.height > 0 ? size.height / box.height : 1;
  const clamp = (v, max) => Math.min(max, Math.max(0, Math.round(v)));
  return { x: clamp((clientX - box.left) * sx, size.width), y: clamp((clientY - box.top) * sy, size.height) };
}

/**
 * The rectangle between two corners, with a positive width and height.
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function normRect(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/**
 * Line width and text size for an image: readable on a 4K capture as on a
 * small one.
 * @param {{ width: number, height: number }} size
 * @returns {{ line: number, font: number }}
 */
export function strokeFor(size) {
  const short = Math.max(1, Math.min(size.width, size.height));
  return { line: Math.max(3, Math.round(short / 200)), font: Math.max(18, Math.round(short / 28)) };
}

/**
 * The two ends of an arrow's head at `to`, coming from `from`; null for an
 * arrow of no length.
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {number} length of each side of the head
 * @returns {[{ x: number, y: number }, { x: number, y: number }] | null}
 */
export function arrowHead(from, to, length) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return null;
  const angle = Math.atan2(dy, dx);
  const side = (turn) => ({ x: to.x - length * Math.cos(angle + turn), y: to.y - length * Math.sin(angle + turn) });
  return [side(Math.PI / 7), side(-Math.PI / 7)];
}

/**
 * A finished shape, or null when it is too small to mean anything (a click
 * without a drag) or empty.
 * @param {string} tool one of {@link TOOLS}
 * @param {{ start: { x: number, y: number }, end: { x: number, y: number }, points?: { x: number, y: number }[], text?: string, color?: string, line?: number, font?: number }} input
 * @returns {object | null}
 */
export function makeShape(tool, input) {
  const color = COLORS.includes(input.color) ? input.color : COLORS[0];
  const line = Number.isFinite(input.line) && input.line > 0 ? input.line : 3;
  const { start, end } = input;
  if (tool === "rect" || tool === "mask") {
    const r = normRect(start, end);
    return r.w >= 4 && r.h >= 4 ? { tool, color, line, ...r } : null;
  }
  if (tool === "arrow") {
    return Math.hypot(end.x - start.x, end.y - start.y) >= 8 ? { tool, color, line, from: { ...start }, to: { ...end } } : null;
  }
  if (tool === "pen") {
    const points = (input.points ?? []).slice(0, LIMITS.points).map((p) => ({ x: p.x, y: p.y }));
    return points.length >= 2 ? { tool, color, line, points } : null;
  }
  if (tool === "text") {
    const text = String(input.text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, LIMITS.text);
    const font = Number.isFinite(input.font) && input.font > 0 ? input.font : 18;
    return text ? { tool, color, font, x: start.x, y: start.y, text } : null;
  }
  return null;
}

/**
 * An empty history.
 * @returns {{ shapes: object[], undone: object[] }}
 */
export function createHistory() {
  return { shapes: [], undone: [] };
}

/**
 * The history with `shape` added (redo is forgotten; at most
 * {@link LIMITS}.shapes). A null shape changes nothing.
 * @param {{ shapes: object[], undone: object[] }} history
 * @param {object | null} shape
 */
export function addShape(history, shape) {
  if (!shape) return history;
  return { shapes: [...history.shapes, shape].slice(-LIMITS.shapes), undone: [] };
}

/**
 * The history without its last shape (kept for redo).
 * @param {{ shapes: object[], undone: object[] }} history
 */
export function undo(history) {
  if (!history.shapes.length) return history;
  return { shapes: history.shapes.slice(0, -1), undone: [...history.undone, history.shapes.at(-1)] };
}

/**
 * The history with the last undone shape back.
 * @param {{ shapes: object[], undone: object[] }} history
 */
export function redo(history) {
  if (!history.undone.length) return history;
  return { shapes: [...history.shapes, history.undone.at(-1)], undone: history.undone.slice(0, -1) };
}

/**
 * Draw the capture and the shapes on a 2D context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource | null} image
 * @param {object[]} shapes
 * @param {object | null} [draft] the shape being drawn, shown the same way
 */
export function render(ctx, image, shapes, draft = null) {
  if (image) ctx.drawImage(image, 0, 0);
  for (const shape of draft ? [...shapes, draft] : shapes) {
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = shape.color;
    ctx.fillStyle = shape.color;
    ctx.lineWidth = shape.line;
    if (shape.tool === "mask") {
      // Opaque, whatever the colour: nothing of what is under it remains.
      ctx.globalAlpha = 1;
      ctx.fillRect(shape.x, shape.y, shape.w, shape.h);
    } else if (shape.tool === "rect") {
      ctx.strokeRect(shape.x, shape.y, shape.w, shape.h);
    } else if (shape.tool === "arrow") {
      ctx.beginPath();
      ctx.moveTo(shape.from.x, shape.from.y);
      ctx.lineTo(shape.to.x, shape.to.y);
      const head = arrowHead(shape.from, shape.to, shape.line * 5);
      if (head) {
        ctx.moveTo(head[0].x, head[0].y);
        ctx.lineTo(shape.to.x, shape.to.y);
        ctx.lineTo(head[1].x, head[1].y);
      }
      ctx.stroke();
    } else if (shape.tool === "pen") {
      ctx.beginPath();
      shape.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    } else if (shape.tool === "text") {
      ctx.font = `600 ${shape.font}px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`;
      ctx.textBaseline = "top";
      // A contrasting outline keeps the text readable on any background.
      ctx.lineWidth = Math.max(2, Math.round(shape.font / 6));
      ctx.strokeStyle = shape.color === "#111111" ? "#ffffff" : "#111111";
      ctx.strokeText(shape.text, shape.x, shape.y);
      ctx.fillText(shape.text, shape.x, shape.y);
    }
    ctx.restore();
  }
}

/** The annotator's words. */
export const ANNOTATE_STRINGS = Object.freeze({
  en: Object.freeze({
    title: "Annotate a screenshot",
    subtitle: "Arrows, frames, drawing, text and masks. Everything stays in this page; nothing is sent.",
    arrow: "Arrow",
    rect: "Frame",
    pen: "Pen",
    text: "Text",
    mask: "Mask",
    maskHint: "Masks are opaque boxes: what is under them is gone from the saved image (a blur could be reversed).",
    textLabel: "Text to place",
    textPlaceholder: "Click on the image to place it",
    color: (c) => `Colour ${c}`,
    undo: "Undo",
    redo: "Redo",
    save: "Save PNG",
    copy: "Copy",
    copied: "Copied to the clipboard.",
    saved: "Saved in your downloads.",
    copyFailed: "Could not copy the image: use Save PNG.",
    gone: "This screenshot is no longer here (it is kept only until the page opens). Take it again from the command bar.",
    count: (n) => (n ? `${n} annotation${n === 1 ? "" : "s"}` : "No annotation yet"),
  }),
  fr: Object.freeze({
    title: "Annoter une capture",
    subtitle: "Flèches, cadres, dessin, texte et masques. Tout reste dans cette page ; rien n'est envoyé.",
    arrow: "Flèche",
    rect: "Cadre",
    pen: "Crayon",
    text: "Texte",
    mask: "Masque",
    maskHint: "Les masques sont des cases opaques : ce qu'ils couvrent disparaît de l'image enregistrée (un flou pourrait être inversé).",
    textLabel: "Texte à placer",
    textPlaceholder: "Cliquez sur l'image pour le placer",
    color: (c) => `Couleur ${c}`,
    undo: "Annuler",
    redo: "Rétablir",
    save: "Enregistrer en PNG",
    copy: "Copier",
    copied: "Copiée dans le presse-papiers.",
    saved: "Enregistrée dans vos téléchargements.",
    copyFailed: "Impossible de copier l'image : utilisez Enregistrer en PNG.",
    gone: "Cette capture n'est plus là (elle n'est gardée que jusqu'à l'ouverture de la page). Reprenez-la depuis la barre de commandes.",
    count: (n) => (n ? `${n} annotation${n > 1 ? "s" : ""}` : "Aucune annotation"),
  }),
});
