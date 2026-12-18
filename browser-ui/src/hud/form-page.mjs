// @ts-check
/**
 * form-page.mjs — *Fill This Form Step by Step* inside a page.
 *
 * The fields of the form are visited one at a time: the field is shown and
 * outlined, the panel proposes a value (from "my details", kept on this
 * computer, or what the field already holds), and nothing is written until
 * *Fill* is pressed. Passwords, one-time codes, cards and files are never
 * visited; the form is never sent: the user checks it and sends it.
 */

import { h } from "./overlay.mjs";
import { translate } from "./hud-i18n.mjs";
import { applyAction } from "./agent-act.mjs";
import { DETAILS_KEY, formSteps, kindName, pickForm, rememberDetail } from "./form-model.mjs";

/**
 * @param {{ win: Window, doc: Document, ui: any, storage?: any, lang?: string }} env
 */
export function createFormPage({ win, doc, ui, storage, lang = "" }) {
  const tr = (text) => translate(text);

  /** Visit the fields of the page's form. */
  async function open() {
    // A page's own form controls, typed loosely: a select's options, a field's value.
    /** @type {{ elements: any }[]} */
    const forms = doc.forms?.length ? [...doc.forms] : [{ elements: [...doc.querySelectorAll("input, select, textarea")] }];
    const which = pickForm(forms, doc.activeElement);
    if (which < 0) {
      ui.toast(tr("No form to fill on this page"), "warn");
      return { ok: false, error: "no form" };
    }
    /** @type {any[]} */
    const elements = [...forms[which].elements];
    let details = (await storage?.get(DETAILS_KEY).catch(() => null))?.[DETAILS_KEY] ?? {};
    const steps = formSteps(elements, details);
    // One outline per field (replacing a panel closes the previous one).
    let outline = null;
    let filled = 0;

    return new Promise((resolve) => {
      const finish = (stopped) => {
        outline?.hide();
        ui.closePanel();
        ui.toast(tr(`Filled ${filled} of ${steps.length} fields. Check the form, then send it yourself.`), stopped ? "info" : "ok", 6000);
        resolve({ ok: true, filled, fields: steps.length, stopped });
      };
      const show = (i) => {
        if (i >= steps.length) {
          finish(false);
          return;
        }
        const step = steps[i];
        const field = elements[step.index];
        field.scrollIntoView?.({ block: "center", behavior: "instant" });
        outline?.hide();
        const mine = ui.highlighter();
        outline = mine;
        if (field.getBoundingClientRect) mine.show(field.getBoundingClientRect());
        const isList = String(field.tagName).toUpperCase() === "SELECT";
        const input = isList
          ? h(doc, "select", { "aria-label": step.label }, [...(field.options ?? [])].map((o) => h(doc, "option", { value: o.value }, o.text)))
          : h(doc, String(field.tagName).toUpperCase() === "TEXTAREA" ? "textarea" : "input", { type: "text", "aria-label": step.label, autocomplete: "off" });
        input.value = step.suggestion;
        const remember = h(doc, "input", { type: "checkbox" });
        const kind = kindName(step.kind, lang);
        const fill = async () => {
          const value = input.value;
          if (isList) {
            field.value = value;
            const PageEvent = /** @type {any} */ (win).Event;
            field.dispatchEvent(new PageEvent("input", { bubbles: true }));
            field.dispatchEvent(new PageEvent("change", { bubbles: true }));
          } else {
            applyAction(field, { type: "type", text: value }, win);
          }
          filled++;
          if (remember.checked && step.kind) {
            details = rememberDetail(details, step.kind, value);
            await storage?.set({ [DETAILS_KEY]: details }).catch(() => {});
          }
          show(i + 1);
        };
        input.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
          if (e.key === "Enter" && !isList && input.tagName !== "TEXTAREA") {
            e.preventDefault();
            fill();
          }
        });
        ui.panel({
          title: "Fill This Form Step by Step",
          slot: "m14",
          body: [
            h(doc, "p", { role: "status" }, tr(`Field ${i + 1} of ${steps.length}: ${step.label}`)),
            input,
            kind ? h(doc, "label", { class: "ctl" }, remember, ` ${tr(`Remember as my ${kind}`)}`) : null,
            h(doc, "p", { class: "hint" }, tr("Nothing is written until you press Fill, and the form is never sent for you.")),
          ],
          actions: [
            { label: "Fill", primary: true, onClick: fill },
            { label: "Skip", onClick: () => show(i + 1) },
            { label: "Stop", onClick: () => finish(true) },
          ],
          onClose: () => mine.hide(),
        });
        input.focus();
      };
      if (steps.length === 0) {
        ui.toast(tr("No form to fill on this page"), "warn");
        resolve({ ok: false, error: "no fillable field" });
        return;
      }
      show(0);
    });
  }

  return { open };
}
