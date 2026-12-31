import { test } from "node:test";
import assert from "node:assert/strict";

import {
  getMemberBreakdown,
  getNetBalances,
  getSimplifiedDebts,
  getUnsimplifiedDebts,
  type Debt,
  type Payment
} from "./balances.ts";
import { convertCents, homeGroupData, type HomeExpense, type HomePayment } from "./glow/conversion.ts";
import { groupCurrency } from "./glow/groupCurrency.ts";
import type { Expense, Split } from "@/src/lib/types";

type Ledger = {
  users: string[];
  expenses: HomeExpense[];
  splits: Split[];
  payments: HomePayment[];
};

const HOME = "CAD";
const HOME_ONLY = groupCurrency({ base_currency: HOME });
const RATES: Record<string, number> = { USD: 1.37, JPY: 0.0091 };

/** A stored expense as the app saves it: foreign ones carry their converted total. */
function stored(row: Pick<Expense, "id" | "payer_id" | "amount_cents" | "original_currency"> & Partial<Expense>): Expense {
  const rate = RATES[row.original_currency];
  const conversion = rate && {
    base_amount_cents: Math.max(1, convertCents(row.amount_cents, rate, row.original_currency, HOME)),
    exchange_rate: rate,
    rate_source: "published" as const,
    rate_date: "2026-02-01"
  };
  return {
    ledger_id: "L",
    description: row.id,
    created_at: "2026-02-01T00:00:00.000Z",
    ...conversion,
    ...row
  };
}

// Deterministic PRNG so a failure can be reproduced from its seed.
function makeRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const CURRENCIES = [HOME, ...Object.keys(RATES)];

// Every invariant below runs over mixed currencies. The rows go through
// homeGroupData first, as they do in the app.
function randomLedger(seed: number, withPayments: boolean): Ledger {
  const rnd = makeRandom(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

  const users = ["u1", "u2", "u3", "u4", "u5"].slice(0, 2 + Math.floor(rnd() * 4));

  const expenses: Expense[] = [];
  const splits: Split[] = [];

  const expenseCount = 1 + Math.floor(rnd() * 12);
  for (let i = 0; i < expenseCount; i++) {
    const id = `e${i}`;
    const total = 1 + Math.floor(rnd() * 50000);
    expenses.push(
      stored({
        id,
        payer_id: pick(users),
        amount_cents: total,
        original_currency: pick(CURRENCIES),
        created_at: new Date(Date.UTC(2026, 0, (i % 28) + 1)).toISOString()
      })
    );

    // Uneven split across a random non-empty subset; the last participant
    // absorbs the remainder, the way the app's EQUAL mode does.
    const chosen = users.filter(() => rnd() < 0.7);
    const participants = chosen.length > 0 ? chosen : [users[0]];
    let allocated = 0;
    participants.forEach((user, idx) => {
      const amount =
        idx === participants.length - 1 ? total - allocated : Math.floor(total / participants.length);
      allocated += amount;
      splits.push({ expense_id: id, user_id: user, amount_cents: amount });
    });
  }

  const payments: Payment[] = [];
  if (withPayments) {
    const paymentCount = Math.floor(rnd() * 5);
    for (let i = 0; i < paymentCount && users.length > 1; i++) {
      const payer = pick(users);
      const others = users.filter((u) => u !== payer);
      payments.push({
        id: `p${i}`,
        ledger_id: "L",
        payer_id: payer,
        payee_id: pick(others),
        amount_cents: 1 + Math.floor(rnd() * 20000),
        original_currency: HOME,
        note: null,
        created_at: new Date(Date.UTC(2026, 1, (i % 28) + 1)).toISOString()
      });
    }
  }

  return { users, ...homeGroupData({ currency: HOME_ONLY, memberOrder: users, expenses, splits, payments }) };
}

const net = (l: Ledger) => getNetBalances(l.expenses, l.splits, l.payments);
const sumDebts = (debts: Debt[]) => debts.reduce((total, d) => total + d.amountCents, 0);

/** Turn each suggested transfer into the payment that settles it. */
function payOff(ledger: Ledger, debts: Debt[]): Ledger {
  const settlements: HomePayment[] = debts.map((debt, i) => ({
    id: `settle${i}`,
    ledger_id: "L",
    payer_id: debt.debtorId,
    payee_id: debt.creditorId,
    amount_cents: debt.amountCents,
    original: null,
    note: null,
    created_at: new Date(Date.UTC(2026, 5, 1)).toISOString()
  }));
  return { ...ledger, payments: [...ledger.payments, ...settlements] };
}

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);

