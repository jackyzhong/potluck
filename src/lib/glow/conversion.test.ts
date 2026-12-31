import { test } from "node:test";
import assert from "node:assert/strict";

import type { Expense, Split } from "@/src/lib/types";
import {
  allocateCents,
  conversionKind,
  conversionNote,
  convertCents,
  homeGroupData,
  homeShares,
  impliedRate,
  keptBaseCents,
  looksOff,
  rateDayText,
  rateText,
  storedConversion,
  type StoredConversion
} from "./conversion.ts";
import { groupCurrency } from "./groupCurrency.ts";

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

function makeRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

// ---------- arithmetic ----------

test("convertCents allows for each currency's decimals", () => {
  assert.equal(convertCents(10000, 1.4123, "USD", "CAD"), 14123); // $100.00
  assert.equal(convertCents(5000, 0.0088629, "JPY", "CAD"), 4431); // ¥5,000 = CA$44.31
  assert.equal(convertCents(4431, 112.83, "CAD", "JPY"), 4999); // CA$44.31 = ¥4,999.497
  assert.equal(convertCents(100000, 0.0000545, "VND", "CAD"), 545); // ₫100,000 = CA$5.45
  assert.equal(convertCents(1000, 0.105, "JPY", "KRW"), 105);
});

test("convertCents rounds half up, with no float noise", () => {
  assert.equal(convertCents(100, 1.005, "USD", "CAD"), 101); // 1.005 * 100 is 100.49999 in floats
  assert.equal(convertCents(1, 0.5, "USD", "CAD"), 1);
  assert.equal(convertCents(1, 0.49, "USD", "CAD"), 0);
  assert.equal(convertCents(1_000_000_000, 1.37, "USD", "CAD"), 1_370_000_000);
});

test("impliedRate is the rate that gives the typed total back", () => {
  assert.equal(impliedRate(10000, 14500, "USD", "CAD"), 1.45);
  assert.equal(impliedRate(5000, 4500, "JPY", "CAD"), 0.009);
  for (const [cents, base, from, to] of [
    [333, 457, "USD", "CAD"],
    [123456, 1099, "JPY", "CAD"],
    [99999, 1, "VND", "CAD"],
    [1299, 1466, "CAD", "JPY"]
  ] as const) {
    assert.equal(convertCents(cents, impliedRate(cents, base, from, to), from, to), base);
  }
});

test("allocateCents always adds up, and gives odd cents to the largest remainder first", () => {
  assert.deepEqual(allocateCents(22391, [8172, 8172]), [11196, 11195]);
  assert.deepEqual(allocateCents(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocateCents(10, [0, 5, 0]), [0, 10, 0]);
  assert.deepEqual(allocateCents(2, [1, 1, 1, 1]), [1, 1, 0, 0]);
  assert.deepEqual(allocateCents(100, [1, 2]), [33, 67]);
  assert.deepEqual(allocateCents(5, []), []);
  assert.deepEqual(allocateCents(5, [0, 0]), [0, 0]);

  const rnd = makeRandom(7);
  for (let i = 0; i < 2000; i++) {
    const parts = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => Math.floor(rnd() * 90000));
    parts[0] += 1;
    const total = 1 + Math.floor(rnd() * 5_000_000);
    const out = allocateCents(total, parts);
    assert.equal(sum(out), total);
    // Nobody is more than one cent from their exact proportion.
    out.forEach((c, j) => assert.ok(Math.abs(c - (total * parts[j]) / sum(parts)) < 1.0001));
  }
});

test("homeShares decides leftover cents by ledger order, whatever order the shares came in", () => {
  const order = ["a", "b", "c"];
  assert.deepEqual(homeShares(100, { c: 1, b: 1, a: 1 }, order), { a: 34, b: 33, c: 33 });
  assert.deepEqual(homeShares(100, { gone: 1, c: 1, a: 1 }, order), { a: 34, c: 33, gone: 33 });
});

// ---------- rows ----------

const row = (over: Partial<Expense>): Expense => ({
  id: "e1",
  ledger_id: "L",
  payer_id: "a",
  description: "Ramen",
  amount_cents: 5000,
  original_currency: "JPY",
  created_at: "2026-09-18T12:00:00.000Z",
  ...over
});
const RATE = { base_amount_cents: 4431, exchange_rate: 0.0088629, rate_source: "published", rate_date: "2026-09-18" } as const;
const group = (expenses: Expense[], splits: Split[], memberOrder = ["a", "b", "c"]) =>
  homeGroupData({ currency: groupCurrency({ base_currency: "CAD" }), memberOrder, expenses, splits, payments: [] });

test("homeGroupData turns a converted expense and its shares into home currency", () => {
  const splits = [
    { expense_id: "e1", user_id: "c", amount_cents: 1666 },
    { expense_id: "e1", user_id: "a", amount_cents: 1667, weight: 2 },
    { expense_id: "e1", user_id: "b", amount_cents: 1667 }
  ];
  const data = group([row(RATE)], splits);
  const [expense] = data.expenses;
  assert.equal(expense.amount_cents, 4431);
  assert.deepEqual(expense.original, { cents: 5000, currency: "JPY", converted: true });
  assert.ok(!("original_currency" in expense) && !("base_amount_cents" in expense));
  assert.equal(sum(data.splits.map((s) => s.amount_cents)), 4431);
  // Same cents whichever order the database returns the rows in.
  const byUser = (d: typeof data) => Object.fromEntries(d.splits.map((s) => [s.user_id, s.amount_cents]));
  assert.deepEqual(byUser(group([row(RATE)], [...splits].reverse())), byUser(data));
  assert.equal(data.splits.find((s) => s.user_id === "a")?.weight, 2);
  // The rows passed in are left alone: editing and undo read them.
  assert.equal(splits[0].amount_cents, 1666);
});

