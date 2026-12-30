import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("./service-worker.js", import.meta.url), "utf8");

test("the build can give the cache its own name", () => {
  // src/app/sw.js/route.ts replaces the first match. Anywhere else but the
  // CACHE line and every build would share one cache, and never update it.
  assert.equal(source.split("__VERSION__").length, 2);
  assert.match(source, /^const CACHE = "potluck-__VERSION__";$/m);
});

test("it recognises the addresses that open a group", () => {
  const context = vm.createContext({ self: { addEventListener() {} }, decodeURIComponent });
  vm.runInContext(source, context);
  const groupIn = (path: string) => {
    const found = vm.runInContext(`groupIn(${JSON.stringify(path)})`, context);
    return found && { ...found };
  };
  assert.deepEqual(groupIn("/g/Otter-Lantern%20maple-brave"), { letters: "otterlanternmaplebrave" });
  assert.deepEqual(groupIn("/ledger/18980DF5-7033-5f77-b0ba-058f52113ec3"), {
    id: "18980df5-7033-5f77-b0ba-058f52113ec3"
  });
  for (const other of ["/", "/groups", "/g/", "/g/a-b-c-d/app.webmanifest", "/create-group", "/g/%E0%A4%A"]) {
    assert.equal(groupIn(other), null, other);
  }
});
