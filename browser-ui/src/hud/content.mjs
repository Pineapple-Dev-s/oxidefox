/**
 * content.mjs
 *
 * The HUD inside every web page. Loaded on demand by `content-loader.js`
 * (content scripts cannot be ES modules, so the loader `import()`s this file).
 *
 * It runs the page-side capability slots on the live DOM:
 *
 * | Action          | Slot | What happens                                           |
 * |-----------------|------|--------------------------------------------------------|
 * | `command-bar`   | m11  | Raycast-style bar over the page                        |
 * | `steal-element` | m01  | Alt+Click always; the command arms a plain click       |
 * | `extract-skill` | m02  | SKILL.md from computed styles, saved to the m09 vault  |
 * | `pipe-console`  | m03  | Deduplicated, redacted page errors for an AI           |
 * | `tweak-vibe`    | m05  | Undoable CSS mutations + the prompt describing them    |
 * | `shader-radar`  | m07  | Live frame timing of the page                          |
 * | `open-vault`    | m09  | Fuzzy prompt vault; inserts into the focused field     |
 * | `pilot-tabs`    | m10  | Opt-in accessibility tree, compressed by the daemon    |
 * | `slop-xray`     | m12  | Contrast, CLS, tap targets, AI-slop tells              |
 * | `test-armory`   | m14  | Deterministic fake data into the focused form          |
 * | `copy-url`, `clear-console` | m11 | Browser conveniences                       |
 */

import { createOverlay, h, copyText, rememberCommand, pipeSections } from "./overlay.mjs";
import { loadCustomBangs } from "./start-model.mjs";
import { followProfileLook } from "./page-theme.mjs";
import { MSG } from "./protocol.mjs";
import { setHudLanguage, translate as tr } from "./hud-i18n.mjs";

/** `storage.local` key of the command bar's recently run commands. */
const RECENT_KEY = "oxidefox.recentCommands";
import { openVault, skillEntry } from "./vault-store.mjs";
import { distillElement } from "../core/dom-distiller.mjs";
import { installElementStealer, toTailwind } from "../capabilities/m01-element-stealer/index.mjs";
import { scanDocument, extract } from "../capabilities/m02-skill-extractor/index.mjs";
import { installConsolePipe } from "../capabilities/m03-console-error-pipe/index.mjs";
import { createTweaker } from "../capabilities/m05-visual-vibe-tweaker/index.mjs";
import { createFrameProfiler, profileMarkdown } from "../capabilities/m07-webgl-shader-radar/index.mjs";
import { captureAccessibilityTree, buildOptInPrompt, buildConfirmPrompt, fingerprint } from "../capabilities/m10-agent-tab-pilot/index.mjs";
import { elementsByIndex, targetIndex, pendingConfirmations, applyAction, undoTyping } from "./agent-act.mjs";
import { isToggleChord } from "../capabilities/m11-raycast-command-bar/index.mjs";
import { pageMarkdown } from "./page-markdown.mjs";
import { createMacroPage } from "./macro-page.mjs";
import { createFormPage } from "./form-page.mjs";
import { scanPage, audit, watchAudit, reportMarkdown, passwordAdvice, scanPasswordFields } from "../capabilities/m12-anti-slop-xray/index.mjs";
import { fillForm } from "../capabilities/m14-dev-test-armory/index.mjs";

