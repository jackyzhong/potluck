import "server-only";

import type { Payment } from "@/src/lib/glow/ledger";
import type { CurrencyColumns } from "@/src/lib/glow/groupCurrency";
import type { GlowMember } from "@/src/lib/glow/viewer";
import type { Expense, Split } from "@/src/lib/types";
import { bucketsFor } from "@/src/lib/rateLimit";
import { visitorId } from "./rate-limit";
import { db } from "./supabase";

export type LedgerRow = CurrencyColumns & {
  id: string;
  /** The words in the group's link. */
  slug: string;
  title: string;
  emoji: string | null;
  simplify_debts: boolean;
  /** Goes up on every change to the group. */
  revision: number;
};

/** A group and everything in it, all read at the same moment. */
export type LedgerBundle = {
  ledger: LedgerRow;
  /** Every member in ledger order, archived ones included. */
  users: (GlowMember & { is_placeholder: boolean })[];
  /** Newest first. */
  expenses: Expense[];
  splits: Split[];
  /** Newest first. */
  payments: Payment[];
};

/**
 * Load whole groups. Ids that don't exist are left out.
 *
 * Throws when the read fails. Never swallow that: a group missing some of its
 * rows still adds up to a balance, just a wrong one (KNOWN-ISSUES 1.8). It is
 * one database function for the same reason; see the load_ledgers migration
 * before replacing it with table queries, which are capped at 1,000 rows.
 */
export async function loadLedgers(ledgerIds: string[]): Promise<LedgerBundle[]> {
  if (ledgerIds.length === 0) return [];
  const { data, error } = await db.rpc("load_ledgers", { p_ledger_ids: ledgerIds });
  if (error) throw new Error(`load_ledgers failed: ${error.message}`, { cause: error });
  if (!Array.isArray(data)) throw new Error("load_ledgers returned something unreadable");
  return data as LedgerBundle[];
}

/**
 * Open a group by its link (see linkLetters). `group` is null when no group has
 * that link, or when `wait` says how many seconds until this visitor may try
 * again: wrong links are rate limited so that they can't be guessed. Throws
 * when the read fails, like loadLedgers.
 */
export async function openLedger(letters: string): Promise<{ wait: number; group: LedgerBundle | null }> {
  const [bucket] = bucketsFor("wrongLink", await visitorId(), null);
  const { data, error } = await db.rpc("open_ledger", { p_letters: letters, p_bucket: bucket });
  if (error) throw new Error(`open_ledger failed: ${error.message}`, { cause: error });
  return data as { wait: number; group: LedgerBundle | null };
}
