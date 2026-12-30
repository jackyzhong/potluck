import "server-only";

// Adding expenses and payments, and what every other write shares with them.
// Two doors lead here: the server actions behind the page's forms
// (src/app/g/[slug]/actions.ts) and the HTTP API (src/app/api/v1).
//
// Everything passed in is untrusted, and every row touched is scoped to
// `ledgerId`; see the top of actions.ts.

import { after } from "next/server";
import {
  convertCents,
  currencyName,
  impliedRate,
  keptBaseCents,
  storedConversion,
  type StoredConversion
} from "@/src/lib/glow/conversion";
import { formatMoney } from "@/src/lib/glow/money";
import { slowDownMessage, type RateLimitKind } from "@/src/lib/rateLimit";
import type { Expense } from "@/src/lib/types";
import {
  LIMITS,
  isUuid,
  parseExpenseInput,
  parsePaymentInput,
  type ActionResult,
  type ExpenseInput,
  type PaymentInput
} from "@/src/lib/validation";
import { announceChange } from "./live";
import { secondsToWait } from "./rate-limit";
import { lookUpRate } from "./rates";
import { db } from "./supabase";

const SAVE_FAILED = "Something went wrong saving that. Please try again.";

export function rejected(error: string): ActionResult<never> {
  return { ok: false, error };
}

export function failed(context: string, error: unknown): ActionResult<never> {
  console.error(`${context}:`, error);
  return { ok: false, error: SAVE_FAILED, retryAfter: 30 };
}

/**
 * True when the database can't store the values at all, such as a year past its
 * calendar or half an emoji. Sending them again won't help.
 */
const unstorable = (error: { code?: string } | null): boolean =>
  error?.code !== undefined && (error.code.startsWith("22") || error.code === "PGRST102");

/**
 * Call once the input is valid, before touching the ledger. Refuses the write
 * when there have been too many; otherwise open pages are told to look for
 * changes once this request has finished, whether or not it changed anything.
 */
export async function startWrite(kind: RateLimitKind, ledgerId: string): Promise<ActionResult<never> | null> {
  const wait = await secondsToWait(kind, ledgerId);
  if (wait > 0) return { ok: false, error: slowDownMessage(wait), retryAfter: wait, tooMany: true };
  after(() => announceChange(ledgerId));
  return null;
}

/** True when every id is a member of the ledger. */
export async function allMembers(ledgerId: string, userIds: string[]): Promise<boolean> {
  const unique = [...new Set(userIds)];
  const { count, error } = await db
    .from("users")
    .select("id", { count: "exact", head: true })
    .eq("ledger_id", ledgerId)
    .in("id", unique);
  if (error) throw error;
  return count === unique.length;
}

/** The currency the group settles in, or null when there is no such group. */
export async function homeCurrencyOf(ledgerId: string): Promise<string | null> {
  const { data, error } = await db.from("ledgers").select("base_currency").eq("id", ledgerId).maybeSingle();
  if (error) throw error;
  return data ? String(data.base_currency) : null;
}

// --- Expenses --------------------------------------------------------------

/**
 * What an expense counts as in the home currency, ready to store. Null means it
 * counts as entered. The browser only says which rate to use; the rate itself
 * is looked up or read back here, so the stored one is never the browser's word.
 */
