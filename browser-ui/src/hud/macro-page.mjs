/**
 * macro-page.mjs — the macro recorder inside a page (command bar ›
 * *Macros*).
 *
 * - **Record:** clicks, typed values (read when the field changes), choices,
 *   boxes ticked and Enter in a field become steps. Values typed into
 *   password, one-time-code, card and similar fields are never kept: replay
 *   asks for them. Steps go to the background page, so a recording goes on
 *   after a page load on the same site and stops on another site.
 * - **Replay:** step by step, waiting up to 5 s for each element; a step
 *   that cannot be done stops the replay and says which one.
 * - **Playwright:** a macro is copied as a `@playwright/test` file.
 *
 * Macros are kept in the extension's local storage, per site, nowhere else.
 */

import { h, copyText } from "./overlay.mjs";
import { MSG } from "./protocol.mjs";
import { translate } from "./hud-i18n.mjs";
import { applyAction } from "./agent-act.mjs";
import { MACROS_KEY, STEP_TIMEOUT_MS, macrosFor, nameOf, playwrightTest, removeMacro, roleOf, stepFor, stepLabel } from "./macro-model.mjs";

/** What a click is recorded on: the interactive element around the target. */
const CLICKABLE = "a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=switch],[onclick]";

/**
 * Find a step's element in `doc`: its CSS selector, else the same role and
 * accessible name.
 * @param {Document} doc
 * @param {{ css: string, role?: string, name?: string }} target
 * @returns {Element | null}
 */
export function locate(doc, target) {
  try {
    const hits = doc.querySelectorAll(target.css);
    if (hits.length === 1) return hits[0];
  } catch {
    // An invalid selector: try the role and name.
  }
  if (!target.role || !target.name) return null;
  const same = [...doc.querySelectorAll(CLICKABLE)].filter((el) => roleOf(el) === target.role && nameOf(el) === target.name);
  return same.length === 1 ? same[0] : null;
}

/**
 * The page side of the macro recorder.
 * @param {{ win: Window, doc: Document, ui: any, send: (message: object) => Promise<any>, storage?: any }} env
 */
