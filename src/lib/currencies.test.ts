import { test } from "node:test";
import assert from "node:assert/strict";

import { CURRENCIES, CURRENCY_LIST, currencyDecimals, pickerCurrencies } from "./currencies.ts";

test("every currency has a unique ISO code, a name and a known number of decimals", () => {
  assert.equal(new Set(CURRENCY_LIST.map((c) => c.code)).size, CURRENCY_LIST.length);
  for (const c of CURRENCY_LIST) {
    assert.match(c.code, /^[A-Z]{3}$/);
    assert.ok(c.name.length > 2, c.code);
    assert.ok(c.decimals === 0 || c.decimals === 2, c.code);
    assert.equal(CURRENCIES[c.code], c);
  }
});

test("decimals say what a stored integer means, so these must never change", () => {
  const whole = CURRENCY_LIST.filter((c) => c.decimals === 0).map((c) => c.code);
  assert.deepEqual(whole.sort(), ["CLP", "COP", "HUF", "IDR", "ISK", "JPY", "KHR", "KRW", "LAK", "VND"]);
  assert.equal(currencyDecimals("CAD"), 2);
  assert.equal(currencyDecimals("JPY"), 0);
  // Unknown codes and inherited object keys fall back to 2.
  assert.equal(currencyDecimals("XYZ"), 2);
  assert.equal(currencyDecimals("toString"), 2);
});

test("the picker puts the group's own currencies first, each once", () => {
  const codes = pickerCurrencies(["THB", "JPY", "THB", "XYZ"]).map((c) => c.code);
  assert.deepEqual(codes.slice(0, 4), ["THB", "JPY", "CAD", "USD"]);
  assert.equal(codes.length, CURRENCY_LIST.length);
  assert.equal(new Set(codes).size, codes.length);
});

test("the picker searches codes from their start and names anywhere", () => {
  const find = (q: string) => pickerCurrencies(["CAD"], q).map((c) => c.code);
  assert.deepEqual(find("jp"), ["JPY"]);
  assert.deepEqual(find(" YEN "), ["JPY"]);
  assert.ok(find("dollar").includes("HKD"));
  assert.deepEqual(find("zd"), []); // not the middle of a code (NZD)
  assert.deepEqual(find("zzz"), []);
});
