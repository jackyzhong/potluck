// Row types for the tables the ledger page reads. They lived in the old
// ExpenseModal until the Glow redesign replaced it (T21).

export type SplitMode = "equal" | "exact" | "percent" | "shares";

/** Where an expense's exchange rate came from: looked up, or typed by a person. */
export type RateSource = "published" | "manual";

export type Expense = {
  id: string;
  ledger_id: string;
  payer_id: string;
  description: string | null;
  /** The total as entered, in minor units of `original_currency`. */
  amount_cents: number;
  original_currency: string;
  /**
   * The total in `base_currency`, fixed when the expense was saved.
   * The four conversion columns are set together. All null means the expense
   * counts as entered: it is in that currency already, or it is a foreign
   * expense from before exchange rates existed, which was counted one for one.
   */
  base_amount_cents?: number | null;
  /** Units of `base_currency` per one unit of `original_currency`. */
  exchange_rate?: number | null;
  rate_source?: RateSource | null;
  /** The day a published rate is from ("2026-09-18"). Null for a manual one. */
  rate_date?: string | null;
  /**
   * The group's home currency when this was saved, which the group may have
   * changed since. Null means the first one it had. See glow/groupCurrency.ts.
   */
  base_currency?: string | null;
  created_at: string;
  /** Goes up on every edit, so a save can tell whether someone else got there first. */
  version?: number;
  /** How it was split (T04). Null on rows saved before Glow; they reopen in Exact. */
  split_mode?: SplitMode | null;
  /** The member who added it (T04). Null on rows saved before Glow. */
  created_by?: string | null;
};

export type Split = {
  id?: string;
  expense_id: string;
  user_id: string;
  /** In minor units of the expense's `original_currency`. */
  amount_cents: number;
  /** The percent or share count typed for this person; null for equal and exact (T04). */
  weight?: number | null;
};
