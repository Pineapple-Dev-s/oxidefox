# Third-party components

OxideFox itself is licensed under the [Mozilla Public License 2.0](LICENSE).
The Rust crates and the HUD have **no external code dependencies**:
everything under `crates/` and `browser-ui/` is original code using only the
Rust standard library and Web APIs, apart from the two fonts below. The release archives add the components
below. Their versions: `oxidefox version` on your machine (Gecko, the HUD
and uBlock Origin, which updates itself), and, for each release, its
CycloneDX SBOM (`oxidefox-<version>.cdx.json`) and `ENGINE-*.txt`.

| Component | Where | License | Source |
|---|---|---|---|
| Gecko engine (Firefox "unbranded" build) | `gecko/` in the release archives | [MPL-2.0](https://www.mozilla.org/MPL/2.0/) (some parts under compatible licenses, listed in `gecko/` → `about:license`) | [mozilla-firefox/firefox](https://github.com/mozilla-firefox/firefox), downloaded from Mozilla's Taskcluster index by `scripts/package-browser.py` |
| Firefox language packs (fr, de, es, it, …), brand strings renamed to OxideFox (so no longer Mozilla-signed) | `gecko/distribution/extensions/` | MPL-2.0 | [archive.mozilla.org](https://archive.mozilla.org/pub/firefox/releases/) (release, or the release candidates when the engine is newer) |
| uBlock Origin (installed at first start when `adblock` is on, never bundled) | the user's profile | [GPL-3.0](https://github.com/gorhill/uBlock/blob/master/LICENSE.txt) | [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/ublock-origin/), by Raymond Hill |
| Search engine definitions (DuckDuckGo, Qwant, Ecosia, …) | built into Gecko | MPL-2.0 | Gecko |
| Inter 4 (variable, latin and latin-ext subsets) | `browser-ui/src/design/fonts/` (in the HUD) | [SIL OFL 1.1](browser-ui/src/design/fonts/OFL-Inter.txt) | [rsms/inter](https://github.com/rsms/inter), subsets from the `@fontsource-variable/inter` npm package |
| Instrument Serif (regular and italic, latin) | `browser-ui/src/design/fonts/` (in the HUD) | [SIL OFL 1.1](browser-ui/src/design/fonts/OFL-InstrumentSerif.txt) | [Instrument-Serif](https://github.com/Instrument/instrument-serif), from the `@fontsource/instrument-serif` npm package |

The full notice of every library inside Gecko is shown by the browser
itself at `about:license`.

## Trademarks

"Firefox" and the Firefox logo are trademarks of the Mozilla Foundation.
OxideFox uses Mozilla's **unbranded** build, which carries no Mozilla
trademarks, and is not affiliated with or endorsed by Mozilla. "uBlock
Origin" belongs to its author.

## Thanks

To the Gecko and Firefox developers, and to Raymond Hill and the uBlock
Origin contributors. The preferences in `engine/prefs/oxidefox-hardened.js`
are Gecko's own, documented in its source; the hardening community around
Firefox (arkenfox, Betterfox) is a recommended read for anyone tuning them
further.
