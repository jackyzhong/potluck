import { test } from "node:test";
import assert from "node:assert/strict";

import type { Expense, Split } from "@/src/lib/types";
import { convertCents, conversionInHome, conversionNote, homeGroupData } from "./conversion.ts";
import { groupCurrency, groupRate, groupRateDate, isGroupCurrency, ratesToLookUp, withHome } from "./groupCurrency.ts";
import { memberTotals, viewerLedger, type Payment } from "./ledger.ts";

const CAD = groupCurrency({ base_currency: "CAD" });
const USD = withHome(CAD, "USD", { USD: { rate: 0.7293, date: "2026-09-20" } });
const BACK = withHome(USD, "CAD", {});
const JPY = withHome(USD, "JPY", { JPY: { rate: 112.84, date: "2026-09-25" } });

const expense = (over: Partial<Expense>): Expense => ({
  id: "e1",
  ledger_id: "L",
  payer_id: "a",
  description: null,
  amount_cents: 10000,
  original_currency: "CAD",
  created_at: "2026-09-18T12:00:00.000Z",
  ...over
});
const halves = (id: string, cents: number): Split[] => [
  { expense_id: id, user_id: "a", amount_cents: Math.ceil(cents / 2) },
  { expense_id: id, user_id: "b", amount_cents: Math.floor(cents / 2) }
];
const payment = (over: Partial<Payment>): Payment => ({
  id: "p1",
  ledger_id: "L",
  payer_id: "b",
  payee_id: "a",
  amount_cents: 5000,
  original_currency: "CAD",
  note: null,
  created_at: "2026-09-19T12:00:00.000Z",
  ...over
});
const rows = (expenses: Expense[], payments: Payment[] = []) => ({
  memberOrder: ["a", "b"],
  expenses,
  splits: expenses.flatMap((e) => halves(e.id, e.amount_cents)),
  payments
});
/** What each expense and payment counts as in a group's home currency. */
const counts = (group: typeof CAD, r: ReturnType<typeof rows>) => {
  const home = homeGroupData({ currency: group, ...r });
  return [...home.expenses, ...home.payments].map((x) => x.amount_cents);
};

// CA$100, US$50 a card statement put at CA$71, ¥5,000 at a published rate, and
// one from after the group changed to US dollars.
const TRIP = rows(
  [
    expense({ id: "cad" }),
    expense({ id: "usd", amount_cents: 5000, original_currency: "USD", base_amount_cents: 7100, exchange_rate: 1.42, rate_source: "manual" }),
    expense({ id: "jpy", amount_cents: 5000, original_currency: "JPY", base_amount_cents: 4431, exchange_rate: 0.0088629, rate_source: "published", rate_date: "2026-09-18" }),
    expense({ id: "eur", amount_cents: 2000, original_currency: "EUR", base_amount_cents: 2350, exchange_rate: 1.175, rate_source: "published", rate_date: "2026-09-21", base_currency: "USD" }),
    expense({ id: "usd2", amount_cents: 2000, original_currency: "USD", base_currency: "USD" })
  ],
  [payment({}), payment({ id: "p2", original_currency: "USD" })]
);

test("a group that never changed its currency reads its rows as before", () => {
  assert.deepEqual(CAD, { home: "CAD", first: "CAD", rates: {} });
  assert.equal(isGroupCurrency(CAD, "USD"), false);
  assert.deepEqual(counts(CAD, rows([expense({}), TRIP.expenses[1]], [payment({})])), [10000, 7100, 5000]);
});

test("what was paid in the new home currency counts as exactly that", () => {
  const [cad, usd, jpy, eur, usd2, p1, p2] = counts(USD, TRIP);
  assert.equal(usd, 5000, "US$50 is US$50, whatever it came to in Canadian dollars");
  assert.equal(usd2, 2000);
  assert.equal(p2, 5000);
  assert.equal(cad, 7293);
  assert.equal(p1, 3647);
  assert.equal(jpy, convertCents(4431, 0.7293, "CAD", "USD"));
  assert.equal(eur, 2350, "already saved in US dollars");
});

test("changing back gives everything its old value to the cent", () => {
  const before = counts(CAD, rows(TRIP.expenses.slice(0, 3), [payment({})]));
  assert.deepEqual(before, [10000, 7100, 4431, 5000]);
  for (const group of [BACK, withHome(JPY, "CAD", {})]) {
    assert.deepEqual(counts(group, rows(TRIP.expenses.slice(0, 3), [payment({})])), before);
  }
  assert.deepEqual(counts(withHome(BACK, "USD", {}), TRIP), counts(USD, TRIP));
});