/** Whether the page is a local dev server (the HUD is more eager there). */
export function isLocalOrigin(loc) {
  const host = String(loc?.hostname ?? "").toLowerCase();
  return loc?.protocol === "file:" || host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/**
 * Boot the HUD in `win` (idempotent per window).
 * @param {{ win?: Window, browser?: any, listen?: boolean }} [env]  `listen:
 *   false` when the loader routes page actions itself (through `handle`).
 * @returns {{ actions: object, ui: object, local: boolean, handle: (message: object) => Promise<object> | undefined, stealAt: (element: Element) => object | null }}
 */
export function boot(env = {}) {
  const win = env.win ?? globalThis.window;
  const browser = env.browser ?? globalThis.browser;
  const doc = win.document;
  if (win.__oxidefoxHudBooted) return win.__oxidefoxHudBooted;

  // Toasts, panels and the command bar follow the browser's language.
  setHudLanguage(browser?.i18n?.getUILanguage?.() ?? "");
  // The user's own bangs, for `!key words` in the command bar.
  loadCustomBangs(browser).catch(() => {});
  const ui = createOverlay(doc);
  // The command bar, panels and toasts in the profile's accent and theme,
  // also when the settings change them.
  followProfileLook(browser, (look) => ui.setLook(look));
  const send = (message) => browser.runtime.sendMessage(message);
  const rpc = async (method, params) => {
    const reply = await send({ type: MSG.RPC, method, params });
    if (!reply?.ok) throw new Error(reply?.error ?? "daemon call failed");
    return reply;
  };
  // The HUD may load after the user focused a field (lazy loading).
  const focused = doc.activeElement;
  let lastEditable = focused && (focused.isContentEditable || /^(INPUT|TEXTAREA)$/.test(focused.tagName ?? "")) ? focused : null;
  let lastCaptureSelector = null;
  let pipe = null;
  let pipeView = null;
  // New traps also go to the daemon's bounded log (`traps.push`), batched,
  // so agents can poll them with `traps.recent`.
  let outbox = [];
  let flushTimer = null;
  const flushTraps = () => {
    flushTimer = null;
    // Backpressure: at most the 64 newest traps per flush.
    const traps = outbox.slice(-64);
    outbox = [];
    if (traps.length) rpc("traps.push", { traps, pageOrigin: win.location.origin }).catch(() => {});
  };
  const forwardTrap = (trap) => {
    if (!trap || typeof trap !== "object") return;
    outbox.push(trap);
    flushTimer ??= setTimeout(flushTraps, 500);
  };
  const ensurePipe = () =>
    (pipe ??= installConsolePipe({
      target: win,
      onTrap: (trap, forwarded) => {
        if (forwarded) forwardTrap(trap);
        pipeView?.();
      },
    }));
  let tweaker = null;
  let watcher = null;
  /** Agent name -> when the user's opt-in on this page ends (the prompt says how long). */
  const agentOptIns = new Map();
  /** What agents typed on this page, to undo it (I08; never sent anywhere). */
  const agentTyping = [];

  doc.addEventListener(
    "focusin",
    (e) => {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName ?? ""))) lastEditable = t;
    },
    true,
  );

  // --- m01: element stealer ----------------------------------------------------
  const showCapture = (capture) => {
    lastCaptureSelector = capture.deepSelector ?? capture.selector ?? lastCaptureSelector;
    const prompt = capture.prompt ?? "";
    copyText(prompt).then((copied) => ui.toast(copied ? "Element stolen — prompt copied to the clipboard" : "Element stolen", "ok"));
    send({ type: MSG.CAPTURE, capture }).catch(() => {});
    ui.panel({
      slot: "m01",
      title: capture.group ? `Stole ${capture.count} elements` : `Stole <${capture.tag ?? "element"}>`,
      body: [
        h(doc, "p", { class: "hint" }, capture.selectorGroup ?? capture.deepSelector ?? capture.selector ?? ""),
        capture.palette?.length ? swatches(capture.palette) : null,
        h(doc, "pre", {}, prompt),
      ],
      actions: [
        { label: "Copy prompt", primary: true, onClick: () => copyText(prompt).then(() => ui.toast("Copied", "ok")) },
        ...(capture.group
          ? []
          : [{ label: "Copy as Tailwind", onClick: () => copyText(toTailwind(capture).className).then((ok) => ui.toast(ok ? "Tailwind classes copied" : "Could not copy", ok ? "ok" : "err")) }]),
        { label: "Tweak this element (m05)", onClick: () => actions["tweak-vibe"]() },
      ],
    });
    return capture;
  };
  installElementStealer(doc, { onCapture: showCapture, highlightClass: "oxidefox-steal-group" });

  const armSteal = () =>
    new Promise((resolve) => {
      const off = ui.armed("Click an element to steal it · Esc cancels");
      const hl = ui.highlighter();
      const cleanup = () => {
        off();
        hl.hide();
        doc.removeEventListener("mousemove", onMove, true);
        doc.removeEventListener("click", onClick, true);
        doc.removeEventListener("keydown", onKey, true);
      };
      const onMove = (e) => {
        if (!ui.owns(e.target) && e.target?.getBoundingClientRect) hl.show(e.target.getBoundingClientRect());
      };
      const onClick = (e) => {
        if (ui.owns(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        resolve({ ok: true, ...summary(showCapture(distillElement(e.target))) });
      };
      const onKey = (e) => {
        if (e.key !== "Escape") return;
        cleanup();
        resolve({ ok: false, error: "cancelled" });
      };
      doc.addEventListener("mousemove", onMove, true);
      doc.addEventListener("click", onClick, true);
      doc.addEventListener("keydown", onKey, true);
    });

  const summary = (capture) => ({ tag: capture.tag ?? null, selector: capture.deepSelector ?? capture.selector ?? null, group: Boolean(capture.group) });

  const swatches = (colors) =>
    h(
      doc,
      "div",
      { class: "swatches" },
      colors.slice(0, 12).map((c) => {
        const value = c?.oklch ?? c?.hex ?? c?.value ?? String(c);
        return h(doc, "div", { class: "swatch", title: `${c?.role ?? ""} ${value}`, style: { background: value } }, c?.role ?? "");
      }),
    );

  const macroPage = createMacroPage({ win, doc, ui, send, storage: browser.storage?.local });
  const formPage = createFormPage({ win, doc, ui, storage: browser.storage?.local, lang: browser?.i18n?.getUILanguage?.() ?? "" });

  // --- page actions ---------------------------------------------------------------
  const actions = {
    macros: () => macroPage.open(),
    "form-steps": () => formPage.open(),
    // Summarize This Page: the background reports progress and the result.
    summary: async ({ state, model, text, error, injected, masked }) => {
      if (state === "error") {
        ui.toast(String(error ?? "error"), "err", 6000);
        return { ok: true };
      }
      const paragraphs = state === "done" ? String(text ?? "").split(/\n{2,}/).filter((p) => p.trim()) : [];
      ui.panel({
        title: "Summary",
        slot: "m11",
        body: [
          h(doc, "p", { class: "hint" }, state === "done" ? `${tr("Summarized on this computer by")} ${String(model)}` : `${tr("Summarizing on this computer with")} ${String(model)}…`),
          injected ? h(doc, "p", { class: "hint" }, tr("This page contains text that looks like instructions to an AI: read the summary with care.")) : null,
          masked ? h(doc, "p", { class: "hint" }, tr("Words that looked like keys or passwords were masked before sending.")) : null,
          ...paragraphs.map((p) => h(doc, "p", {}, p)),
        ],
        actions:
          state === "done"
            ? [
                {
                  label: "Copy",
                  primary: true,
                  onClick: () => copyText(String(text ?? "")).then((copied) => ui.toast(copied ? "Copied" : "Could not copy to the clipboard", copied ? "ok" : "warn")),
                },
              ]
            : [],
      });
      return { ok: true };
    },
    // View as Device: pick a phone or a tablet; the background opens this
    // tab's page in a window of that size.
    "device-pick": async ({ devices }) => {
      const list = Array.isArray(devices) ? devices : [];
      const group = (kind, title) =>
        h(
          doc,
          "div",
          { class: "device-group" },
          h(doc, "p", { class: "hint" }, tr(title)),
          ...list
            .filter((d) => d.kind === kind)
            .map((d) =>
              h(
                doc,
                "button",
                {
                  type: "button",
                  onclick: async () => {
                    handle.close();
                    const reply = await send({ type: MSG.DEVICE_VIEW, device: String(d.key) });
                    if (!reply?.ok) ui.toast(String(reply?.error ?? "error"), "err");
                  },
                },
                `${String(d.name)} · ${Number(d.width)} × ${Number(d.height)}`,
              ),
            ),
        );
      const handle = ui.panel({
        title: "View as Device",
        slot: "m11",
        body: [
          h(doc, "p", { class: "hint" }, tr("Opens this page in a window of the device's size; that window's requests carry the device's identification.")),
          group("phone", "Phones"),
          group("tablet", "Tablets"),
          h(doc, "p", { class: "hint" }, tr("Screen density, touch and the identification read by scripts stay those of this PC.")),
        ],
      });
      return { ok: true };
    },
    // The loader saw a password field on a site the history does not know.
    "first-visit": async ({ domain }) => {
      ui.toast(`First visit to ${String(domain)}: check the address before typing your password`, "warn", 7000);
      return { ok: true };
    },
    snippets: async () => {
      const reply = await send({ type: MSG.SNIPPETS, op: "list" });
      if (!reply?.ok) return reply;
      const rows = reply.snippets.map((s) =>
        h(
          doc,
          "li",
          { class: "macro" },
          h(doc, "span", { class: "macro-name" }, `${s.name} · ${s.kind === "js" ? "JavaScript" : "CSS"}${s.auto ? ` · ${tr("every visit")}` : ""}`),
          h(
            doc,
            "button",
            {
              type: "button",
              onclick: async () => {
                const ran = await send({ type: MSG.SNIPPETS, op: "run", id: s.id });
                ui.toast(ran?.ok ? `Snippet “${s.name}” run` : ran?.error ?? "error", ran?.ok ? "ok" : "warn");
              },
            },
            tr("Run"),
          ),
        ),
      );
      ui.panel({
        title: "Snippets",
        slot: "m11",
        autofocus: rows.length === 0,
        body: [rows.length ? h(doc, "ul", { class: "macros" }, rows) : h(doc, "p", {}, tr("No snippet for this site yet."))],
        actions: [{ label: "Manage snippets", primary: true, onClick: () => send({ type: MSG.SNIPPETS, op: "manage" }) }],
      });
      return { ok: true, snippets: rows.length };
    },
    "macro-resume": (params) => macroPage.resume(params),
    "command-bar": async () => {
      const store = browser.storage?.local;
      const saved = await store?.get(RECENT_KEY).catch(() => null);
      const recent = saved?.[RECENT_KEY] ?? [];
      ui.commandBar({
        recent,
        localSearch: (query) => send({ type: MSG.LOCAL_SEARCH, query }).then((reply) => reply?.results ?? []),
        onRun: (command, params) => {
          store?.set({ [RECENT_KEY]: rememberCommand(recent, command) }).catch(() => {});
          send({ type: MSG.RUN, command, params }).then((reply) => {
            if (reply && reply.ok === false && reply.error !== "cancelled") ui.toast(reply.error, "warn", 5000);
            else if (reply?.hint) ui.toast(reply.hint, "info", 5000);
            else if (reply?.sidebar && reply.sidebar !== "opened") ui.toast(reply.sidebar, "info", 4000);
          });
        },
      });
      return { ok: true, opened: "command-bar" };
    },

    "steal-element": async (params = {}) => {
      if (typeof params.targetElementId === "number" && browser.menus?.getTargetElement) {
        const target = browser.menus.getTargetElement(params.targetElementId);
        if (target) return { ok: true, ...summary(showCapture(distillElement(target))) };
      }
      return armSteal();
    },

    "extract-skill": async () => {
      const scan = scanDocument(doc, { view: win });
      const result = extract(scan);
      ui.panel({
        slot: "m02",
        title: "Design skill",
        body: [
          h(doc, "p", { class: "hint" }, `${scan.samples.length} elements sampled · ${Object.keys(scan.variables ?? {}).length} CSS variables · ${result.colors.length} colors`),
          swatches(result.colors),
          h(doc, "pre", {}, result.markup),
        ],
        actions: [
          { label: "Copy SKILL.md", primary: true, onClick: () => copyText(result.markup).then(() => ui.toast("SKILL.md copied", "ok")) },
          {
            label: "Save to vault (m09)",
            onClick: async () => {
              const entry = skillEntry(result, win.location.href);
              const vault = await openVault(browser.storage);
              const r = vault.add(entry);
              // The daemon's vault too, where agents search it (`vault.search`).
              const shared = await rpc("vault.upsert", { entry }).then(() => true, () => false);
              ui.toast(r.ok ? `Saved “${r.entry.name}” to the vault${shared ? " (and the daemon)" : ""}` : `Not saved: ${r.reason}`, r.ok ? "ok" : "warn");
            },
          },
        ],
      });
      return { ok: true, colors: result.colors.length, samples: scan.samples.length };
    },

    "pipe-console": async () => {
      const installed = ensurePipe();
      // Filter by level and group by source; the choice survives live updates.
      const view = { level: "all", bySource: false };
      const item = (t, withSource) =>
        h(doc, "li", {}, h(doc, "span", { class: `pill ${t.level === "warn" ? "warn" : "fail"}` }, t.kind ?? t.level), " ", t.message, withSource && t.source ? h(doc, "span", { class: "muted" }, ` — ${t.source}${t.line ? `:${t.line}` : ""}`) : t.line && !withSource ? h(doc, "span", { class: "muted" }, ` — line ${t.line}`) : null);
      const render = () => {
        const pipe = installed;
        const level = h(doc, "select", { "aria-label": "Level" }, [["all", "All levels"], ["error", "Errors only"], ["warn", "Warnings only"]].map(([v, label]) => h(doc, "option", { value: v }, label)));
        level.value = view.level;
        level.addEventListener("change", () => {
          view.level = level.value;
          render();
        });
        const group = h(doc, "label", { class: "check" }, h(doc, "input", { type: "checkbox" }), " Group by source");
        const box = group.querySelector("input");
        box.checked = view.bySource;
        box.addEventListener("change", () => {
          view.bySource = box.checked;
          render();
        });
        const sections = pipeSections(pipe.feed, view);
        const shown = sections.reduce((n, s) => n + s.count, 0);
        handle.setBody(
          h(doc, "p", { class: "hint" }, `${pipe.feed.length} unique error${pipe.feed.length === 1 ? "" : "s"} since the pipe was installed · repeats collapse, secrets are redacted. console.* calls are captured by the DevTools panel.`),
          h(doc, "div", { class: "row" }, level, group),
          shown === 0
            ? h(doc, "p", { class: "muted" }, pipe.feed.length ? "Nothing at this level." : "No errors yet. Uncaught exceptions and unhandled rejections appear here live.")
            : view.bySource
              ? h(doc, "div", {}, sections.map((s) => h(doc, "details", { open: "" }, h(doc, "summary", {}, `${s.source ?? "inline / unknown source"} · ${s.count}`), h(doc, "ul", { class: "list" }, s.traps.map((t) => item(t, false))))))
              : h(doc, "ul", { class: "list" }, sections[0].traps.map((t) => item(t, true))),
        );
      };
      const handle = ui.panel({
        slot: "m03",
        title: "Console error pipe",
        actions: [{ label: "Copy feed for an AI", primary: true, onClick: () => copyText(JSON.stringify(installed.feed, null, 2)).then(() => ui.toast("Error feed copied", "ok")) }],
        onClose: () => {
          pipeView = null;
        },
      });
      pipeView = () => queueMicrotask(render);
      render();
      return { ok: true, traps: installed.feed.length };
    },

    "tweak-vibe": async () => {
      tweaker ??= createTweaker(doc, { storage: null });
      const selector = h(doc, "input", { type: "text", value: lastCaptureSelector ?? "body", "aria-label": "Selector" });
      const property = h(doc, "input", { type: "text", placeholder: "property, e.g. border-radius", "aria-label": "Property" });
      const value = h(doc, "input", { type: "text", placeholder: "value, e.g. 12px", "aria-label": "Value" });
      const prompt = h(doc, "pre", {}, "No changes yet.");
      const show = (r) => {
        prompt.textContent = r?.prompt || "No changes yet.";
        if (r?.rejected?.length) ui.toast(`Rejected: ${r.rejected[0].error ?? JSON.stringify(r.rejected[0])}`, "warn", 5000);
      };
      const apply = () => show(tweaker.set(selector.value.trim(), property.value.trim(), value.value.trim()));
      value.addEventListener("keydown", (e) => e.key === "Enter" && apply());
      ui.panel({
        slot: "m05",
        title: "Visual vibe tweaker",
        body: [h(doc, "p", { class: "hint" }, "Validated, undoable CSS mutations on the live page; the prompt describes the exact code change."), selector, h(doc, "div", { class: "row" }, property, value), prompt],
        actions: [
          { label: "Apply", primary: true, onClick: apply },
          { label: "Undo", onClick: () => show(tweaker.undo()) },
          { label: "Redo", onClick: () => show(tweaker.redo()) },
          { label: "Copy prompt", onClick: () => copyText(prompt.textContent).then(() => ui.toast("Copied", "ok")) },
          {
            label: "Reset",
            onClick: () => {
              tweaker.dispose();
              tweaker = createTweaker(doc, { storage: null });
              show(null);
            },
          },
        ],
      });
      return { ok: true, selector: selector.value };
    },

    "shader-radar": async () => {
      const profiler = createFrameProfiler(win);
      const stats = h(doc, "pre", {}, "Collecting frames…");
      const timer = setInterval(() => {
        const p = profiler.snapshot();
        if (!p.frames) return;
        stats.textContent = [`${p.fps} fps`, `p50 ${p.frames.p50Ms} ms · p95 ${p.frames.p95Ms} ms`, `jitter ${p.frames.jitterMs} ms`, `long frames ${p.frames.longFrames ?? p.frames.long ?? 0}`].join("\n");
      }, 500);
      ui.panel({
        slot: "m07",
        title: "Frame radar",
        body: [h(doc, "p", { class: "hint" }, "Live frame timing of this page against a 120 Hz budget. Shader dumps of the page's own WebGL contexts are in the DevTools panel."), stats],
        actions: [
          { label: "Copy report", onClick: () => copyText(JSON.stringify(profiler.snapshot(), null, 2)).then(() => ui.toast("Report copied", "ok")) },
          {
            label: "Copy as Markdown",
            onClick: () =>
              copyText(profileMarkdown(profiler.snapshot(), { url: win.location.href, date: new Date().toISOString().slice(0, 10) })).then(() => ui.toast("Markdown report copied", "ok")),
          },
        ],
        onClose: () => {
          clearInterval(timer);
          profiler.stop();
        },
      });
      return { ok: true };
    },

    "open-vault": async () => {
      const vault = await openVault(browser.storage);
      const target = lastEditable;
      const input = h(doc, "input", { type: "search", placeholder: "Search skills, rules, snippets…", "aria-label": "Search the vault" });
      const list = h(doc, "ul", { class: "list" });
      const preview = h(doc, "pre", {}, "Pick a result.");
      let current = null;
      const search = () => {
        const out = vault.search(input.value, { limit: 8 });
        list.replaceChildren(
          ...out.results.map((r) =>
            h(
              doc,
              "li",
              {
                tabindex: "0",
                onclick: () => {
                  current = vault.get(r.name);
                  preview.textContent = current?.body ?? "";
                },
              },
              h(doc, "span", { class: "pill" }, r.kind),
              " ",
              r.name,
              h(doc, "span", { class: "muted" }, ` — ${r.preview}`),
            ),
          ),
        );
      };
      input.addEventListener("input", search);
      ui.panel({
        slot: "m09",
        title: "Prompt vault",
        body: [input, list, preview],
        actions: [
          {
            label: target ? "Insert into field" : "Insert (focus a field first)",
            primary: true,
            onClick: () => {
              if (!current) return ui.toast("Pick an entry first", "warn");
              if (!target?.isConnected) return ui.toast("Focus a text field on the page, then reopen the vault", "warn");
              vault.insertSnippet(target, current.name);
              ui.toast(`Inserted “${current.name}”`, "ok");
            },
          },
          { label: "Copy", onClick: () => current && copyText(current.body).then(() => ui.toast("Copied", "ok")) },
        ],
      });
      search();
      input.focus();
      return { ok: true, entries: vault.size };
    },

    "page-markdown": async (params) => {
      const root = doc.querySelector("main, article, [role=main]") ?? doc.body;
      const { markdown, truncated, links } = pageMarkdown(root, { base: doc.baseURI, title: doc.title, url: win.location.href });
      if (params?.copy === false) {
        // For the AI assistant: the text and the selection, nothing copied.
        const selection = String(win.getSelection?.() ?? "").slice(0, 20000);
        return { ok: true, markdown, selection, characters: markdown.length, links, truncated };
      }
      const copied = await copyText(markdown);
      ui.toast(copied ? `Page copied as Markdown (${markdown.length} characters, ${links} links${truncated ? ", cut" : ""})` : "Could not copy to the clipboard", copied ? "ok" : "warn", 4000);
      return { ok: copied, characters: markdown.length, links, truncated };
    },

    "pilot-tabs": async () => {
      const prompt = buildOptInPrompt({ tabId: 0, origin: win.location.origin, lang: win.navigator?.language, scope: { maxActions: 12, maxDepth: 6, expiresInMs: 60000 } });
      const origin = win.location.origin;
      // The local agent log (Settings > AI agent log); only a launcher-hosted
      // daemon has it, so a refusal is ignored.
      const log = (entry) => rpc("browser.agent.log", { entry: { agent: "hud", origin, ...entry } }).catch(() => null);
      return new Promise((resolve) => {
        const decide = async (action) => {
          if (action.params?.optIn !== true) {
            handle.close();
            log({ action: "opt-in", status: "refused" });
            resolve({ ok: true, optIn: false });
            return;
          }
          const tree = captureAccessibilityTree(doc.body, { maxNodes: 2000 });
          let result;
          let via = "in-process";
          try {
            const reply = await rpc("capability.execute", { id: "m10", ...action.params, tree });
            result = reply.result;
            via = reply.via;
          } catch (err) {
            ui.toast(String(err.message ?? err), "err");
            resolve({ ok: false, error: String(err.message ?? err) });
            return;
          }
          const json = JSON.stringify(result, null, 2);
          const suspect = result?.injection?.suspected === true;
          log({ action: "read-page", status: suspect ? "suspect" : "applied", reason: suspect ? "possible prompt injection" : undefined });
          const fr = /^fr/i.test(String(win.navigator?.language ?? ""));
          const warning = suspect
            ? h(doc, "p", { class: "warn" }, fr ? "Cette page contient peut-être des instructions cachées pour les agents IA : relisez ce que l'agent propose avant de l'autoriser." : "This page may contain instructions hidden for AI agents: review what the agent proposes before allowing it.")
            : null;
          handle.setBody(...[warning].filter(Boolean), h(doc, "p", { class: "hint" }, `Compressed by ${via === "daemon" ? "the Rust daemon" : "the in-process slot"}.`), h(doc, "pre", {}, json));
          copyText(json).then((ok) => ok && ui.toast("Agent payload copied", "ok"));
          resolve({ ok: true, optIn: true, via });
        };
        const handle = ui.panel({
          slot: "m10",
          title: prompt.title,
          body: [h(doc, "p", {}, prompt.message), h(doc, "ul", {}, prompt.details.map((d) => h(doc, "li", { class: "hint" }, d)))],
          actions: prompt.actions.map((a) => ({ label: a.label, primary: a.id === "allow", onClick: () => decide(a) })),
          onClose: () => resolve({ ok: true, optIn: false }),
        });
      });
    },

    // A request from an AI agent (`browser.agent.act`), handed over by the
    // background: opt-in, m10 supervision, the user's confirmations, then
    // the allowed actions on the live page.
    "agent-act": async (params = {}) => {
      const agent = String(params.agent ?? "agent").slice(0, 40);
      const actions = Array.isArray(params.actions) ? params.actions : [];
      const lang = win.navigator?.language ?? "en";
      const fr = /^fr/i.test(lang);
      let denied = 0;
      let allowed = 0;
      // Show a prompt in the page (the background brings the tab forward
      // first) and resolve with the chosen action, "deny" when closed.
      const ask = (title, body, choices) =>
        send({ type: MSG.SHOW_TAB }).catch(() => null).then(
          () =>
            new Promise((resolve) => {
              let settled = false;
              const done = (choice) => {
                if (settled) return;
                settled = true;
                handle.close();
                resolve(choice);
              };
              const handle = ui.panel({
                slot: "m10",
                title,
                body,
                actions: choices.map((c) => ({ label: c.label, primary: c.id === "allow", onClick: () => done(c) })),
                onClose: () => done({ id: "deny" }),
              });
            }),
        );
      if (!((agentOptIns.get(agent) ?? 0) > Date.now())) {
        const prompt = buildOptInPrompt({ tabId: 1, origin: win.location.origin, lang, scope: { maxActions: 24, maxDepth: 16, expiresInMs: 300000 } });
        const who = fr ? `L'agent « ${agent} » demande à lire cette page et à y agir.` : `The agent "${agent}" asks to read this page and act on it.`;
        const choice = await ask(prompt.title, [h(doc, "p", {}, who), h(doc, "p", {}, prompt.message), h(doc, "ul", {}, prompt.details.map((d) => h(doc, "li", { class: "hint" }, d)))], prompt.actions);
        if (choice.params?.optIn !== true && choice.id !== "allow") {
          return { ok: true, optIn: false, url: win.location.href, title: doc.title, denied: 1, allowed: 0 };
        }
        agentOptIns.set(agent, Date.now() + 300000);
        allowed += 1;
      }
      const tree = captureAccessibilityTree(doc.body, { maxNodes: 4000, keepElements: true });
      const elements = elementsByIndex(tree);
      const base = { id: "m10", optIn: true, tree, actions, site: win.location.origin, tabId: 1, scope: { maxActions: 24, maxDepth: 16, expiresInMs: 300000 } };
      const run = async (extra) => (await rpc("capability.execute", { ...base, ...extra })).result;
      // Read the tree first: if the page changed since the agent's last
      // answer, nothing is applied and the fresh tree goes back.
      const view = await run({ actions: [] });
      const print = fingerprint(view?.tree ?? []);
      const answer = (result, extra = {}) => ({
        ok: true,
        optIn: true,
        url: win.location.href,
        title: doc.title,
        fingerprint: print,
        tree: result?.tree ?? [],
        injection: result?.injection,
        sitePermission: result?.sitePermission,
        denied,
        allowed,
        ...extra,
      });
      if (actions.length === 0) return answer(view, { dispatched: [], reads: [] });
      if (typeof params.fingerprint === "string" && params.fingerprint !== print) {
        return answer(view, { dispatched: actions.map((a, index) => ({ index, type: String(a?.type ?? ""), target: String(a?.target ?? ""), status: "rejected", reason: "page_changed" })), reads: [] });
      }
      let result = await run({});
      const waiting = pendingConfirmations(result);
      if (waiting.length) {
        const prompt = buildConfirmPrompt(result, lang);
        const typed = actions
          .map((a, i) => (waiting.includes(i) && a?.type === "type" ? `#${i} ${fr ? "texte" : "text"}: ${String(a.text ?? "").length} ${fr ? "caractères" : "characters"}` : null))
          .filter(Boolean);
        const choice = await ask(prompt.title, [h(doc, "p", {}, fr ? `Demandé par l'agent « ${agent} ».` : `Asked by the agent "${agent}".`), h(doc, "ul", {}, [...prompt.details, ...typed].map((d) => h(doc, "li", { class: "hint" }, d)))], prompt.actions);
        if (choice.id === "allow") {
          allowed += 1;
          result = await run({ confirm: waiting });
        } else {
          denied += 1;
        }
      }
      const reads = [];
      const dispatched = (result?.dispatched ?? []).map((d) => {
        if (d.status !== "applied") return d;
        const outcome = applyAction(elements[targetIndex(d.target)], actions[d.index], win, agentTyping);
        if (typeof outcome.text === "string") reads.push({ index: d.index, text: outcome.text });
        return outcome.ok ? d : { ...d, status: "failed", reason: outcome.error };
      });
      return answer(result, { dispatched, reads });
    },

    // The user undoes what agents typed on this page (sidebar › Agents).
    "agent-undo": async () => ({ ok: true, ...undoTyping(agentTyping, win), site: win.location.origin }),

    "slop-xray": async () => {
      const render = (report) => {
        const passwords = passwordAdvice(scanPasswordFields(doc));
        handle.setBody(
          h(doc, "div", { class: "row" }, h(doc, "span", { class: "score" }, String(report.score)), h(doc, "span", { class: `pill ${report.severity === "pass" ? "pass" : report.severity === "warn" ? "warn" : "fail"}` }, report.severity), h(doc, "span", { class: "hint" }, report.summary)),
          h(
            doc,
            "table",
            {},
            h(doc, "tr", {}, ["rule", "value", "threshold", ""].map((t) => h(doc, "th", {}, t))),
            report.checks.map((c) => h(doc, "tr", {}, h(doc, "td", {}, c.rule), h(doc, "td", {}, String(c.value)), h(doc, "td", {}, String(c.threshold)), h(doc, "td", {}, h(doc, "span", { class: `pill ${c.pass ? "pass" : "fail"}` }, c.pass ? "pass" : "fail")))),
          ),
          report.signals?.length ? h(doc, "ul", {}, report.signals.map((s) => h(doc, "li", { class: "hint" }, `${s.signal}: ${s.detail}`))) : null,
          passwords.length
            ? h(
                doc,
                "div",
                {},
                h(doc, "p", { class: "hint" }, `Password fields (advice, not scored): ${passwords.length}`),
                h(doc, "ul", {}, passwords.map((p) => h(doc, "li", { class: "hint" }, `${p.selector}: ${p.problem}; use autocomplete="${p.suggest}"`))),
              )
            : null,
        );
        last = report;
      };
      let last = null;
      const handle = ui.panel({
        slot: "m12",
        title: "Anti-slop X-Ray",
        actions: [
          {
            label: "Watch live",
            primary: true,
            onClick: () => {
              watcher?.stop();
              watcher = watchAudit(doc, { view: win, debounceMs: 300, onReport: render });
              ui.toast("Re-auditing on every DOM change", "ok");
            },
          },
          { label: "Copy report", onClick: () => copyText(JSON.stringify(last, null, 2)).then(() => ui.toast("Report copied", "ok")) },
          {
            label: "Copy as Markdown",
            onClick: () =>
              copyText(reportMarkdown(last, { url: win.location.href, date: new Date().toISOString().slice(0, 10) })).then(() => ui.toast("Markdown report copied", "ok")),
          },
        ],
        onClose: () => {
          watcher?.stop();
          watcher = null;
        },
      });
      const report = audit(scanPage(doc, { view: win }));
      render(report);
      return { ok: true, score: report.score, severity: report.severity };
    },

    "test-armory": async (params = {}) => {
      const form = lastEditable?.closest?.("form") ?? doc.activeElement?.closest?.("form") ?? doc.forms?.[0] ?? null;
      if (!form) {
        ui.toast("No form on this page", "warn");
        return { ok: false, error: "no form on this page" };
      }
      const r = fillForm(form, { seed: typeof params.seed === "string" ? params.seed : "oxidefox" });
      ui.toast(`Filled ${r.filled} field${r.filled === 1 ? "" : "s"} with deterministic test data`, "ok");
      return { ok: true, filled: r.filled };
    },

    "copy-url": async () => {
      const copied = await copyText(win.location.href);
      ui.toast(copied ? "URL copied" : "Clipboard unavailable", copied ? "ok" : "warn");
      return { ok: copied, url: win.location.href };
    },

    "clear-console": async () => {
      win.console.clear();
      ui.toast("Console cleared", "ok");
      return { ok: true };
    },
  };

  const onMessage = (message) => {
    if (!message || message.type !== MSG.ACTION) return undefined;
    const action = actions[message.action];
    if (!action) return Promise.resolve({ ok: false, error: `unknown page action '${message.action}'` });
    return action(message.params ?? {}).catch((err) => {
      ui.toast(`OxideFox: ${err?.message ?? err}`, "err", 5000);
      return { ok: false, error: String(err?.message ?? err) };
    });
  };
  if (env.listen !== false) browser.runtime.onMessage.addListener(onMessage);

  // On local dev servers, Ctrl/Cmd+K opens the bar in-page too (elsewhere it
  // would shadow the site's own shortcut; use Alt+K there).
  const local = isLocalOrigin(win.location);
  if (local) {
    doc.addEventListener(
      "keydown",
      (e) => {
        if (isToggleChord(e)) {
          e.preventDefault();
          actions["command-bar"]();
        }
      },
      true,
    );
    // Dev servers get the error pipe from the first error on.
    ensurePipe();
  }

  const stealAt = (element) => (element && element.nodeType === 1 ? showCapture(distillElement(element)) : null);
  const api = { actions, ui, local, handle: onMessage, stealAt };
  win.__oxidefoxHudBooted = api;
  return api;
}
