import { test } from "node:test";
import assert from "node:assert/strict";

import type { LedgerBundle } from "../server/ledgers.ts";
import { groupSummary } from "../glow/groupSummary.ts";
import { readAnswer, settled, withWaiting, type WaitingEntry } from "./waiting.ts";

const ada = "00000000-0000-4000-8000-00000000000a";
const ben = "00000000-0000-4000-8000-00000000000b";

const group: LedgerBundle = {
  ledger: { id: "g", slug: "one-two-three-four", title: "Trip", emoji: null, base_currency: "CAD", simplify_debts: true, revision: 1 },
  users: [
    { id: ada, name: "Ada", created_at: "2026-01-01T00:00:00Z", is_placeholder: true },
    { id: ben, name: "Ben", created_at: "2026-01-01T00:00:01Z", is_placeholder: true }
  ],
  expenses: [],
  splits: [],
  payments: []
};

const expense = (over: Partial<Extract<WaitingEntry, { kind: "expense" }>> = {}): WaitingEntry => ({
  kind: "expense",
  id: "e1",
  ledgerId: "g",
  queuedAt: 1,
  problem: null,
  baseCents: null,
  input: {
    payerId: ada,
    description: "Dinner",
    amountCents: 4000,
    currency: "CAD",
    conversion: null,
    createdAt: "2026-12-29T20:00:00.000Z",
    splitMode: "equal",
    createdBy: ada,
    splits: [
      { userId: ada, amountCents: 2000, weight: null },
      { userId: ben, amountCents: 2000, weight: null }
    ]
  },
  ...over
});

const payment = (over: Partial<WaitingEntry> = {}): WaitingEntry =>
  ({
    kind: "payment",
    id: "p1",
    ledgerId: "g",
    queuedAt: 2,
    problem: null,
    input: {
      payerId: ben,
      payeeId: ada,
      amountCents: 500,
      currency: "CAD",
      note: null,
      createdAt: "2026-12-29T21:00:00.000Z",
      createdBy: ben
    },
    ...over
  }) as WaitingEntry;

const owedToAda = (waiting: WaitingEntry[], base = group) =>
  groupSummary(withWaiting(base, waiting).group, ada).viewerNetCents;

test("waiting entries count in the balances", () => {
  assert.equal(owedToAda([]), 0);
  assert.equal(owedToAda([expense()]), 2000);
  assert.equal(owedToAda([expense(), payment()]), 1500);
  assert.deepEqual([...withWaiting(group, [expense(), payment()]).waitingIds], ["e1", "p1"]);
});

test("one the server already has is counted once, from the server's row", () => {
  const arrived = withWaiting(group, [expense()]).group;
  const again = withWaiting(arrived, [expense()]);
  assert.equal(again.group, arrived);
  assert.equal(again.waitingIds.size, 0);
  assert.equal(owedToAda([expense()], arrived), 2000);
});

test("refused entries, other groups' and ones naming a stranger are left out", () => {
  const stranger = "00000000-0000-4000-8000-0000000000ff";
  const withStranger = expense();
  withStranger.input = { ...withStranger.input, payerId: stranger };
  for (const entry of [expense({ problem: "No." }), expense({ ledgerId: "other" }), withStranger]) {
    assert.equal(withWaiting(group, [entry]).group, group);
  }
});

test("a foreign expense counts as its estimate until it is sent", () => {
  const entry = expense({ baseCents: 3000 });
  entry.input = { ...entry.input, currency: "USD", conversion: { kind: "published", day: "2026-12-29" } };
  if (entry.kind !== "expense") return;
  entry.input.amountCents = 2000;
  entry.input.splits = entry.input.splits.map((s) => ({ ...s, amountCents: 1000 }));
  const [row] = withWaiting(group, [entry]).group.expenses;
  assert.equal(row.exchange_rate, 1.5);
  assert.equal(row.rate_date, "2026-12-29");
  assert.equal(owedToAda([entry]), 1500);
});

test("an entry added before the group changed its currency is read in the old one", () => {
  const usd = {
    ...group,
    ledger: { ...group.ledger, base_currency: "USD", first_currency: "CAD", home_rates: { USD: { rate: 0.75, date: "2026-12-30" } } }
  };
  const plain = expense();
  plain.input = { ...plain.input, homeCurrency: "CAD" };
  assert.equal(owedToAda([plain], usd), 1500);

  const typed = expense({ baseCents: 6000 });
  typed.input = { ...typed.input, homeCurrency: "CAD", currency: "EUR", conversion: { kind: "manual", baseCents: 6000 } };
  assert.equal(owedToAda([typed], usd), 2250, "CA$60 is US$45, and half of that");
  assert.equal(owedToAda([payment()], usd), -375);
});

test("what the server's answers mean", () => {
  assert.deepEqual(readAnswer(200, { id: "e1", baseCents: 3000 }, null), { kind: "sent", baseCents: 3000 });
  assert.deepEqual(readAnswer(200, { id: "p1" }, null), { kind: "sent", baseCents: null });
  assert.deepEqual(readAnswer(422, { error: "No." }, null), { kind: "refused", error: "No." });
  assert.deepEqual(readAnswer(503, { error: "Slow down." }, "12"), { kind: "later", error: "Slow down.", seconds: 12, all: false });
});

test("an answer that isn't Potluck's never counts as sent or refused", () => {
  // Hotel Wi-Fi answers everything with its own sign-in page.
  assert.equal(readAnswer(200, null, null).kind, "unreachable");
  assert.equal(readAnswer(200, { ok: true }, null).kind, "unreachable");
  assert.equal(readAnswer(502, null, null).kind, "later");
  assert.equal(readAnswer(404, null, "soon").kind, "later");
  assert.equal(readAnswer(422, null, null).kind, "later");
});

test("a sent entry is kept until rows asked for later can stand in for it", () => {
  const sent = [expense({ sentAt: 100 })];
  const row = withWaiting(group, sent).group.expenses[0];
  assert.deepEqual(settled(group, 0, sent), []);
  assert.deepEqual(settled(group, 99, sent), [], "asked for before it was sent");
  assert.deepEqual(settled({ ...group, expenses: [row] }, 0, sent), sent, "the rows have it");
  assert.deepEqual(settled(group, 101, sent), sent, "somebody deleted it since");
  assert.deepEqual(settled({ ...group, ledger: { ...group.ledger, id: "other" } }, 101, sent), []);
});

test("only a 429 holds up the other entries", () => {
  const all = (status: number) => {
    const answer = readAnswer(status, { error: "No." }, "5");
    return answer.kind === "later" && answer.all;
  };
  assert.equal(all(429), true);
  assert.equal(all(503), false);
});
