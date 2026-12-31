"use server";

// Every write to a ledger goes through these actions.
//
// They are reachable by a direct POST from anyone, so each one treats all of
// its arguments as untrusted: it parses them, and it scopes every row it
// touches to `ledgerId`. Knowing a ledger's id is what grants access to it, so
// the one thing an action must never allow is reaching a row in a *different*
// ledger by passing that row's id alongside a ledger id the caller knows.
//
// Each one also counts itself against the rate limits (src/lib/rateLimit.ts)
// once its input is valid and before it touches the ledger.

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
import { announceChange } from "@/src/lib/server/live";
import { secondsToWait } from "@/src/lib/server/rate-limit";
import { lookUpRate } from "@/src/lib/server/rates";
import { db } from "@/src/lib/server/supabase";
import type { Expense } from "@/src/lib/types";
import {
  LIMITS,
  isUuid,
  parseExpenseInput,
  parseMemberName,
  parsePaymentInput,
  type ActionResult,
  type ExpenseInput
} from "@/src/lib/validation";

export type Member = { id: string; name: string; is_placeholder: boolean; archived_at: string | null };

const SAVE_FAILED = "Something went wrong saving that. Please try again.";

function rejected(error: string): ActionResult<never> {
  return { ok: false, error };
}

function failed(context: string, error: unknown): ActionResult<never> {
  console.error(`${context}:`, error);
  return rejected(SAVE_FAILED);
}

/**
 * Call once the input is valid, before touching the ledger. Refuses the write
 * when there have been too many; otherwise open pages are told to look for
 * changes once this action has finished, whether or not it changed anything.
 */
async function startWrite(kind: RateLimitKind, ledgerId: string): Promise<ActionResult<never> | null> {
  const wait = await secondsToWait(kind, ledgerId);
  if (wait > 0) return rejected(slowDownMessage(wait));
  after(() => announceChange(ledgerId));
  return null;
}

/**
 * The version an edit started from. Undefined (a page from before versions
 * existed) saves without checking; anything else unreadable is refused.
 */
const isVersion = (v: unknown): v is number | undefined =>
  v === undefined || (typeof v === "number" && Number.isInteger(v) && v > 0);

/**
 * Someone else changed the row since it was opened. Sends back the version it
 * is at now, so that saving again means "replace theirs", knowingly.
 */
const changedByOther = (what: "expense" | "payment", currentVersion: number): ActionResult<never> => ({
  ok: false,
  error: `Someone changed this ${what} while you were editing it. Save again to replace their version, or close this to keep it.`,
  currentVersion
});

