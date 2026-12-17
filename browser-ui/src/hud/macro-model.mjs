// @ts-check
/**
 * macro-model.mjs
 *
 * Pure rules behind the macro recorder (command bar › *Macros*): what a
 * click or a typed value becomes as a step, how a step finds its element
 * again, which values are secrets (never stored), how macros are kept per
 * site, and the Playwright test a macro turns into.
 *
 * Elements are read through a small duck-typed interface (`tagName`,
 * `getAttribute`, `id`, `type`, `textContent`, `parentElement`,
 * `children`, `labels`), so the rules are tested without a browser.
 */

/** `storage.local` key: `{ [origin]: Macro[] }`. */
export const MACROS_KEY = "oxidefox:macros";
/** Macros kept per site. */
export const MAX_MACROS = 20;
/** Steps per macro. */
export const MAX_STEPS = 200;
/** Characters kept of a typed value. */
export const MAX_VALUE = 2000;
/** How long replay waits for a step's element (ms). */
export const STEP_TIMEOUT_MS = 5000;

/** Implicit ARIA roles of the elements a macro usually clicks. */
const ROLES = Object.freeze({ A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", SUMMARY: "button", H1: "heading", H2: "heading", H3: "heading" });
const INPUT_ROLES = Object.freeze({ button: "button", submit: "button", reset: "button", checkbox: "checkbox", radio: "radio", search: "searchbox", range: "slider", email: "textbox", text: "textbox", tel: "textbox", url: "textbox", number: "spinbutton", password: "textbox" });

const clean = (text, max = 80) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const attr = (el, name) => (typeof el?.getAttribute === "function" ? el.getAttribute(name) : null);

/**
 * The element's ARIA role: explicit, else implicit.
 * @param {any} el
 */
export function roleOf(el) {
  const explicit = clean(attr(el, "role"), 40).split(" ")[0];
  if (explicit) return explicit;
  const tag = String(el?.tagName ?? "").toUpperCase();
  if (tag === "A") return attr(el, "href") !== null ? "link" : "";
  if (tag === "INPUT") return INPUT_ROLES[String(attr(el, "type") ?? "text").toLowerCase()] ?? "";
  return ROLES[tag] ?? "";
}

/**
 * The element's accessible name, roughly: `aria-label`, its `<label>`, its
 * text, `alt`, `title`, `value` of a button input, `placeholder`.
 * @param {any} el
 */
export function nameOf(el) {
  const label = clean(attr(el, "aria-label"));
  if (label) return label;
  const fromLabel = clean([...(el?.labels ?? [])].map((l) => l?.textContent ?? "").join(" "));
  if (fromLabel) return fromLabel;
  const tag = String(el?.tagName ?? "").toUpperCase();
  if (tag === "INPUT") {
    const type = String(attr(el, "type") ?? "text").toLowerCase();
    if (["button", "submit", "reset"].includes(type)) return clean(attr(el, "value") ?? el?.value);
    return clean(attr(el, "placeholder") ?? attr(el, "title"));
  }
  if (tag === "TEXTAREA" || tag === "SELECT") return clean(attr(el, "placeholder") ?? attr(el, "title"));
  return clean(el?.textContent) || clean(attr(el, "alt") ?? attr(el, "title"));
}

const SIMPLE_ID = /^[A-Za-z][\w-]{0,63}$/;
// Ids that frameworks generate change on every load: not worth keeping.
const GENERATED_ID = /\d{3,}|^(ember|react|radix|headlessui|mui|:r)|[-_][a-f0-9]{6,}$/i;

/**
 * A CSS selector for the element: a stable id, a test id, a form field's
 * name, else a short `tag:nth-of-type` path (at most 5 levels).
 * @param {any} el
 */
export function cssPath(el) {
  const quote = (v) => `"${String(v).replace(/["\\]/g, "\\$&")}"`;
  const tag = String(el?.tagName ?? "").toLowerCase();
  const id = String(el?.id ?? "");
  if (SIMPLE_ID.test(id) && !GENERATED_ID.test(id)) return `#${id}`;
  for (const name of ["data-testid", "data-test", "data-cy"]) {
    const value = attr(el, name);
    if (value) return `[${name}=${quote(value)}]`;
  }
  const field = attr(el, "name");
  if (field && ["input", "select", "textarea", "button"].includes(tag)) return `${tag}[name=${quote(field)}]`;
  const parts = [];
  let node = el;
  for (let depth = 0; node && depth < 5; depth++) {
    const t = String(node.tagName ?? "").toLowerCase();
    if (!t || t === "html") break;
    const nodeId = String(node.id ?? "");
    if (depth > 0 && SIMPLE_ID.test(nodeId) && !GENERATED_ID.test(nodeId)) {
      parts.unshift(`#${nodeId}`);
      break;
    }
    const parent = node.parentElement;
    const same = parent ? [...(parent.children ?? [])].filter((c) => String(c.tagName ?? "").toLowerCase() === t) : [];
    parts.unshift(same.length > 1 ? `${t}:nth-of-type(${same.indexOf(node) + 1})` : t);
    if (t === "body") break;
    node = parent;
  }
  return parts.join(" > ");
}

/**
 * How a step finds its element again.
 * @param {any} el
 * @returns {{ css: string, role: string, name: string, testId: string, label: string, placeholder: string }}
 */
export function targetOf(el) {
  return {
    css: cssPath(el),
    role: roleOf(el),
    name: nameOf(el),
    testId: clean(attr(el, "data-testid") ?? attr(el, "data-test") ?? attr(el, "data-cy") ?? ""),
    label: clean([...(el?.labels ?? [])].map((l) => l?.textContent ?? "").join(" ")),
    placeholder: clean(attr(el, "placeholder") ?? ""),
  };
}

/**
 * Whether what is typed into `el` is a secret: password and one-time-code
 * fields, card numbers and codes, fields named like a secret.
 * @param {any} el
 */
export function isSecretField(el) {
  const type = String(attr(el, "type") ?? "").toLowerCase();
  const auto = String(attr(el, "autocomplete") ?? "").toLowerCase();
  const name = `${attr(el, "name") ?? ""} ${el?.id ?? ""}`.toLowerCase();
  return type === "password" || /password|one-time-code|cc-number|cc-csc/.test(auto) || /pass|pwd|otp|secret|token|cvv|cvc|card|iban|pin\b/.test(name);
}

/**
 * The step for a user action on `el`, or `null` when it is not recorded.
 * `kind`: `click`, `change` (value set) or `enter` (Enter in a field).
 * @param {"click" | "change" | "enter"} kind
 * @param {any} el
 */
export function stepFor(kind, el) {
  const tag = String(el?.tagName ?? "").toUpperCase();
  const type = String(attr(el, "type") ?? "").toLowerCase();
  const target = targetOf(el);
  if (!target.css) return null;
  if (kind === "enter") return { type: "press", key: "Enter", target };
  if (kind === "click") {
    // A click into a text field is only focus: the value is recorded.
    if ((tag === "INPUT" && !["button", "submit", "reset", "checkbox", "radio", "image"].includes(type)) || tag === "TEXTAREA" || tag === "SELECT") return null;
    if (tag === "INPUT" && (type === "checkbox" || type === "radio")) return null; // its change is recorded
    return { type: "click", target };
  }
  if (tag === "SELECT") return { type: "select", target, value: clean(el?.value, MAX_VALUE) };
  if (tag === "INPUT" && (type === "checkbox" || type === "radio")) return { type: "check", target, checked: Boolean(el?.checked) };
  if (tag === "INPUT" || tag === "TEXTAREA" || el?.isContentEditable) {
    if (type === "file") return null;
    if (isSecretField(el)) return { type: "fill", target, value: "", secret: true };
    const value = el?.isContentEditable ? el?.textContent : el?.value;
    return { type: "fill", target, value: String(value ?? "").slice(0, MAX_VALUE) };
  }
  return null;
}

/**
 * `steps` with `step` added: typing into the same field again replaces the
 * earlier value; a page load already there is not repeated; at most
 * {@link MAX_STEPS}.
 * @param {any[]} steps
 * @param {any} step
 */
export function addStep(steps, step) {
  if (!step) return steps;
  const list = [...steps];
  const last = list.at(-1);
  if (last && step.type === "fill" && last.type === "fill" && last.target?.css === step.target?.css) list.pop();
  else if (last && step.type === "goto" && last.type === "goto") list.pop();
  if (list.length >= MAX_STEPS) return list;
  list.push(step);
  return list;
}

/**
 * A step in one line, for the panel.
 * @param {any} step
 */
export function stepLabel(step) {
  const who = step?.target ? step.target.name || step.target.label || step.target.placeholder || step.target.css : "";
  switch (step?.type) {
    case "goto":
      return `Open ${step.url}`;
    case "click":
      return `Click “${who}”`;
    case "fill":
      return step.secret ? `Type a secret into “${who}” (asked at replay)` : `Type “${clean(step.value, 40)}” into “${who}”`;
    case "select":
      return `Choose “${step.value}” in “${who}”`;
    case "check":
      return `${step.checked ? "Check" : "Uncheck"} “${who}”`;
    case "press":
      return `Press ${step.key} in “${who}”`;
    default:
      return String(step?.type ?? "?");
  }
}

const js = (value) => JSON.stringify(String(value));
const ROLE_NAMES = new Set(["button", "link", "checkbox", "radio", "textbox", "searchbox", "combobox", "heading", "tab", "menuitem", "option", "switch", "slider", "spinbutton"]);

/**
 * The Playwright locator for a target: test id, role and name, label,
 * placeholder, else the CSS selector.
 * @param {{ css: string, role?: string, name?: string, testId?: string, label?: string, placeholder?: string }} target
 */
export function playwrightLocator(target) {
  if (target.testId) return `page.getByTestId(${js(target.testId)})`;
  if (target.role && ROLE_NAMES.has(target.role) && target.name) return `page.getByRole(${js(target.role)}, { name: ${js(target.name)} })`;
  if (target.label) return `page.getByLabel(${js(target.label)})`;
  if (target.placeholder) return `page.getByPlaceholder(${js(target.placeholder)})`;
  return `page.locator(${js(target.css)})`;
}

/**
 * The macro as a Playwright test (`@playwright/test`). Secrets come from
 * environment variables, never from the macro.
 * @param {{ name: string, steps: any[] }} macro
 */
export function playwrightTest(macro) {
  const lines = [];
  const env = [];
  for (const step of macro.steps ?? []) {
    const loc = step.target ? playwrightLocator(step.target) : "";
    switch (step.type) {
      case "goto":
        lines.push(`await page.goto(${js(step.url)});`);
        break;
      case "click":
        lines.push(`await ${loc}.click();`);
        break;
      case "fill":
        if (step.secret) {
          const name = `OXIDEFOX_SECRET_${env.length + 1}`;
          env.push(name);
          lines.push(`await ${loc}.fill(process.env.${name} ?? "");`);
        } else lines.push(`await ${loc}.fill(${js(step.value)});`);
        break;
      case "select":
        lines.push(`await ${loc}.selectOption(${js(step.value)});`);
        break;
      case "check":
        lines.push(`await ${loc}.${step.checked ? "check" : "uncheck"}();`);
        break;
      case "press":
        lines.push(`await ${loc}.press(${js(step.key)});`);
        break;
      default:
        break;
    }
  }
  const header = [`// Recorded with OxideFox (${macro.steps?.length ?? 0} steps). Run: npx playwright test`];
  if (env.length) header.push(`// Secrets were not recorded: set ${env.join(", ")} before running.`);
  return `${header.join("\n")}\nimport { test, expect } from "@playwright/test";\n\ntest(${js(macro.name)}, async ({ page }) => {\n${lines.map((l) => `  ${l}`).join("\n")}\n  await expect(page).toHaveURL(/./);\n});\n`;
}

/**
 * The macros kept for `origin`.
 * @param {unknown} all the stored `{ [origin]: Macro[] }`
 * @param {string} origin
 */
export function macrosFor(all, origin) {
  const list = all && typeof all === "object" ? all[origin] : null;
  return Array.isArray(list) ? list.filter((m) => m && typeof m.name === "string" && Array.isArray(m.steps)) : [];
}

/**
 * `all` with `macro` saved for `origin` (newest first; the same name
 * replaces the older one; at most {@link MAX_MACROS}).
 * @param {unknown} all
 * @param {string} origin
 * @param {{ name: string, steps: any[], created?: number }} macro
 */
export function saveMacro(all, origin, macro) {
  const base = all && typeof all === "object" ? { ...all } : {};
  base[origin] = [macro, ...macrosFor(base, origin).filter((m) => m.name !== macro.name)].slice(0, MAX_MACROS);
  return base;
}

/**
 * `all` without the macro `name` of `origin` (the site disappears with its
 * last macro).
 * @param {unknown} all
 * @param {string} origin
 * @param {string} name
 */
export function removeMacro(all, origin, name) {
  const base = all && typeof all === "object" ? { ...all } : {};
  const left = macrosFor(base, origin).filter((m) => m.name !== name);
  if (left.length) base[origin] = left;
  else delete base[origin];
  return base;
}

/**
 * A free macro name for a site: `Macro 1`, `Macro 2`…
 * @param {{ name: string }[]} existing
 */
export function nextMacroName(existing) {
  const taken = new Set(existing.map((m) => m.name));
  let n = 1;
  while (taken.has(`Macro ${n}`)) n++;
  return `Macro ${n}`;
}

/**
 * Whether a recording or replay may go on in a page at `url`: the same
 * site (origin) it started on, over http(s).
 * @param {string} origin
 * @param {string} url
 */
export function sameSite(origin, url) {
  try {
    const u = new URL(url);
    return (u.protocol === "https:" || u.protocol === "http:") && u.origin === origin;
  } catch {
    return false;
  }
}