export async function resolveConversion(
  ledgerId: string,
  expenseId: string | null,
  expense: ExpenseInput,
  home: string
): Promise<ActionResult<StoredConversion | null>> {
  const { conversion, currency, amountCents } = expense;
  if (currency === home) return { ok: true, data: null };
  if (!conversion) return rejected("Choose how to convert this expense.");

  const checked = (value: StoredConversion): ActionResult<StoredConversion> => {
    if (value.baseCents < 1 || value.rate <= 0) {
      return rejected(`That comes to less than ${formatMoney(1, { currency: home })}.`);
    }
    if (value.baseCents > LIMITS.amountCents) return rejected("That amount is too large.");
    return { ok: true, data: value };
  };

  switch (conversion.kind) {
    case "published": {
      const found = await lookUpRate(currency, home, conversion.day);
      if (typeof found === "string") {
        const error = `Couldn't get a rate for the ${currencyName(currency)}. Type what it came to in ${home} instead.`;
        // The service may be back soon, and one sent later has nobody there to type.
        return found === "unavailable" ? { ok: false, error, retryAfter: 60 } : rejected(error);
      }
      return checked({
        baseCents: convertCents(amountCents, found.rate, currency, home),
        rate: found.rate,
        source: "published",
        rateDate: found.date
      });
    }

    case "manual":
      return checked({
        baseCents: conversion.baseCents,
        rate: impliedRate(amountCents, conversion.baseCents, currency, home),
        source: "manual",
        rateDate: null
      });

    case "keep": {
      if (expenseId === null) return rejected("Invalid request.");
      const { data, error } = await db
        .from("expenses")
        .select("amount_cents, original_currency, base_amount_cents, exchange_rate, rate_source, rate_date")
        .eq("id", expenseId)
        .eq("ledger_id", ledgerId)
        .maybeSingle();
      if (error) return failed("resolveConversion", error);
      if (!data) return rejected("That expense no longer exists.");
      const row = data as Pick<Expense, "amount_cents" | "original_currency"> & Parameters<typeof storedConversion>[0];
      if (row.original_currency !== currency) return rejected("Choose how to convert this expense.");
      const stored = storedConversion(row);
      if (!stored) return { ok: true, data: null };
      return checked({
        ...stored,
        baseCents: keptBaseCents(stored, row.amount_cents, amountCents, currency, home)
      });
    }

    case "stored":
      return checked({
        baseCents: conversion.baseCents,
        rate: conversion.rate,
        source: conversion.source,
        rateDate: conversion.rateDate
      });
  }
}

export const conversionArgs = (c: StoredConversion | null) => ({
  p_base_amount_cents: c?.baseCents ?? null,
  p_exchange_rate: c?.rate ?? null,
  p_rate_source: c?.source ?? null,
  p_rate_date: c?.rateDate ?? null
});

/**
 * Write an expense with an id chosen by the caller. An id this group already has
 * is left as it is and counts as done, so sending the same one twice is safe.
 */
export function insertExpense(
  ledgerId: string,
  expenseId: string,
  expense: ExpenseInput,
  conversion: StoredConversion | null
) {
  // One transaction, and the database checks membership and the split total itself.
  return db.rpc("restore_expense", {
    p_ledger_id: ledgerId,
    p_expense_id: expenseId.toLowerCase(),
    p_payer_id: expense.payerId,
    p_description: expense.description,
    p_amount_cents: expense.amountCents,
    p_currency: expense.currency,
    p_created_at: expense.createdAt,
    p_splits: expense.splits.map((s) => ({ user_id: s.userId, amount_cents: s.amountCents, weight: s.weight })),
    p_split_mode: expense.splitMode,
    p_created_by: expense.createdBy,
    ...conversionArgs(conversion)
  });
}

/**
 * Add an expense. The phone picks the id, because it can't tell "never arrived"
 * from "arrived, but the answer got lost": it sends the same one again, and
 * there is still only one expense.
 *
 * Returns the home-currency total that was stored.
 */