test("a member's breakdown always reconciles to their net balance", () => {
  for (const seed of SEEDS) {
    for (const withPayments of [false, true]) {
      const ledger = randomLedger(seed, withPayments);
      const balances = net(ledger);

      for (const user of ledger.users) {
        const breakdown = getMemberBreakdown(
          user,
          ledger.expenses,
          ledger.splits,
          ledger.payments
        );

        assert.equal(
          breakdown.netCents,
          balances[user] || 0,
          `seed ${seed} (payments=${withPayments}) user ${user}: breakdown disagrees with net balance`
        );

        // The four totals shown to the user must produce the figure above them.
        assert.equal(
          breakdown.paidTotalCents +
            breakdown.paymentsMadeTotalCents -
            breakdown.owedTotalCents -
            breakdown.paymentsReceivedTotalCents,
          breakdown.netCents,
          `seed ${seed}: breakdown totals do not add up for ${user}`
        );
      }
    }
  }
});

test("net balances sum to zero, with and without payments", () => {
  for (const seed of SEEDS) {
    for (const withPayments of [false, true]) {
      const ledger = randomLedger(seed, withPayments);
      const total = Object.values(net(ledger)).reduce((a, b) => a + b, 0);
      assert.equal(total, 0, `seed ${seed} (payments=${withPayments}): balances do not sum to zero`);
    }
  }
});

test("settling every simplified transfer leaves the whole group at zero", () => {
  for (const seed of SEEDS) {
    const ledger = randomLedger(seed, true);
    const settled = payOff(ledger, getSimplifiedDebts(ledger.expenses, ledger.splits, ledger.payments));

    for (const [user, balance] of Object.entries(net(settled))) {
      assert.equal(balance, 0, `seed ${seed}: ${user} is not settled after paying every suggested transfer`);
    }
    assert.equal(
      getSimplifiedDebts(settled.expenses, settled.splits, settled.payments).length,
      0,
      `seed ${seed}: transfers remain after settling all of them`
    );
  }
});

test("settling every unsimplified transfer leaves the whole group at zero", () => {
  for (const seed of SEEDS) {
    const ledger = randomLedger(seed, true);
    const settled = payOff(
      ledger,
      getUnsimplifiedDebts(ledger.expenses, ledger.splits, ledger.payments)
    );

    for (const [user, balance] of Object.entries(net(settled))) {
      assert.equal(balance, 0, `seed ${seed}: ${user} is not settled after paying every pairwise debt`);
    }
  }
});

test("simplifying never moves more money than paying pairwise", () => {
  for (const seed of SEEDS) {
    const ledger = randomLedger(seed, true);
    const pairwise = getUnsimplifiedDebts(ledger.expenses, ledger.splits, ledger.payments);
    const simplified = getSimplifiedDebts(ledger.expenses, ledger.splits, ledger.payments);

    assert.ok(
      sumDebts(simplified) <= sumDebts(pairwise),
      `seed ${seed}: simplified total ${sumDebts(simplified)} exceeds pairwise ${sumDebts(pairwise)}`
    );
    assert.ok(
      simplified.length <= pairwise.length,
      `seed ${seed}: simplifying produced more transfers than it removed`
    );
  }
});

