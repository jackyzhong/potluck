import { test } from "node:test";
import assert from "node:assert/strict";

import { carryQuery, groupPath, linkLetters, pathFromTyped } from "./groupLink.ts";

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

test("a group can be opened by its words or by a whole link", () => {
  const PATH = "/g/otter-lantern-maple-brave";
  for (const typed of [
    "otter lantern maple brave",
    " Otter  Lantern, Maple, Brave. ",
    "otter-lantern-maple-brave",
    "/g/otter-lantern-maple-brave",
    "https://example.com/g/Otter-Lantern-Maple-Brave?tab=balances#add=1",
    "Join us! https://example.com/g/otter-lantern-maple-brave",
    "https://example.com/g/otter%20lantern%20maple%20brave"
  ]) {
    assert.equal(pathFromTyped(typed), PATH, typed);
  }
  assert.equal(
    pathFromTyped("https://example.com/ledger/18980DF5-7033-5f77-b0ba-058f52113ec3?e=1"),
    "/ledger/18980df5-7033-5f77-b0ba-058f52113ec3"
  );
});

test("anything else typed there goes nowhere", () => {
  for (const typed of ["", "otter", "https://example.com/", "/ledger/123", "javascript:alert(1)", "//evil.example/x"]) {
    assert.equal(pathFromTyped(typed), null, typed);
  }
});