export async function createExpense(
  ledgerId: unknown,
  expenseId: unknown,
  input: unknown
): Promise<ActionResult<{ id: string; baseCents: number | null }>> {
  if (!isUuid(ledgerId) || !isUuid(expenseId)) return rejected("Invalid request.");
  const parsed = parseExpenseInput(input);
  if (!parsed.ok) return parsed;
  const expense = parsed.value;
  if (expense.conversion?.kind === "stored") return rejected("Invalid request.");
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;

  let conversion: ActionResult<StoredConversion | null>;
  try {
    const home = await homeCurrencyOf(ledgerId);
    if (home === null) return rejected("This group no longer exists.");
    conversion = await resolveConversion(ledgerId, null, expense, home);
  } catch (error) {
    return failed("createExpense conversion", error);
  }
  if (!conversion.ok) return conversion;

  const { data, error } = await insertExpense(ledgerId, expenseId, expense, conversion.data);
  if (error?.code === "P0002") return rejected("This group no longer exists.");
  if (error?.code === "22023") return rejected("Everyone on an expense must be in this group.");
  if (error?.code === "23505") {
    // The same expense arrived twice at once and the other copy won, or the id
    // belongs to another group.
    const existing = await db.from("expenses").select("id").eq("id", expenseId).eq("ledger_id", ledgerId);
    if (existing.error) return failed("createExpense", existing.error);
    if (!existing.data.length) return rejected("Invalid request.");
    return { ok: true, data: { id: existing.data[0].id, baseCents: conversion.data?.baseCents ?? null } };
  }
  if (unstorable(error)) return rejected("Invalid request.");
  if (error || typeof data !== "string") return failed("createExpense", error);
  return { ok: true, data: { id: data, baseCents: conversion.data?.baseCents ?? null } };
}

// --- Payments --------------------------------------------------------------

/**
 * Payments have no exchange rate, so one in another currency would count one
 * for one. The form only ever offers the home currency; this is the check that
 * holds for a direct POST. A payment already stored in another currency can
 * still be corrected in it. See KNOWN-ISSUES 1.6.
 */
export async function paymentCurrencyProblem(
  ledgerId: string,
  paymentId: string | null,
  currency: string
): Promise<string | null> {
  const home = await homeCurrencyOf(ledgerId);
  if (home === null) return "This group no longer exists.";
  if (currency === home) return null;
  if (paymentId !== null) {
    const { data, error } = await db
      .from("payments")
      .select("original_currency")
      .eq("id", paymentId)
      .eq("ledger_id", ledgerId)
      .maybeSingle();
    if (error) throw error;
    if (data?.original_currency === currency) return null;
  }
  return `Payments in this group are recorded in ${home}.`;
}

/** Write a payment with an id chosen by the caller. Repeating it is safe, as for insertExpense(). */
export async function insertPayment(
  ledgerId: string,
  paymentId: string,
  payment: PaymentInput
): Promise<ActionResult<{ id: string }>> {
  const id = paymentId.toLowerCase();
  const { error } = await db.from("payments").insert({
    id,
    ledger_id: ledgerId,
    payer_id: payment.payerId,
    payee_id: payment.payeeId,
    amount_cents: payment.amountCents,
    original_currency: payment.currency,
    note: payment.note,
    created_at: payment.createdAt,
    created_by: payment.createdBy
  });
  if (error?.code === "23505") {
    const existing = await db.from("payments").select("id").eq("id", id).eq("ledger_id", ledgerId);
    if (existing.error) return failed("insertPayment", existing.error);
    return existing.data.length ? { ok: true, data: { id } } : rejected("Invalid request.");
  }
  if (unstorable(error)) return rejected("Invalid request.");
  if (error) return failed("insertPayment", error);
  return { ok: true, data: { id } };
}

/** Everyone a payment names. */
export const peopleOn = (payment: PaymentInput): string[] =>
  payment.createdBy ? [payment.payerId, payment.payeeId, payment.createdBy] : [payment.payerId, payment.payeeId];

/** Add a payment. The caller picks the id, for the same reason as createExpense(). */
export async function createPayment(
  ledgerId: unknown,
  paymentId: unknown,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  if (!isUuid(ledgerId) || !isUuid(paymentId)) return rejected("Invalid request.");
  const parsed = parsePaymentInput(input);
  if (!parsed.ok) return parsed;
  const payment = parsed.value;
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;

  try {
    const [known, currencyProblem] = await Promise.all([
      allMembers(ledgerId, peopleOn(payment)),
      paymentCurrencyProblem(ledgerId, null, payment.currency)
    ]);
    if (!known) return rejected("Everyone on a payment must be in this group.");
    if (currencyProblem) return rejected(currencyProblem);
  } catch (error) {
    return failed("createPayment checks", error);
  }
  return insertPayment(ledgerId, paymentId, payment);
}
