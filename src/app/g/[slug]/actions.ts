"use server";

// Every change to a ledger goes through these actions, except adding expenses and
// payments, which goes through the API (src/app/api/v1). Both share
// src/lib/server/writes.ts.
//
// They are reachable by a direct POST from anyone, so each one treats all of
// its arguments as untrusted: it parses them, and it scopes every row it
// touches to `ledgerId`. Knowing a ledger's id is what grants access to it, so
// the one thing an action must never allow is reaching a row in a *different*
// ledger by passing that row's id alongside a ledger id the caller knows.
//
// Each one also counts itself against the rate limits (src/lib/rateLimit.ts)
// once its input is valid and before it touches the ledger.

import { isCurrencyCode, isGroupCurrency, ratesToLookUp, type HomeRate } from "@/src/lib/glow/groupCurrency";
import { currencyName } from "@/src/lib/glow/conversion";
import { lookUpRate } from "@/src/lib/server/rates";
import { db } from "@/src/lib/server/supabase";
import {
  allMembers,
  conversionArgs,
  failed,
  groupCurrencyOf,
  insertExpense,
  insertPayment,
  paymentCurrencyProblem,
  peopleOn,
  rejected,
  resolveConversion,
  startWrite,
  type Counted
} from "@/src/lib/server/writes";
import {
  isUuid,
  parseExpenseInput,
  parseMemberName,
  parsePaymentInput,
  type ActionResult
} from "@/src/lib/validation";

export type Member = { id: string; name: string; is_placeholder: boolean; archived_at: string | null };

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
 * Change an expense, together with its splits. Adding one goes through
 * createExpense() and the API instead. Returns the home-currency total that was
 * stored, so the page can tell when the refreshed rows show it.
 */
export async function saveExpense(
  ledgerId: unknown,
  expenseId: unknown,
  input: unknown,
  /** The `version` of the row the form was opened with. */
  expectedVersion?: unknown
): Promise<ActionResult<{ id: string; baseCents: number | null }>> {
  if (!isUuid(ledgerId) || !isUuid(expenseId) || !isVersion(expectedVersion)) return rejected("Invalid request.");
  const parsed = parseExpenseInput(input);
  if (!parsed.ok) return parsed;
  const expense = parsed.value;
  if (expense.conversion?.kind === "stored") return rejected("Invalid request.");
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;

  let counted: ActionResult<Counted>;
  try {
    const group = await groupCurrencyOf(ledgerId);
    if (group === null) return rejected("This group no longer exists.");
    counted = await resolveConversion(ledgerId, expenseId, expense, group);
  } catch (error) {
    return failed("saveExpense conversion", error);
  }
  if (!counted.ok) return counted;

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
    ...conversionArgs(counted.data)
  };
  const { data, error } =
    expectedVersion !== undefined
      ? await db.rpc("save_expense_if_unchanged", { p_expected_version: expectedVersion, ...args })
      : await db.rpc("save_expense", args);

  if (error?.code === "CN001") return changedByOther("expense", Number(error.details));
  if (error?.code === "P0002") return rejected("That expense no longer exists.");
  if (error?.code === "22023") return rejected("Everyone on an expense must be in this group.");
  if (error || typeof data !== "string") return failed("saveExpense", error);
  return { ok: true, data: { id: data, baseCents: counted.data.conversion?.baseCents ?? null } };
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
  const { conversion, homeCurrency = null } = expense;
  if (conversion && conversion.kind !== "stored") return rejected("Invalid request.");
  try {
    const group = await groupCurrencyOf(ledgerId);
    if (group === null) return rejected("That group no longer exists.");
    if (homeCurrency && !isGroupCurrency(group, homeCurrency)) return rejected("Invalid request.");
    if (conversion && expense.currency === (homeCurrency ?? group.first)) return rejected("Invalid request.");
  } catch (error) {
    return failed("restoreExpense currency check", error);
  }

  const { data, error } = await insertExpense(ledgerId, expenseId, expense, {
    conversion,
    baseCurrency: homeCurrency
  });

  if (error?.code === "P0002") return rejected("That group no longer exists.");
  if (error?.code === "22023") return rejected("Everyone on an expense must be in this group.");
  if (error || typeof data !== "string") return failed("restoreExpense", error);
  return { ok: true, data: { id: data } };
}

// --- Payments --------------------------------------------------------------

/** Correct a payment. Adding one goes through createPayment() and the API instead. */
export async function savePayment(
  ledgerId: unknown,
  paymentId: unknown,
  input: unknown,
  /** The `version` of the row the form was opened with. */
  expectedVersion?: unknown
): Promise<ActionResult<{ id: string }>> {
  if (!isUuid(ledgerId) || !isUuid(paymentId) || !isVersion(expectedVersion)) return rejected("Invalid request.");
  const parsed = parsePaymentInput(input);
  if (!parsed.ok) return parsed;
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;
  const payment = parsed.value;

  try {
    const [known, currencyProblem] = await Promise.all([
      allMembers(ledgerId, peopleOn(payment)),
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

  try {
    // No currency check: Undo puts back whatever was there.
    if (!(await allMembers(ledgerId, peopleOn(payment)))) {
      return rejected("Everyone on a payment must be in this group.");
    }
  } catch (error) {
    return failed("restorePayment membership check", error);
  }

  return insertPayment(ledgerId, paymentId, payment);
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

/**
 * Show the group's balances in another currency, for everyone. Nothing recorded
 * is rewritten: see glow/groupCurrency.ts. `from` is what the page was showing,
 * so that two people changing it at once can't undo each other unawares.
 * `refresh` uses today's rate even if the group already has one.
 */
export async function setHomeCurrency(
  ledgerId: unknown,
  from: unknown,
  to: unknown,
  refresh: unknown
): Promise<ActionResult> {
  if (!isUuid(ledgerId) || !isCurrencyCode(from) || !isCurrencyCode(to) || typeof refresh !== "boolean") {
    return rejected("Invalid request.");
  }
  if (from === to) return { ok: true, data: undefined };
  const limited = await startWrite("write", ledgerId);
  if (limited) return limited;

  try {
    const group = await groupCurrencyOf(ledgerId);
    if (group === null) return rejected("This group no longer exists.");
    const today = new Date().toISOString().slice(0, 10);
    const found: Record<string, HomeRate> = {};
    for (const code of ratesToLookUp(group, to, refresh)) {
      const rate = await lookUpRate(group.first, code, today);
      if (typeof rate === "string") {
        return rejected(`Couldn't get today's rate for the ${currencyName(code)}. Try again in a minute.`);
      }
      found[code] = rate;
    }
    const { data, error } = await db.rpc("change_home_currency", {
      p_ledger_id: ledgerId,
      p_from: from,
      p_to: to,
      p_rates: found
    });
    if (error) return failed("setHomeCurrency", error);
    return data === true
      ? { ok: true, data: undefined }
      : rejected("Someone else just changed this group's currency. Take another look first.");
  } catch (error) {
    return failed("setHomeCurrency", error);
  }
}
