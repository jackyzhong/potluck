import "server-only";

import type { Payment } from "@/src/lib/glow/ledger";
import type { GlowMember } from "@/src/lib/glow/viewer";
import type { Expense, Split } from "@/src/lib/types";
import { db } from "./supabase";

export type LedgerRow = {
  id: string;
  title: string;
  emoji: string | null;
  base_currency: string | null;
  simplify_debts: boolean;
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
