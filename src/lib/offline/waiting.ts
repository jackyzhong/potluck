// Expenses and payments added on this device that the server doesn't have yet,
// and how they are counted in the meantime. Kept free of browser and Next.js
// imports so `npm test` can exercise it; outbox.ts stores and sends them.

import type { LedgerBundle } from "@/src/lib/server/ledgers";
import type { ExpenseInput, PaymentInput } from "@/src/lib/validation";
import { impliedRate } from "../glow/conversion.ts";
import type { Payment } from "../glow/ledger.ts";
import type { Expense, Split } from "../types.ts";

export type NewExpense = {
  kind: "expense";
  /** Made up on this device, and kept by the server. */
  id: string;
  ledgerId: string;
  input: ExpenseInput;
  /** What it counts as for now in the home currency the form was showing, or null when it already is in it. */
  baseCents: number | null;
};

export type NewPayment = { kind: "payment"; id: string; ledgerId: string; input: PaymentInput };

export type NewEntry = NewExpense | NewPayment;

export type WaitingEntry = NewEntry & {
  queuedAt: number;
  /** Why the server refused it. It stays, uncounted, until someone deals with it. */
  problem: string | null;
  /** A form is sending it itself. If it is still here after this time, the page was closed. */
  savingUntil?: number;
  /** When the server took it. It stays until the group's own rows can be shown instead. */
  sentAt?: number;
};

/** Everyone an entry names. */
function people(entry: NewEntry): string[] {
  const { input } = entry;
  const others = entry.kind === "expense" ? entry.input.splits.map((s) => s.userId) : [entry.input.payeeId];
  return [input.payerId, ...others];
}

function expenseRow({ id, ledgerId, input, baseCents }: NewExpense, currentHome: string): Expense {
  const { conversion } = input;
  // The group may have changed its currency since this was added.
  const homeCurrency = input.homeCurrency ?? currentHome;
  const converted = baseCents !== null && conversion !== null;
  return {
    id,
    ledger_id: ledgerId,
    payer_id: input.payerId,
    description: input.description,
    amount_cents: input.amountCents,
    original_currency: input.currency,
    base_amount_cents: converted ? baseCents : null,
    exchange_rate: converted ? impliedRate(input.amountCents, baseCents, input.currency, homeCurrency) : null,
    rate_source: converted ? (conversion.kind === "manual" ? "manual" : "published") : null,
    rate_date: converted && conversion.kind === "published" ? conversion.day : null,
    base_currency: homeCurrency,
    created_at: input.createdAt,
    version: 1,
    split_mode: input.splitMode,
    created_by: input.createdBy
  };
}

/**
 * The group with its waiting entries added, and the ids of those. An entry the
 * server already has is left to the server's row, so it is never counted twice.
 * One naming somebody who is no longer in the group can't be worked out, so it
 * isn't counted; the server will refuse it, and then the person is told.
 */
export function withWaiting(
  group: LedgerBundle,
  waiting: readonly WaitingEntry[]
): { group: LedgerBundle; waitingIds: ReadonlySet<string> } {
  const have = new Set([...group.expenses, ...group.payments].map((row) => row.id));
  const members = new Set(group.users.map((u) => u.id));
  const added = waiting.filter(
    (entry) =>
      entry.ledgerId === group.ledger.id &&
      entry.problem === null &&
      !have.has(entry.id) &&
      people(entry).every((id) => members.has(id))
  );
  if (added.length === 0) return { group, waitingIds: new Set() };

  const expenses: Expense[] = [];
  const splits: Split[] = [];
  const payments: Payment[] = [];
  for (const entry of added) {
    if (entry.kind === "expense") {
      expenses.push(expenseRow(entry, group.ledger.base_currency || "CAD"));
      for (const { userId, amountCents, weight } of entry.input.splits) {
        splits.push({ expense_id: entry.id, user_id: userId, amount_cents: amountCents, weight });
      }
    } else {
      const { input } = entry;
      payments.push({
        id: entry.id,
        ledger_id: entry.ledgerId,
        payer_id: input.payerId,
        payee_id: input.payeeId,
        amount_cents: input.amountCents,
        original_currency: input.currency,
        note: input.note,
        created_at: input.createdAt,
        created_by: input.createdBy
      });
    }
  }
  return {
    group: {
      ...group,
      expenses: [...expenses, ...group.expenses],
      splits: [...splits, ...group.splits],
      payments: [...payments, ...group.payments]
    },
    waitingIds: new Set(added.map((entry) => entry.id))
  };
}

/**
 * Which sent entries the group's own rows now stand in for: the ones among them,
 * and any sent before the rows were asked for. If one of those is missing,
 * somebody has already deleted it, and showing it would bring it back.
 */
export function settled(group: LedgerBundle, askedAt: number, sent: readonly WaitingEntry[]): WaitingEntry[] {
  const have = new Set([...group.expenses, ...group.payments].map((row) => row.id));
  return sent.filter(
    ({ id, ledgerId, sentAt }) =>
      ledgerId === group.ledger.id && sentAt !== undefined && (have.has(id) || sentAt < askedAt)
  );
}

export type SendResult =
  /** The server has it. */
  | { kind: "sent"; baseCents: number | null }
  /** The server read it and said no. Sending it again won't help. */
  | { kind: "refused"; error: string }
  /** The server is there but couldn't take it now. `all`: nor anything else, so stop asking. */
  | { kind: "later"; error: string; seconds: number; all: boolean }
  /** No answer. It may or may not have arrived, so the same id has to be sent again. */
  | { kind: "unreachable" };

/** What an answer from POST /api/v1/groups/<id>/expenses or /payments means. */
export function readAnswer(status: number, body: unknown, retryAfter: string | null): SendResult {
  const { error, baseCents } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  if (status >= 200 && status < 300) {
    // A Wi-Fi sign-in page answers 200 too, but not with our JSON.
    if (typeof (body as { id?: unknown } | null)?.id !== "string") return { kind: "unreachable" };
    return { kind: "sent", baseCents: typeof baseCents === "number" ? baseCents : null };
  }
  // Only our own server's "no" is final. Anything else might be in between.
  if (status === 422 && typeof error === "string") return { kind: "refused", error };
  const seconds = Number(retryAfter);
  return {
    kind: "later",
    error: typeof error === "string" ? error : "Something went wrong saving that. Please try again.",
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 30,
    all: status === 429
  };
}
