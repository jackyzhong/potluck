import { test } from "node:test";
import assert from "node:assert/strict";

import { bucketsFor, RATE_LIMITS, slowDownMessage, visitorAddress } from "./rateLimit.ts";

const G = "abcdefab-1111-4111-8111-111111111111";
const names = (kind: Parameters<typeof bucketsFor>[0]) => bucketsFor(kind, "a", G).map((b) => b.key.split(":")[0]);

test("each kind of request counts against the right buckets", () => {
  assert.deepEqual(names("write"), ["write", "group", "address", "addressDay"]);
  assert.deepEqual(names("delete"), ["delete", "group", "address", "addressDay"]);
  assert.deepEqual(names("createGroup"), ["createGroup", "address", "addressDay"]);
  assert.deepEqual(names("rate"), ["rate"]);
  assert.deepEqual(names("wrongLink"), ["wrongLink"]);
});

test("other people's writes can't block an undo", () => {
  assert.deepEqual(names("undo"), ["undo", "addressDay"]);
});

test("a group id counts the same in any case, or changing it would dodge the limit", () => {
  assert.deepEqual(bucketsFor("write", "a", G.toUpperCase()), bucketsFor("write", "a", G));
});

test("different visitors and groups are counted apart", () => {
  const key = (address: string, group: string) => bucketsFor("write", address, group)[0].key;
  assert.notEqual(key("a", G), key("b", G));
  assert.notEqual(key("a", G), key("a", G.replace("1111", "2222")));
});

test("every bucket refills within a day, which is when idle rows are deleted", () => {
  for (const [name, limit] of Object.entries(RATE_LIMITS)) {
    assert.ok(limit.burst * limit.refillSeconds <= 86_400, name);
  }
});

test("visitorAddress reads IPv4, and only the first address in the header", () => {
  assert.equal(visitorAddress("203.0.113.7"), "203.0.113.7");
  assert.equal(visitorAddress(" 203.0.113.7 , 10.0.0.1"), "203.0.113.7");
  assert.equal(visitorAddress("::ffff:203.0.113.7"), "203.0.113.7");
});

test("visitorAddress groups IPv6 by /64, however it is written", () => {
  const home = "2001:db8:1:2::/64";
  assert.equal(visitorAddress("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), home);
  assert.equal(visitorAddress("2001:0DB8:0001:0002::1"), home);
  assert.equal(visitorAddress("2001:db8:1:2::"), home);
  assert.notEqual(visitorAddress("2001:db8:1:3::1"), home);
  assert.equal(visitorAddress("::1"), "0:0:0:0::/64");
  assert.equal(visitorAddress("fe80::1%en0"), "fe80:0:0:0::/64");
  assert.equal(visitorAddress("64:ff9b::203.0.113.7"), "64:ff9b:0:0::/64");
});

test("visitorAddress gives nothing for a header it can't read", () => {
  for (const bad of [null, "", "unknown", "999.1.1.1", "2001:db8"]) assert.equal(visitorAddress(bad), null);
});

test("slowDownMessage reads naturally", () => {
  assert.equal(slowDownMessage(1), "That's a lot at once. Try again in 1 second.");
  assert.equal(slowDownMessage(8), "That's a lot at once. Try again in 8 seconds.");
  assert.equal(slowDownMessage(600), "That's a lot at once. Try again in 10 minutes.");
});