test("numbers the database returns as text still convert", () => {
  const asText = { ...RATE, base_amount_cents: "4431", exchange_rate: "0.0088629" } as unknown as Partial<Expense>;
  assert.equal(group([row(asText)], []).expenses[0].amount_cents, 4431);
  assert.equal(storedConversion(row(asText))?.rate, 0.0088629);
});

test("home-currency expenses pass through, and old foreign ones go on counting one for one", () => {
  const splits = [{ expense_id: "e1", user_id: "b", amount_cents: 5000 }];
  const home = group([row({ original_currency: "CAD" })], splits);
  assert.equal(home.expenses[0].amount_cents, 5000);
  assert.equal(home.expenses[0].original, null);
  assert.deepEqual(home.splits, splits);

  const old = group([row({ original_currency: "USD" })], splits);
  assert.equal(old.expenses[0].amount_cents, 5000);
  assert.deepEqual(old.expenses[0].original, { cents: 5000, currency: "USD", converted: false });
  assert.deepEqual(old.splits, splits);
});

// ---------- saving ----------

const published: StoredConversion = { baseCents: 14123, rate: 1.4123, source: "published", rateDate: "2026-09-18" };
const manual: StoredConversion = { baseCents: 1000, rate: 0.333333333333, source: "manual", rateDate: null };

test("keeping a rate leaves an untouched total alone and converts a changed one", () => {
  assert.equal(keptBaseCents(published, 10000, 10000, "USD", "CAD"), 14123);
  assert.equal(keptBaseCents(published, 10000, 20000, "USD", "CAD"), 28246);
  // A typed total comes back to the cent even though its rate was rounded.
  assert.equal(keptBaseCents(manual, 3000, 3000, "USD", "CAD"), 1000);
  assert.equal(keptBaseCents(null, 3000, 4000, "USD", "CAD"), 4000);
});

test("conversionKind: a new expense", () => {
  const base = { currency: "USD", homeCurrency: "CAD", day: "2026-09-18", typed: null, wantsPublished: false, stored: null };
  assert.equal(conversionKind(base), "published");
  assert.equal(conversionKind({ ...base, currency: "CAD" }), "none");
  assert.equal(conversionKind({ ...base, currency: "CAD", typed: "12" }), "none");
  assert.equal(conversionKind({ ...base, typed: "" }), "typed");
});

test("conversionKind: editing keeps the rate until something it depends on changes", () => {
  const stored = { currency: "USD", day: "2026-09-18", conversion: published };
  const base = { currency: "USD", homeCurrency: "CAD", day: "2026-09-18", typed: null, wantsPublished: false, stored };
  assert.equal(conversionKind(base), "keep");
  assert.equal(conversionKind({ ...base, day: "2026-09-19" }), "published");
  assert.equal(conversionKind({ ...base, currency: "EUR" }), "published");
  assert.equal(conversionKind({ ...base, wantsPublished: true }), "published");
  assert.equal(conversionKind({ ...base, typed: "140" }), "typed");
  // A total someone typed, or an old expense at one for one, has nothing to do with the date.
  for (const conversion of [manual, null]) {
    const s = { ...stored, conversion };
    assert.equal(conversionKind({ ...base, stored: s, day: "2026-09-19" }), "keep");
    assert.equal(conversionKind({ ...base, stored: s, currency: "EUR" }), "published");
    assert.equal(conversionKind({ ...base, stored: s, wantsPublished: true }), "published");
  }
});

// ---------- wording ----------

test("rates read the way round that keeps the number at 1 or more", () => {
  assert.equal(rateText(1.4123, "USD", "CAD"), "1 USD = 1.4123 CAD");
  assert.equal(rateText(0.0088629, "JPY", "CAD"), "1 CAD = 112.83 JPY");
  assert.equal(rateText(17650.4, "CAD", "VND"), "1 CAD = 17,650 VND");
  assert.equal(rateText(1, "USD", "CAD"), "1 USD = 1 CAD");
});

test("a rate's day", () => {
  assert.equal(rateDayText("2026-09-18", "2026-11-13"), "Sep 18 rate");
  assert.equal(rateDayText("2025-09-18", "2026-11-13"), "Sep 18, 2025 rate");
  assert.equal(rateDayText("2026-11-13", "2026-11-13"), "today's rate");
});

test("conversionNote says where a rate came from", () => {
  assert.equal(conversionNote(published, "USD", "CAD", "2026-11-13"), "1 USD = 1.4123 CAD · Sep 18 rate");
  assert.equal(conversionNote(manual, "USD", "CAD", "2026-11-13"), "1 CAD = 3 USD · set by hand");
});

test("looksOff flags slips, not a card's margin", () => {
  assert.equal(looksOff(4500, 4431), false);
  assert.equal(looksOff(4800, 4431), false);
  assert.equal(looksOff(443, 4431), true);
  assert.equal(looksOff(44310, 4431), true);
  assert.equal(looksOff(500, 0), false);
});
