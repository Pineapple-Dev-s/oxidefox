// @ts-check
/**
 * vault.mjs
 *
 * The sidebar's Vault panel: browse, create, edit, pin and delete the m09
 * skills, rules and snippets. Entries live in storage.local (the HUD's own
 * vault) and are mirrored to the daemon (`vault.upsert` / `vault.remove`),
 * where agents search them and where they are kept between launches.
 */

import { h } from "../src/hud/overlay.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { openVault, vaultDraft } from "../src/hud/vault-store.mjs";

/**
 * Mount the vault editor into `root`.
 * @param {HTMLElement} root  an empty section
 * @param {{ send: (message: object) => Promise<any>, browser: any }} deps
 * @returns {{ refresh: () => Promise<void> }}
 */
export function mountVault(root, { send, browser }) {
  const doc = root.ownerDocument;
  /** @type {import("../src/hud/overlay.mjs").ElementMaker} */
  const el = (tag, attrs, ...children) => h(doc, tag, attrs, ...children);
  const mirror = (method, params) => send({ type: MSG.RPC, method, params }).catch(() => null);

  const search = el("input", { type: "search", id: "vault-q", placeholder: "Search the vault…", "aria-label": "Search the vault", autocomplete: "off" });
  const list = el("ul", { class: "list", id: "vault-list" });
  const status = el("p", { class: "muted", id: "vault-status", role: "status" });

  // The editor (hidden until New or Edit).
  const name = el("input", { id: "vault-name", type: "text", "aria-label": "Name", placeholder: "Name" });
  const kind = el(
    "select",
    { id: "vault-kind", "aria-label": "Kind" },
    el("option", { value: "snippet" }, "Snippet"),
    el("option", { value: "rule" }, "Rule"),
    el("option", { value: "skill" }, "Skill"),
  );
  const tags = el("input", { id: "vault-tags", type: "text", "aria-label": "Tags (comma-separated)", placeholder: "tags, comma, separated" });
  const body = el("textarea", { id: "vault-body", rows: "8", "aria-label": "Text", placeholder: "The text an agent or a field receives" });
  let editing = null;
  const editor = el(
    "form",
    { id: "vault-editor", class: "stack", hidden: "" },
    name,
    kind,
    tags,
    body,
    el(
      "div",
      { class: "row" },
      el("button", { type: "submit", id: "vault-save" }, "Save"),
      el("button", { type: "button", onclick: () => close() }, "Cancel"),
    ),
  );
  const close = () => {
    editor.hidden = true;
    editing = null;
  };
  const open = (entry = null) => {
    editing = entry?.name ?? null;
    name.value = entry?.name ?? "";
    kind.value = entry?.kind ?? "snippet";
    tags.value = (entry?.tags ?? []).join(", ");
    body.value = entry?.body ?? "";
    editor.hidden = false;
    name.focus();
  };

  editor.addEventListener("submit", async (event) => {
    event.preventDefault();
    const draft = vaultDraft({ name: name.value, kind: kind.value, tags: tags.value, body: body.value });
    if (draft.ok === false) {
      status.textContent = draft.error;
      return;
    }
    const vault = await openVault(browser.storage);
    if (editing && editing.toLowerCase() !== draft.entry.name.toLowerCase()) {
      vault.remove(editing);
      await mirror("vault.remove", { name: editing });
    }
    const saved = vault.add(draft.entry);
    if (saved.ok === false) {
      status.textContent = `Not saved: ${saved.reason}.`;
      return;
    }
    const shared = await mirror("vault.upsert", { entry: draft.entry });
    // The launcher answers saved: false when its copy could not be written
    // (full disk, read-only folder): agents see it only until it stops.
    const agents = !shared?.ok ? "" : shared.result?.saved === false ? " (agents see it until the launcher stops: its copy could not be written)" : " (agents see it too)";
    status.textContent = `Saved “${draft.entry.name}”${agents}.`;
    close();
    await paint();
  });

  const paint = async () => {
    const vault = await openVault(browser.storage);
    const found = vault.search(search.value, { limit: 30 });
    const results = Array.isArray(found?.results) ? found.results : [];
    list.replaceChildren(
      ...(results.length === 0
        ? [el("li", { class: "muted" }, "No entry matches.")]
        : results.map((r) => {
            const entry = vault.get(r.name) ?? r;
            return el(
              "li",
              {},
              el("b", {}, entry.name),
              el("div", { class: "muted" }, [entry.kind, ...(entry.tags ?? [])].filter(Boolean).join(" · ")),
              el(
                "div",
                { class: "row" },
                el("button", { type: "button", onclick: () => open(entry) }, "Edit"),
                el(
                  "button",
                  {
                    type: "button",
                    onclick: async () => {
                      const v = await openVault(browser.storage);
                      if (r.pinned) v.unpin(entry.name);
                      else v.pin(entry.name);
                      await paint();
                    },
                  },
                  r.pinned ? "Unpin" : "Pin",
                ),
                el(
                  "button",
                  {
                    type: "button",
                    onclick: async () => {
                      const v = await openVault(browser.storage);
                      const removed = v.remove(entry.name);
                      await mirror("vault.remove", { name: entry.name });
                      status.textContent = removed ? `Deleted “${entry.name}”.` : `“${entry.name}” is built in; it stays (unpin it to push it down).`;
                      await paint();
                    },
                  },
                  "Delete",
                ),
              ),
            );
          })),
    );
  };
  search.addEventListener("input", () => paint());

  root.replaceChildren(
    el("h2", { id: "h-vault" }, "Vault ", el("button", { type: "button", class: "mini", id: "vault-new", title: "New entry", onclick: () => open() }, "+ New")),
    search,
    editor,
    status,
    list,
  );
  return { refresh: paint };
}