test("a payment moves exactly its amount between two people", () => {
  const base: Ledger = {
    users: ["alice", "carol"],
    ...homeGroupData<Payment>({
      currency: HOME_ONLY,
      memberOrder: ["alice", "carol"],
      expenses: [stored({ id: "e1", payer_id: "carol", amount_cents: 2000, original_currency: "CAD" })],
      splits: [{ expense_id: "e1", user_id: "alice", amount_cents: 2000 }],
      payments: []
    })
  };

  assert.deepEqual(net(base), { carol: 2000, alice: -2000 });

  const partly = payOff(base, [{ debtorId: "alice", creditorId: "carol", amountCents: 500 }]);
  assert.deepEqual(net(partly), { carol: 1500, alice: -1500 });
  assert.deepEqual(
    getUnsimplifiedDebts(partly.expenses, partly.splits, partly.payments),
    [{ debtorId: "alice", creditorId: "carol", amountCents: 1500 }]
  );

  const exactly = payOff(base, [{ debtorId: "alice", creditorId: "carol", amountCents: 2000 }]);
  assert.deepEqual(net(exactly), { carol: 0, alice: 0 });
  assert.equal(getUnsimplifiedDebts(exactly.expenses, exactly.splits, exactly.payments).length, 0);

  // Overpaying is allowed and simply reverses who is owed.
  const overpaid = payOff(base, [{ debtorId: "alice", creditorId: "carol", amountCents: 3000 }]);
  assert.deepEqual(net(overpaid), { carol: -1000, alice: 1000 });
  assert.deepEqual(
    getUnsimplifiedDebts(overpaid.expenses, overpaid.splits, overpaid.payments),
    [{ debtorId: "carol", creditorId: "alice", amountCents: 1000 }]
  );
});

test("paying someone you owe nothing makes them your debtor", () => {
  const ledger: Ledger = {
    users: ["alice", "bob"],
    expenses: [],
    splits: [],
    payments: [
      {
        id: "p1",
        ledger_id: "L",
        payer_id: "alice",
        payee_id: "bob",
        amount_cents: 1500,
        original: null,
        note: "spotted you",
        created_at: "2026-02-01T00:00:00.000Z"
      }
    ]
  };

  assert.deepEqual(net(ledger), { alice: 1500, bob: -1500 });
  assert.deepEqual(getSimplifiedDebts(ledger.expenses, ledger.splits, ledger.payments), [
    { debtorId: "bob", creditorId: "alice", amountCents: 1500 }
  ]);
});

test("a member's payments appear on the correct side of their breakdown", () => {
  const ledger: Ledger = {
    users: ["alice", "bob"],
    expenses: [],
    splits: [],
    payments: [
      {
        id: "p1",
        ledger_id: "L",
        payer_id: "alice",
        payee_id: "bob",
        amount_cents: 1500,
        original: null,
        note: "rent",
        created_at: "2026-02-01T00:00:00.000Z"
      }
    ]
  };

  const alice = getMemberBreakdown("alice", ledger.expenses, ledger.splits, ledger.payments);
  assert.equal(alice.paymentsMade.length, 1);
  assert.equal(alice.paymentsReceived.length, 0);
  assert.equal(alice.paymentsMade[0].counterpartyId, "bob");
  assert.equal(alice.paymentsMade[0].note, "rent");
  assert.equal(alice.netCents, 1500);

  const bob = getMemberBreakdown("bob", ledger.expenses, ledger.splits, ledger.payments);
  assert.equal(bob.paymentsReceived.length, 1);
  assert.equal(bob.paymentsMade.length, 0);
  assert.equal(bob.paymentsReceived[0].counterpartyId, "alice");
  assert.equal(bob.netCents, -1500);
});

// The case that used to lose a cent, and the reason shares are carved out of
// the converted total instead of being converted one by one: 16344 USD at 1.37
// is 22391, but each half (8172) alone rounds to 11196, and two of those are 22392.
test("mixed currencies conserve money", () => {
  const ledger: Ledger = {
    users: ["alice", "bob"],
    ...homeGroupData<Payment>({
      currency: HOME_ONLY,
      memberOrder: ["alice", "bob"],
      expenses: [stored({ id: "e1", payer_id: "alice", amount_cents: 16344, original_currency: "USD" })],
      splits: [
        { expense_id: "e1", user_id: "alice", amount_cents: 8172 },
        { expense_id: "e1", user_id: "bob", amount_cents: 8172 }
      ],
      payments: []
    })
  };
  assert.equal(ledger.expenses[0].amount_cents, 22391);
  assert.deepEqual(net(ledger), { alice: 11195, bob: -11195 });

  let foreign = 0;
  for (const seed of SEEDS) {
    const mixed = randomLedger(seed, true);
    foreign += mixed.expenses.filter((e) => e.original).length;
    const sum = Object.values(net(mixed)).reduce((a, b) => a + b, 0);
    assert.equal(sum, 0, `seed ${seed}: mixed-currency balances do not sum to zero`);
  }
  assert.ok(foreign > 500, "the random groups should be full of foreign expenses");
});
