import { test } from "node:test";
import assert from "node:assert/strict";
import { LISTED_MODES, listedHost, listedSites, onlyListed, withOnlyListed, withSite, withoutSite } from "../src/hud/agent-sites-model.mjs";

test("the switch is the catch-all rule set to deny (I07)", () => {
  assert.equal(onlyListed({ "*": "deny" }), true);
  assert.equal(onlyListed({ "*": "read" }), false);
  assert.equal(onlyListed(null), false);
  assert.equal(onlyListed(["deny"]), false);
  assert.equal(onlyListed({ "*": ["deny"] }), false);
  assert.deepEqual(withOnlyListed({ "github.com": "ask" }, true), { "github.com": "ask", "*": "deny" });
  assert.deepEqual(withOnlyListed({ "*": "deny", "github.com": "ask" }, false), { "github.com": "ask" });
  assert.deepEqual(withOnlyListed({ "*": "read" }, false), { "*": "read" }, "a * rule the user chose stays");
  const rules = { "*": "deny" };
  withOnlyListed(rules, false);
  assert.deepEqual(rules, { "*": "deny" }, "never changed in place");
});

test("a page is listed under its exact host; banks and payment pages never", () => {
  assert.deepEqual(LISTED_MODES, ["confirm_all", "read", "ask"]);
  assert.equal(listedHost("https://Docs.GitHub.com:8443/x?y#z"), "docs.github.com");
  assert.equal(listedHost("http://[::1]:3000/"), "::1");
  assert.equal(listedHost("file:///C:/x.html"), null);
  assert.equal(listedHost("not a url"), null);
  assert.deepEqual(withSite({ "*": "deny" }, "https://github.com/a/b"), { rules: { "*": "deny", "github.com": "confirm_all" }, host: "github.com" });
  assert.deepEqual(withSite(undefined, "https://github.com/", "ask").rules, { "github.com": "ask" });
  assert.deepEqual(withSite({}, "about:blank"), { error: "only web pages (http or https) can be listed" });
  assert.deepEqual(withSite({}, "https://github.com/", "deny"), { error: "the mode is one of confirm_all, read, ask" });
  assert.deepEqual(withSite({}, "https://www.paypal.com/"), { error: "agents never act on a bank or payment service; it cannot be listed" });
  assert.deepEqual(withSite({}, "https://checkout.stripe.com/c/pay/x"), { error: "agents never act on a payment page; it cannot be listed" });
});

test("rules are removed one by one; the switch stays; the list is sorted", () => {
  assert.deepEqual(withoutSite({ "*": "deny", "github.com": "ask", "a.org": "read" }, "github.com"), { "*": "deny", "a.org": "read" });
  assert.deepEqual(withoutSite({ "*": "deny" }, "*"), { "*": "deny" });
  assert.deepEqual(listedSites({ "*": "deny", "z.org": "ask", "a.org": "read" }), [
    { pattern: "a.org", mode: "read" },
    { pattern: "z.org", mode: "ask" },
  ]);
  assert.deepEqual(listedSites(undefined), []);
  assert.deepEqual(listedSites("ab"), [], "a string is no rules");
});