test("everyone still sums to zero, and the ledger ends on the balance, in every currency", () => {
  for (const group of [USD, BACK, JPY]) {
    const data = homeGroupData({ currency: group, ...TRIP });
    const totals = memberTotals(data);
    assert.equal(totals.a.net + totals.b.net, 0);
    assert.equal(viewerLedger(data, "a")[0].balanceAfterCents, totals.a.net);
  }
});

test("a debt paid off in one home currency stays paid off in the others", () => {
  const settled = rows([expense({})], [payment({ amount_cents: 5000 })]);
  // Paid in US dollars while the group was in them: half of CA$100 is US$36.47.
  const settledInUsd = rows([expense({})], [payment({ amount_cents: 3647, original_currency: "USD" })]);
  for (const group of [USD, BACK]) {
    for (const r of [settled, settledInUsd]) {
      const { net } = memberTotals(homeGroupData({ currency: group, ...r })).a;
      assert.ok(Math.abs(net) <= 1, `${group.home}: off by ${net}`);
    }
  }
});

test("the rate between two currencies is the same both ways, through the first one", () => {
  assert.equal(groupRate(USD, "CAD", "USD"), 0.7293);
  assert.ok(Math.abs(groupRate(JPY, "USD", "JPY") * groupRate(JPY, "JPY", "USD") - 1) < 1e-12);
  assert.ok(Math.abs(groupRate(JPY, "USD", "JPY") - 112.84 / 0.7293) < 1e-9);
  assert.equal(groupRateDate(USD, "USD", "CAD"), "2026-09-20");
  assert.equal(groupRateDate(JPY, "USD", "JPY"), null, "two lookups on two days");
});

test("only a currency that is new to the group needs a rate, unless today's is asked for", () => {
  assert.deepEqual(ratesToLookUp(CAD, "USD", false), ["USD"]);
  assert.deepEqual(ratesToLookUp(USD, "CAD", false), []);
  assert.deepEqual(ratesToLookUp(BACK, "USD", false), []);
  assert.deepEqual(ratesToLookUp(USD, "EUR", false), ["EUR"]);
  assert.deepEqual(ratesToLookUp(USD, "CAD", true), ["USD"]);
  assert.deepEqual(ratesToLookUp(BACK, "USD", true), ["USD"]);
  assert.deepEqual(ratesToLookUp(JPY, "USD", true), ["JPY", "USD"]);
});

test("old rows that count one for one keep doing so, in the first currency", () => {
  const old = rows(
    [expense({ amount_cents: 20000, original_currency: "EUR" })],
    [payment({ original_currency: "EUR", amount_cents: 1000 })]
  );
  assert.deepEqual(counts(CAD, old), [20000, 1000]);
  assert.deepEqual(counts(USD, old), [14586, 729]);
  assert.deepEqual(counts(BACK, old), [20000, 1000]);
  assert.equal(homeGroupData({ currency: BACK, ...old }).expenses[0].original?.converted, false);
});

test("conversionInHome gives the rate from what was paid to the home currency", () => {
  const [cad, usd, jpy] = TRIP.expenses;
  assert.equal(conversionInHome(cad, CAD), null);
  assert.equal(conversionInHome(usd, USD), null);
  assert.equal(conversionInHome(usd, BACK)?.baseCents, 7100);
  const own = conversionInHome(cad, USD);
  assert.deepEqual(own, { baseCents: 7293, rate: 0.7293, source: "group", rateDate: null, viaGroup: true });
  assert.equal(conversionNote(own!, "CAD", "USD", "2026-09-30"), "1 USD = 1.3712 CAD · the group's rate");
  // An expense with a rate of its own must not claim to be at the group's.
  const note = (e: Expense) => conversionNote(conversionInHome(e, JPY)!, "USD", "JPY", "2026-12-30").split(" · ")[1];
  assert.equal(note(usd), "from a total set by hand");
  assert.equal(note({ ...usd, rate_source: "published", rate_date: "2026-09-18" }), "from the Sep 18 rate");
  assert.equal(note({ ...usd, rate_source: "published", rate_date: "2026-12-30" }), "from today's rate");
  assert.equal(note(expense({ original_currency: "USD" })), "from one for one, before exchange rates");
  // The rate has to give the same total when it is applied to the amount.
  const yen = conversionInHome(jpy, USD)!;
  assert.equal(convertCents(5000, yen.rate, "JPY", "USD"), yen.baseCents);
  // Yen has no cents, and the first currency does.
  const oldYen = conversionInHome(expense({ amount_cents: 1000, original_currency: "JPY" }), USD)!;
  assert.equal(oldYen.baseCents, 729);
  assert.equal(convertCents(1000, oldYen.rate, "JPY", "USD"), 729);
});