/** True when every id is a member of the ledger. */
async function allMembers(ledgerId: string, userIds: string[]): Promise<boolean> {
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
async function homeCurrencyOf(ledgerId: string): Promise<string | null> {
  const { data, error } = await db.from("ledgers").select("base_currency").eq("id", ledgerId).maybeSingle();
  if (error) throw error;
  return data ? String(data.base_currency) : null;
}

// --- Members ---------------------------------------------------------------

/**
 * True when another active member already goes by this name, in any case. Two
 * people with one name can't be told apart on the page. Removed members don't
 * count, so their name can be used again. Compared here rather than in the
 * query, where `%` and `_` in a name would act as wildcards.
 */
async function nameTaken(ledgerId: string, name: string, exceptId: string | null): Promise<boolean> {
  const { data, error } = await db.from("users").select("id, name").eq("ledger_id", ledgerId).is("archived_at", null);
  if (error) throw error;
  const wanted = name.trim().toLowerCase();
  const self = exceptId?.toLowerCase();
  return data.some((u) => u.id !== self && String(u.name).trim().toLowerCase() === wanted);
}

export async function addMember(ledgerId: unknown, name: unknown): Promise<ActionResult<Member>> {
  if (!isUuid(ledgerId)) return rejected("Invalid request.");
  const parsed = parseMemberName(name);
  if (!parsed.ok) return parsed;
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;
  try {
    if (await nameTaken(ledgerId, parsed.value, null)) return rejected(`${parsed.value} is already in the group.`);
  } catch (error) {
    return failed("addMember name check", error);
  }

  // A ledger id that does not exist fails the foreign key, so this cannot
  // create members in thin air.
  const { data, error } = await db
    .from("users")
    .insert({ ledger_id: ledgerId, name: parsed.value, is_placeholder: true })
    .select("id, name, is_placeholder, archived_at")
    .single();

  if (error || !data) return failed("addMember", error);
  return { ok: true, data };
}

export async function renameMember(
  ledgerId: unknown,
  memberId: unknown,
  name: unknown
): Promise<ActionResult> {
  if (!isUuid(ledgerId) || !isUuid(memberId)) return rejected("Invalid request.");
  const parsed = parseMemberName(name);
  if (!parsed.ok) return parsed;
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;
  try {
    if (await nameTaken(ledgerId, parsed.value, memberId)) return rejected(`${parsed.value} is already in the group.`);
  } catch (error) {
    return failed("renameMember name check", error);
  }

  const { data, error } = await db
    .from("users")
    .update({ name: parsed.value })
    .eq("id", memberId)
    .eq("ledger_id", ledgerId)
    .select("id");

  if (error) return failed("renameMember", error);
  if (!data?.length) return rejected("That member is no longer in this group.");
  return { ok: true, data: undefined };
}

/**
 * Remove a member. Someone with no activity is deleted; anyone on an expense
 * or payment is archived instead, so the balances they are part of still add
 * up. The database decides which, atomically — see the archive_members migration.
 */
export async function removeMember(
  ledgerId: unknown,
  memberId: unknown
): Promise<ActionResult<{ outcome: "deleted" | "archived" }>> {
  if (!isUuid(ledgerId) || !isUuid(memberId)) return rejected("Invalid request.");
  const limited = await startWrite("delete", ledgerId);
  if (limited) return limited;

  const { data, error } = await db.rpc("remove_member", { p_ledger_id: ledgerId, p_user_id: memberId });

  if (error?.code === "P0002") return rejected("That member is no longer in this group.");
  if (error || (data !== "deleted" && data !== "archived")) return failed("removeMember", error);
  return { ok: true, data: { outcome: data } };
}

export async function restoreMember(ledgerId: unknown, memberId: unknown): Promise<ActionResult> {
  if (!isUuid(ledgerId) || !isUuid(memberId)) return rejected("Invalid request.");
  const limited = await startWrite("undo", ledgerId);
  if (limited) return limited;
  try {
    const { data: member, error } = await db
      .from("users")
      .select("name")
      .eq("id", memberId)
      .eq("ledger_id", ledgerId)
      .maybeSingle();
    if (error) throw error;
    if (!member) return rejected("That member is no longer in this group.");
    if (await nameTaken(ledgerId, member.name, memberId)) {
      return rejected(`${member.name} is already in the group. Rename them first, then restore this one.`);
    }
  } catch (error) {
    return failed("restoreMember name check", error);
  }

  const { data, error } = await db
    .from("users")
    .update({ archived_at: null })
    .eq("id", memberId)
    .eq("ledger_id", ledgerId)
    .select("id");

  if (error) return failed("restoreMember", error);
  if (!data?.length) return rejected("That member is no longer in this group.");
  return { ok: true, data: undefined };
}

// --- Expenses --------------------------------------------------------------

/**
 * What an expense counts as in the home currency, ready to store. Null means it
 * counts as entered. The browser only says which rate to use; the rate itself
 * is looked up or read back here, so the stored one is never the browser's word.
 */
async function resolveConversion(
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
      if (!found) {
        return rejected(
          `Couldn't get a rate for the ${currencyName(currency)}. Type what it came to in ${home} instead.`
        );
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

const conversionArgs = (c: StoredConversion | null) => ({
  p_base_amount_cents: c?.baseCents ?? null,
  p_exchange_rate: c?.rate ?? null,
  p_rate_source: c?.source ?? null,
  p_rate_date: c?.rateDate ?? null
});

/**
 * Create an expense (`expenseId` null) or replace one, together with its splits.
 * Returns the home-currency total that was stored, so the page can tell when
 * the refreshed rows show it.
 */
export async function saveExpense(
  ledgerId: unknown,
  expenseId: unknown,
  input: unknown,
  /** Edits only: the `version` of the row the form was opened with. */
  expectedVersion?: unknown
): Promise<ActionResult<{ id: string; baseCents: number | null }>> {
  if (!isUuid(ledgerId) || !isVersion(expectedVersion)) return rejected("Invalid request.");
  if (expenseId !== null && !isUuid(expenseId)) return rejected("Invalid request.");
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
    conversion = await resolveConversion(ledgerId, expenseId, expense, home);
  } catch (error) {
    return failed("saveExpense conversion", error);
  }
  if (!conversion.ok) return conversion;

  // One transaction, and the database re-checks ledger membership, the
  // expense's ledger, the creator's membership and the split total itself. See
  // the save_expense migrations.
  const args = {
    p_ledger_id: ledgerId,
    p_expense_id: expenseId,
    p_payer_id: expense.payerId,
    p_description: expense.description,
    p_amount_cents: expense.amountCents,
    p_currency: expense.currency,
    p_created_at: expense.createdAt,
    p_splits: expense.splits.map((s) => ({ user_id: s.userId, amount_cents: s.amountCents, weight: s.weight })),
    p_split_mode: expense.splitMode,
    p_created_by: expense.createdBy,
    ...conversionArgs(conversion.data)
  };
  const { data, error } =
    expenseId !== null && expectedVersion !== undefined
      ? await db.rpc("save_expense_if_unchanged", { p_expected_version: expectedVersion, ...args })
      : await db.rpc("save_expense", args);

  if (error?.code === "CN001") return changedByOther("expense", Number(error.details));
  if (error?.code === "P0002") return rejected("That expense no longer exists.");
  if (error?.code === "22023") return rejected("Everyone on an expense must be in this group.");
  if (error || typeof data !== "string") return failed("saveExpense", error);
  return { ok: true, data: { id: data, baseCents: conversion.data?.baseCents ?? null } };
}

export async function deleteExpense(ledgerId: unknown, expenseId: unknown): Promise<ActionResult> {
  if (!isUuid(ledgerId) || !isUuid(expenseId)) return rejected("Invalid request.");
  const limited = await startWrite("delete", ledgerId);
  if (limited) return limited;

  // Splits go with it through their ON DELETE CASCADE.
  const { data, error } = await db
    .from("expenses")
    .delete()
    .eq("id", expenseId)
    .eq("ledger_id", ledgerId)
    .select("id");

  if (error) return failed("deleteExpense", error);
  if (!data?.length) return rejected("That expense no longer exists.");
  return { ok: true, data: undefined };
}

/** Re-insert a previously deleted expense with its original id, timestamps, splits, creator and exchange rate (D26). */
export async function restoreExpense(
  ledgerId: unknown,
  expenseId: unknown,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  if (!isUuid(ledgerId) || !isUuid(expenseId)) return rejected("Invalid request.");
  const parsed = parseExpenseInput(input);
  if (!parsed.ok) return parsed;
  const limited = await startWrite("undo", ledgerId);
  if (limited) return limited;
  const expense = parsed.value;

  // Undo puts back exactly what was there. No conversion on a foreign expense
  // means it was counting one for one, and it goes on doing that.
  let conversion: ActionResult<StoredConversion | null> = { ok: true, data: null };
  if (expense.conversion) {
    if (expense.conversion.kind !== "stored") return rejected("Invalid request.");
    try {
      const home = await homeCurrencyOf(ledgerId);
      if (home === null) return rejected("That group no longer exists.");
      conversion = await resolveConversion(ledgerId, expenseId, expense, home);
    } catch (error) {
      return failed("restoreExpense conversion", error);
    }
    if (!conversion.ok) return conversion;
  }

  const { data, error } = await db.rpc("restore_expense", {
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
    ...conversionArgs(conversion.data)
  });

  if (error?.code === "P0002") return rejected("That group no longer exists.");
  if (error?.code === "22023") return rejected("Everyone on an expense must be in this group.");
  if (error || typeof data !== "string") return failed("restoreExpense", error);
  return { ok: true, data: { id: data } };
}

// --- Payments --------------------------------------------------------------

/**
 * Payments have no exchange rate, so one in another currency would count one
 * for one. The form only ever offers the home currency; this is the check that
 * holds for a direct POST. A payment already stored in another currency can
 * still be corrected in it. See KNOWN-ISSUES 1.6.
 */
async function paymentCurrencyProblem(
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

/** Record a payment (`paymentId` null) or correct an existing one. */
export async function savePayment(
  ledgerId: unknown,
  paymentId: unknown,
  input: unknown,
  /** Edits only: the `version` of the row the form was opened with. */
  expectedVersion?: unknown
): Promise<ActionResult<{ id: string }>> {
  if (!isUuid(ledgerId) || !isVersion(expectedVersion)) return rejected("Invalid request.");
  if (paymentId !== null && !isUuid(paymentId)) return rejected("Invalid request.");
  const parsed = parsePaymentInput(input);
  if (!parsed.ok) return parsed;
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;
  const payment = parsed.value;

  const memberIds = payment.createdBy
    ? [payment.payerId, payment.payeeId, payment.createdBy]
    : [payment.payerId, payment.payeeId];

  try {
    const [known, currencyProblem] = await Promise.all([
      allMembers(ledgerId, memberIds),
      paymentCurrencyProblem(ledgerId, paymentId, payment.currency)
    ]);
    if (!known) return rejected("Everyone on a payment must be in this group.");
    if (currencyProblem) return rejected(currencyProblem);
  } catch (error) {
    return failed("savePayment checks", error);
  }

  const fields = {
    payer_id: payment.payerId,
    payee_id: payment.payeeId,
    amount_cents: payment.amountCents,
    original_currency: payment.currency,
    note: payment.note,
    created_at: payment.createdAt
  };

  // Preserve original created_by on update so edits don't overwrite "added by" (D29).
  if (paymentId === null) {
    const { data, error } = await db
      .from("payments")
      .insert({ ledger_id: ledgerId, ...fields, created_by: payment.createdBy })
      .select("id")
      .single();
    if (error) return failed("savePayment", error);
    return { ok: true, data: { id: String(data.id) } };
  }

  // The version is part of the filter, so checking it and saving are one step.
  let update = db.from("payments").update(fields).eq("id", paymentId).eq("ledger_id", ledgerId);
  if (expectedVersion !== undefined) update = update.eq("version", expectedVersion);
  const { data, error } = await update.select("id");
  if (error) return failed("savePayment", error);
  if (!data.length) {
    const current = await db
      .from("payments")
      .select("version")
      .eq("id", paymentId)
      .eq("ledger_id", ledgerId)
      .maybeSingle();
    if (current.error) return failed("savePayment version", current.error);
    return current.data
      ? changedByOther("payment", current.data.version)
      : rejected("That payment no longer exists.");
  }
  return { ok: true, data: { id: String(data[0].id) } };
}

export async function deletePayment(ledgerId: unknown, paymentId: unknown): Promise<ActionResult> {
  if (!isUuid(ledgerId) || !isUuid(paymentId)) return rejected("Invalid request.");
  const limited = await startWrite("delete", ledgerId);
  if (limited) return limited;

  const { data, error } = await db
    .from("payments")
    .delete()
    .eq("id", paymentId)
    .eq("ledger_id", ledgerId)
    .select("id");

  if (error) return failed("deletePayment", error);
  if (!data?.length) return rejected("That payment no longer exists.");
  return { ok: true, data: undefined };
}

/** Re-insert a previously deleted payment with its original id, timestamp, and creator (D26). */
export async function restorePayment(
  ledgerId: unknown,
  paymentId: unknown,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  if (!isUuid(ledgerId) || !isUuid(paymentId)) return rejected("Invalid request.");
  const parsed = parsePaymentInput(input);
  if (!parsed.ok) return parsed;
  const limited = await startWrite("undo", ledgerId);
  if (limited) return limited;
  const payment = parsed.value;
  const normalizedId = paymentId.toLowerCase();

  const memberIds = payment.createdBy
    ? [payment.payerId, payment.payeeId, payment.createdBy]
    : [payment.payerId, payment.payeeId];

  try {
    // No currency check: Undo puts back whatever was there.
    if (!(await allMembers(ledgerId, memberIds))) {
      return rejected("Everyone on a payment must be in this group.");
    }
  } catch (error) {
    return failed("restorePayment membership check", error);
  }

  const { data, error } = await db
    .from("payments")
    .insert({
      id: normalizedId,
      ledger_id: ledgerId,
      payer_id: payment.payerId,
      payee_id: payment.payeeId,
      amount_cents: payment.amountCents,
      original_currency: payment.currency,
      note: payment.note,
      created_at: payment.createdAt,
      created_by: payment.createdBy
    })
    .select("id");

  if (error?.code === "23505") {
    const existing = await db.from("payments").select("id").eq("id", normalizedId).eq("ledger_id", ledgerId);
    if (existing.data?.length) return { ok: true, data: { id: String(existing.data[0].id) } };
  }

  if (error) return failed("restorePayment", error);
  if (!data?.length) return rejected("That group no longer exists.");
  return { ok: true, data: { id: String(data[0].id) } };
}

// --- Ledger settings -------------------------------------------------------

export async function setSimplifyDebts(ledgerId: unknown, value: unknown): Promise<ActionResult> {
  if (!isUuid(ledgerId) || typeof value !== "boolean") return rejected("Invalid request.");
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;

  const { data, error } = await db
    .from("ledgers")
    .update({ simplify_debts: value })
    .eq("id", ledgerId)
    .select("id");

  if (error) return failed("setSimplifyDebts", error);
  if (!data?.length) return rejected("This group no longer exists.");
  return { ok: true, data: undefined };
}
