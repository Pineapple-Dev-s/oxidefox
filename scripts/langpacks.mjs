/**
 * The interface languages OxideFox promises (Q01): the language packs the
 * packager bundles (`LANGPACKS` in scripts/package-browser.py) plus
 * English, and which of them the engine is missing.
 */

/**
 * The locales of `LANGPACKS = [...]` in package-browser.py, plus en-US.
 * @param {string} python the packager's source
 * @returns {string[]}
 */
export function promisedLocales(python) {
  const list = /^LANGPACKS\s*=\s*\[([^\]]*)\]/m.exec(String(python ?? ""));
  if (!list) return [];
  return ["en-US", ...[...list[1].matchAll(/"([A-Za-z]{2,3}(?:-[A-Za-z]{2})?)"/g)].map((m) => m[1])];
}

/**
 * The promised locales the engine does not offer.
 * @param {string[]} available `Services.locale.availableLocales`
 * @param {string[]} promised
 * @returns {string[]}
 */
export function missingLocales(available, promised) {
  const have = new Set((available ?? []).map((l) => String(l).toLowerCase()));
  return promised.filter((l) => !have.has(l.toLowerCase()));
}