export function createMacroPage({ win, doc, ui, send, storage }) {
  const tr = (text) => translate(text);
  const macro = (op, extra = {}) => send({ type: MSG.MACRO, op, ...extra });
  let stopRecording = null;
  let playing = false;
  /** Set while a replay asks for a secret (its panel replaces the replay's). */
  let asking = false;

  /** The macros kept for this site. */
  async function list() {
    const all = (await storage?.get(MACROS_KEY).catch(() => null))?.[MACROS_KEY] ?? {};
    return { all, mine: macrosFor(all, win.location.origin) };
  }

  /** The recording panel; `count` steps so far. */
  function recordingPanel(count) {
    const counter = h(doc, "p", { class: "macro-count", role: "status" }, tr(`Recording: ${count} steps`));
    const finish = async (save) => {
      stopRecording?.();
      const reply = await macro("stop", { save });
      ui.closePanel();
      if (reply?.saved) ui.toast(tr(`Saved “${reply.saved.name}” (${reply.saved.steps.length} steps)`), "ok", 4000);
      else if (save) ui.toast(tr("Nothing to save: no steps recorded"), "warn");
    };
    ui.panel({
      title: "Macros",
      slot: "m11",
      autofocus: true,
      body: [counter, h(doc, "p", { class: "hint" }, tr("Click and type as usual. Passwords and card numbers are not recorded: replay asks for them."))],
      actions: [
        { label: "Stop and save", primary: true, onClick: () => finish(true) },
        { label: "Cancel", onClick: () => finish(false) },
      ],
    });
    return (n) => {
      counter.textContent = tr(`Recording: ${n} steps`);
    };
  }

  /** Listen to the page and send each step to the background. */
  function record(count) {
    stopRecording?.();
    const update = recordingPanel(count);
    const lastFill = new Map();
    const push = (step) => {
      if (!step) return;
      if (step.type === "fill") {
        if (lastFill.get(step.target.css) === step.value && !step.secret) return;
        lastFill.set(step.target.css, step.value);
      }
      macro("step", { step })
        .then((reply) => reply?.ok && update(reply.count))
        .catch(() => null);
    };
    const onClick = (e) => {
      if (!e.isTrusted || ui.owns(e.target)) return;
      const el = e.target?.closest?.(CLICKABLE) ?? e.target;
      push(stepFor("click", el));
    };
    const onChange = (e) => {
      if (!e.isTrusted || ui.owns(e.target)) return;
      push(stepFor("change", e.target));
    };
    const onKey = (e) => {
      if (!e.isTrusted || e.key !== "Enter" || ui.owns(e.target)) return;
      const tag = String(e.target?.tagName ?? "");
      if (tag !== "INPUT") return;
      // The value first (its change event comes after Enter).
      push(stepFor("change", e.target));
      push(stepFor("enter", e.target));
    };
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("change", onChange, true);
    doc.addEventListener("keydown", onKey, true);
    stopRecording = () => {
      doc.removeEventListener("click", onClick, true);
      doc.removeEventListener("change", onChange, true);
      doc.removeEventListener("keydown", onKey, true);
      stopRecording = null;
    };
  }

  /** Ask for a secret a step needs (never stored). */
  function askSecret(step) {
    asking = true;
    return new Promise((resolve) => {
      const input = h(doc, "input", { type: "password", autocomplete: "off", "aria-label": tr("Value") });
      const done = (value) => {
        ui.closePanel();
        resolve(value);
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") done(input.value);
      });
      ui.panel({
        title: "Macros",
        slot: "m11",
        body: [h(doc, "p", {}, tr(`This step needs a value that was not recorded: ${stepLabel(step)}`)), input],
        actions: [
          { label: "Continue", primary: true, onClick: () => done(input.value) },
          { label: "Stop", onClick: () => done(null) },
        ],
        onClose: () => resolve(null),
      });
      input.focus();
    });
  }

  /** Wait for a step's element. */
  async function waitFor(target) {
    const until = Date.now() + STEP_TIMEOUT_MS;
    for (;;) {
      const el = locate(doc, target);
      if (el) return el;
      if (Date.now() > until) return null;
      await new Promise((r) => win.setTimeout(r, 100));
    }
  }

  /** Do one step. */
  async function perform(step) {
    if (step.type === "goto") return { ok: true };
    const el = await waitFor(step.target);
    if (!el) return { ok: false, error: tr(`Not found on the page: ${stepLabel(step)}`) };
    const fire = (type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
    switch (step.type) {
      case "click":
        return applyAction(el, { type: "click" }, win);
      case "fill": {
        const value = step.secret ? await askSecret(step) : step.value;
        if (value === null) return { ok: false, error: tr("Stopped") };
        return applyAction(el, { type: "type", text: value }, win);
      }
      case "select":
        el.value = step.value;
        fire("input");
        fire("change");
        return { ok: true };
      case "check":
        if (Boolean(el.checked) !== Boolean(step.checked)) el.click();
        return { ok: true };
      case "press": {
        const key = { key: step.key, code: step.key, bubbles: true, cancelable: true };
        const go = el.dispatchEvent(new win.KeyboardEvent("keydown", key));
        el.dispatchEvent(new win.KeyboardEvent("keyup", key));
        // A synthetic Enter does not submit a form by itself.
        if (go && step.key === "Enter" && el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
        return { ok: true };
      }
      default:
        return { ok: false, error: `unknown step ${step.type}` };
    }
  }

  /** Play `saved` from step `index` (after a page load, where it left off). */
  async function play(saved, index = 0) {
    if (playing) return { ok: false, error: "already playing" };
    playing = true;
    const steps = saved.steps;
    const status = h(doc, "p", { role: "status" }, "");
    let stopped = false;
    // Closing the replay's panel stops it; a secret's panel replacing it does not.
    const showPanel = () => ui.panel({ title: "Macros", slot: "m11", body: [h(doc, "h3", {}, saved.name), status], actions: [{ label: "Stop", onClick: () => (stopped = true) }], onClose: () => (stopped ||= !asking) });
    // A step that loads another page: this page stops here and the
    // background resumes the macro in the new one.
    let leaving = false;
    const onLeave = () => (leaving = true);
    win.addEventListener("beforeunload", onLeave);
    showPanel();
    try {
      // The first page: open it when the macro starts elsewhere.
      if (index === 0 && steps[0]?.type === "goto" && win.location.href !== steps[0].url) {
        await macro("progress", { index: 1 });
        win.location.assign(steps[0].url);
        return { ok: true, navigating: true };
      }
      for (let i = index; i < steps.length; i++) {
        if (stopped) {
          await macro("done");
          ui.toast(tr("Macro stopped"), "warn");
          return { ok: false, error: "stopped" };
        }
        status.textContent = tr(`Step ${i + 1} of ${steps.length}: ${stepLabel(steps[i])}`);
        // Where to go on if this step loads another page.
        await macro("progress", { index: i + 1 });
        const result = await perform(steps[i]);
        if (asking) {
          asking = false;
          showPanel();
        }
        if (!result.ok) {
          await macro("done");
          ui.toast(tr(`Macro stopped at step ${i + 1}: ${result.error}`), "warn", 6000);
          return { ok: false, error: result.error, step: i + 1 };
        }
        await new Promise((r) => win.setTimeout(r, 300));
        if (leaving) return { ok: true, navigating: true };
      }
      await macro("done");
      ui.closePanel();
      ui.toast(tr(`Macro “${saved.name}” played (${steps.length} steps)`), "ok", 4000);
      return { ok: true, steps: steps.length };
    } finally {
      playing = false;
      win.removeEventListener("beforeunload", onLeave);
    }
  }

  /** The panel listing this site's macros. */
  async function open() {
    const { mine } = await list();
    const state = (await macro("state").catch(() => null))?.state;
    if (state?.mode === "record") {
      record(state.count);
      return { ok: true, recording: true };
    }
    const rows = mine.map((m) =>
      h(
        doc,
        "li",
        { class: "macro" },
        h(doc, "span", { class: "macro-name" }, `${m.name} · ${tr(`${m.steps.length} steps`)}`),
        h(doc, "button", { type: "button", onclick: () => macro("play", { name: m.name }).then((r) => r?.ok && play(r.macro)) }, tr("Play")),
        h(
          doc,
          "button",
          {
            type: "button",
            onclick: async () => {
              const copied = await copyText(playwrightTest(m));
              ui.toast(tr(copied ? "Playwright test copied" : "Could not copy to the clipboard"), copied ? "ok" : "warn");
            },
          },
          tr("Copy as Playwright"),
        ),
        h(
          doc,
          "button",
          {
            type: "button",
            onclick: async () => {
              const { all } = await list();
              await storage?.set({ [MACROS_KEY]: removeMacro(all, win.location.origin, m.name) });
              open();
            },
          },
          tr("Delete"),
        ),
      ),
    );
    ui.panel({
      title: "Macros",
      slot: "m11",
      autofocus: true,
      body: [
        h(doc, "p", { class: "hint" }, tr(`Macros of ${win.location.host}, kept in this browser only.`)),
        rows.length ? h(doc, "ul", { class: "macros" }, rows) : h(doc, "p", {}, tr("No macro on this site yet.")),
      ],
      actions: [
        {
          label: "Record",
          primary: true,
          onClick: async () => {
            const reply = await macro("start");
            if (!reply?.ok) ui.toast(reply?.error ?? "error", "warn");
            else record(reply.count);
          },
        },
      ],
    });
    return { ok: true, macros: mine.length };
  }

  /** A page load in a tab that records or plays: go on. */
  function resume(params) {
    if (params?.mode === "record") {
      record(params.count ?? 0);
      return Promise.resolve({ ok: true, recording: true });
    }
    if (params?.mode === "play" && params.macro) return play(params.macro, params.index ?? 0);
    return Promise.resolve({ ok: false, error: "nothing to resume" });
  }

  return { open, resume, play, record, locate: (target) => locate(doc, target) };
}
