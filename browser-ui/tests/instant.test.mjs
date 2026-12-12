import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { evaluate, formatNumber, convert, timeIn, instantAnswer, CITIES } from "../src/hud/instant-model.mjs";

test("calculator: precedence, powers, functions, percentages, and never eval", async () => {
  assert.equal(evaluate("2+2*3"), 8);
  assert.equal(evaluate("(1+2)^3/4"), 6.75);
  assert.equal(evaluate("2^3^2"), 512, "powers bind to the right");
  assert.equal(evaluate("-2^2"), -4);
  assert.equal(evaluate("2^-1"), 0.5);
  assert.equal(evaluate("2,5 * 4"), 10, "a decimal comma");
  assert.equal(evaluate("3x4"), 12);
  assert.equal(evaluate("6 ÷ 4"), 1.5);
  assert.equal(evaluate("sqrt(16) + abs(-2)"), 6);
  assert.ok(Math.abs(evaluate("2pi") - 2 * Math.PI) < 1e-12, "implicit product");
  assert.equal(evaluate("100 + 20%"), 120);
  assert.equal(evaluate("100 - 10 %"), 90);
  assert.equal(Number(evaluate("20 % * 3").toFixed(10)), 0.6);
  assert.equal(evaluate("10 % 3"), 1, "a modulo between numbers");
  assert.equal(evaluate("= 7 * 6"), 42);
  for (const bad of ["alert(1)", "2 +", "(1", "1)", "constructor", "2 ** ** 3", "1/0", "x".repeat(200), "((((((((((((((((((((((((((((((((((1))))))))))))))))))))))))))))))))))"]) {
    assert.equal(evaluate(bad), null, bad);
  }
  const src = await readFile(new URL("../src/hud/instant-model.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\beval\(|new Function/);
});

test("numbers are written for people, in the page's language", () => {
  assert.equal(formatNumber(0.1 + 0.2, "en"), "0.3");
  assert.equal(formatNumber(1234.5, "fr").replace(/\s/g, " "), "1 234,5");
  assert.equal(formatNumber(1 / 3, "en"), "0.3333333333");
  assert.match(formatNumber(2 ** 60, "en"), /e\+18$/);
});

test("conversions: length, mass, temperature, data, speed, in French or English", () => {
  assert.equal(convert("10 km en miles", "fr").text, "10 km = 6,213712 mi");
  assert.equal(convert("72 °F in C").text, "72 °F = 22.22222 °C");
  assert.equal(convert("0 c to k").value, 273.15);
  assert.equal(convert("1,5 Go en Mo", "fr").value, 1500);
  assert.equal(convert("1 GiB to MB").value, 1073.741824);
  assert.equal(Number(convert("5 lb to kg").value.toFixed(8)), 2.26796185);
  assert.equal(Math.round(convert("100 km/h en mph").value * 100) / 100, 62.14);
  assert.equal(convert("10 in to cm").value, 25.4);
  assert.equal(convert("3 jours en heures", "fr").value, 72);
  assert.equal(convert("10 km en kg"), null, "different kinds do not convert");
  assert.equal(convert("10 km en km"), null);
  assert.equal(convert("rust in action"), null);
});

test("the time in a city, from its time zone", () => {
  const now = new Date("2026-12-02T15:00:00Z");
  assert.equal(timeIn("heure à Tokyo", now, "fr").time, "00:00");
  assert.equal(timeIn("quelle heure est-il à Pointe-à-Pitre ?", now, "fr").city, "Pointe-à-Pitre");
  assert.equal(timeIn("time in new york", now, "en").time, "10:00");
  assert.match(timeIn("tokyo time", now, "en").text, /UTC\+9/);
  assert.equal(timeIn("heure à Atlantis", now, "fr"), null);
  for (const zone of new Set(Object.values(CITIES))) assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: zone }), zone);
});

test("instant answers stay out of ordinary searches", () => {
  assert.equal(instantAnswer("2024"), null, "a year is a search");
  assert.equal(instantAnswer("2024-01-01"), null, "a date is a search");
  assert.equal(instantAnswer("0590-12-34"), null, "a phone number is a search");
  assert.equal(instantAnswer("covid-19"), null);
  assert.equal(instantAnswer("pi"), null);
  assert.equal(instantAnswer("rust async runtime"), null);
  assert.equal(instantAnswer("2+2").kind, "calc");
  assert.equal(instantAnswer("10 km in mi").kind, "convert");
  assert.equal(instantAnswer("heure à Paris", { lang: "fr" }).kind, "time");
});

test("the search page shows the instant answer without sending anything for it", async () => {
  const page = await readFile(new URL("../pages/search.mjs", import.meta.url), "utf8");
  assert.match(page, /instantAnswer\(query/);
  const html = await readFile(new URL("../pages/search.html", import.meta.url), "utf8");
  assert.match(html, /id="instant"[^>]*aria-live="polite"/);
});
