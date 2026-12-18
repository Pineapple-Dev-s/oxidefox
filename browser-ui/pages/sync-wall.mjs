// @ts-check
/**
 * sync-wall.mjs — the m06 responsive sync wall as an extension page.
 * Opened by the `sync-wall` command with `?url=<the active tab>`.
 */

import { createSyncWall, PRESET_SETS } from "../src/capabilities/m06-responsive-sync-wall/index.mjs";
import { applyProfileTheme } from "../src/hud/page-theme.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const $ = (sel) => document.querySelector(sel);

// The profile's theme and accent, like the other pages.
applyProfileTheme(document, globalThis.browser).catch(() => {});
const params = new URLSearchParams(location.search);
let wall = null;

for (const name of Object.keys(PRESET_SETS)) {
  const option = document.createElement("option");
  option.value = name;
  option.textContent = name;
  $("#preset").append(option);
}
$("#preset").value = params.get("preset") ?? "default";
$("#url").value = params.get("url") ?? "http://localhost:3000/";

function load() {
  let url;
  try {
    url = new URL($("#url").value);
  } catch {
    $("#notes").textContent = "Enter an absolute http(s) URL.";
    return;
  }
  if (!/^https?:$/.test(url.protocol)) {
    $("#notes").textContent = "Only http(s) pages can be framed.";
    return;
  }
  wall?.destroy();
  $("#wall").replaceChildren();
  wall = createSyncWall($("#wall"), {
    url: url.href,
    preset: $("#preset").value,
    sync: "scroll+pointer+input",
    onChange: (state) => {
      const cross = state.crossOrigin?.length ? ` Scroll/pointer sync is unavailable for cross-origin panes (${state.crossOrigin.join(", ")}): browsers isolate them from extension pages.` : "";
      $("#notes").textContent = `${state.viewports.length} viewports · master ${state.master}.${cross} Pages that send X-Frame-Options or frame-ancestors cannot be framed.`;
    },
  });
  history.replaceState(null, "", `?url=${encodeURIComponent(url.href)}&preset=${encodeURIComponent($("#preset").value)}`);
}

$("#go").addEventListener("click", load);
$("#url").addEventListener("keydown", (e) => e.key === "Enter" && load());
load();
