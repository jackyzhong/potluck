import { test } from "node:test";
import assert from "node:assert/strict";

import { carryQuery, groupPath, linkLetters } from "./groupLink.ts";

const LETTERS = "otterlanternmaplebrave";

test("a link works however it is typed", () => {
  for (const typed of [
    "otter-lantern-maple-brave",
    "Otter-Lantern-Maple-Brave",
    "otter%20lantern%20maple%20brave",
    "otter+lantern+maple+brave",
    "otter_lantern_maple_brave",
    "otterlanternmaplebrave",
    "otter-lantern-maple-brave.",
    " otter  lantern maple brave "
  ]) {
    assert.equal(linkLetters(typed), LETTERS, typed);
  }
});

test("what can't be a link is refused without looking it up", () => {
  for (const bad of ["", "a", "one-two-tri", "otter-lantern-maple-brave1", "wp-login.php?x", "%E0%A4%A", "é".repeat(20), "a".repeat(33), "-".repeat(200)]) {
    assert.equal(linkLetters(bad), null, bad);
  }
});

test("carryQuery keeps every parameter", () => {
  assert.equal(carryQuery({}), "");
  assert.equal(carryQuery({ panel: "members", none: undefined }), "?panel=members");
  assert.equal(carryQuery({ e: ["a", "b"], q: "x y" }), "?e=a&e=b&q=x+y");
});

test("groupPath", () => {
  assert.equal(groupPath("otter-lantern-maple-brave"), "/g/otter-lantern-maple-brave");
});
