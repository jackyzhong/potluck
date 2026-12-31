// Turning an expense in another currency into the group's home currency.
//
// Pure: no React, no database, no network. The rate itself is looked up in
// src/lib/server/rates.ts.
//
// Two rules hold everywhere:
//
//   1. The converted total is worked out once, when the expense is saved, and
//      stored with it (`base_amount_cents`). Opening a group never looks up a
//      rate, so an old balance can't drift as rates move.
//   2. People's converted shares are carved out of that one converted total,
//      never converted one by one, so they always add up to it exactly.
//      Converting each share separately loses or invents cents.
//
// A group can also change its home currency. The stored total then stays in the
// one it was saved under, and the group's own rate between the two is applied on
// top (./groupCurrency.ts).
//
// `homeGroupData` applies all of this once, where rows enter the app. Everything
// after it (balances, ledger, hero, settle-up) works in the home currency and
// knows nothing about exchange rates.

import type { Expense, RateSource, Split } from "@/src/lib/types";
import type { Payment } from "../balances.ts";
import { CURRENCIES, currencyDecimals } from "../currencies.ts";
import { groupRate, isGroupCurrency, type GroupCurrency } from "./groupCurrency.ts";

// ---------- arithmetic ----------

// Rates are held to 12 decimals, which leaves even a dong-to-pound rate
// (0.00003) with eight significant digits. BigInt keeps the multiplication
// exact, so a half cent always rounds up instead of depending on float noise.
const RATE_DECIMALS = 12;
const pow10 = (n: number) => BigInt(10) ** BigInt(n);
const rateUnits = (rate: number) => BigInt(rate.toFixed(RATE_DECIMALS).replace(".", ""));

/**
 * `cents` of one currency as minor units of another, rounded half up.
 * `rate` is units of `to` per one unit of `from`: 0.00887 for JPY to CAD.
 */
export function convertCents(cents: number, rate: number, from: string, to: string): number {
  const numerator = BigInt(cents) * rateUnits(rate) * pow10(currencyDecimals(to));
  const denominator = pow10(RATE_DECIMALS + currencyDecimals(from));
  const two = BigInt(2);
  return Number((numerator * two + denominator) / (denominator * two));
}

/** The rate a typed home-currency total works out to. */
export function impliedRate(cents: number, baseCents: number, from: string, to: string): number {
  const rate = baseCents / 10 ** currencyDecimals(to) / (cents / 10 ** currencyDecimals(from));
  return Number(rate.toFixed(RATE_DECIMALS));
}

/**
 * Divide `total` in proportion to `parts`, largest remainder first, ties to the
 * earlier part. The result has one entry per part and sums to exactly `total`.
 * A part of 0 gets 0.
 */
export function allocateCents(total: number, parts: readonly number[]): number[] {
  const sum = parts.reduce((acc, p) => acc + BigInt(p), BigInt(0));
  if (sum <= BigInt(0)) return parts.map(() => 0);
  const rows = parts.map((p, index) => {
    const exact = BigInt(total) * BigInt(p);
    return { index, floor: exact / sum, remainder: exact % sum };
  });
  const out = rows.map((r) => Number(r.floor));
  let missing = total - out.reduce((a, b) => a + b, 0);
  rows.sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1
  );
  for (const r of rows) {
    if (missing <= 0) break;
    out[r.index] += 1;
    missing -= 1;
  }
  return out;
}

/** Each member's part of `baseCents`, given what they owe in the original currency. */
export function homeShares(
  baseCents: number,
  shares: Readonly<Record<string, number>>,
  memberOrder: readonly string[]
): Record<string, number> {
  // Ledger order decides who takes a leftover cent, as in every other split.
  const known = memberOrder.filter((id) => id in shares);
  const ids = [...known, ...Object.keys(shares).filter((id) => !known.includes(id)).sort()];
  const cents = allocateCents(baseCents, ids.map((id) => shares[id]));
  return Object.fromEntries(ids.map((id, i) => [id, cents[i]]));
}

// ---------- rows ----------

/** A stored conversion, read off an expense row. */
export type StoredConversion = {
  baseCents: number;
  rate: number;
  source: RateSource;
  rateDate: string | null;
};

type ConversionColumns = Pick<Expense, "base_amount_cents" | "exchange_rate" | "rate_source" | "rate_date">;

export function storedConversion(row: ConversionColumns): StoredConversion | null {
  if (row.base_amount_cents == null || row.exchange_rate == null || row.rate_source == null) return null;
  return {
    baseCents: Number(row.base_amount_cents),
    rate: Number(row.exchange_rate),
    source: row.rate_source,
    rateDate: row.rate_date ?? null
  };
}

/** What an expense counts as in the group's current home currency. */
export type HomeConversion = Omit<StoredConversion, "source"> & {
  /**
   * "group": it was never converted itself, only by the group's rate.
   * "one-for-one": the same, for an old foreign expense that counts one for one.
   */
  source: RateSource | "group" | "one-for-one";
  /** The group's rate was applied, because this was saved under another home currency. */
  viaGroup?: boolean;
};

/**
 * What a row counts as in the home currency now. Null when it counts as entered:
 * it is in that currency, or it is an old foreign expense counting one for one.
 */
export function conversionInHome(
  row: Pick<Expense, "amount_cents" | "original_currency" | "base_currency"> & ConversionColumns,
  group: GroupCurrency
): HomeConversion | null {
  const { home } = group;
  const currency = row.original_currency;
  if (currency === home) return null;
  const stored = storedConversion(row);
  const savedIn = row.base_currency ?? group.first;
  if (savedIn === home) return stored;
  // An old one-for-one expense is read as that many cents of the first currency.
  const ownRate = stored?.rate ?? 10 ** (currencyDecimals(currency) - currencyDecimals(savedIn));
  const between = groupRate(group, savedIn, home);
  return {
    baseCents: convertCents(stored?.baseCents ?? row.amount_cents, between, savedIn, home),
    rate: Number((ownRate * between).toFixed(RATE_DECIMALS)),
    source: stored?.source ?? (savedIn === currency ? "group" : "one-for-one"),
    rateDate: stored?.rateDate ?? null,
    viaGroup: true
  };
}

/** What a foreign expense or payment was entered as, for showing beside its home-currency value. */
export type OriginalAmount = {
  cents: number;
  currency: string;
  /**
   * False for a foreign expense saved before Potluck had exchange rates. It
   * still counts one for one, as it did then, until someone edits it.
   */
  converted: boolean;
};

/**
 * An expense in the group's home currency. It deliberately has no
 * `original_currency` and requires `original`, so a raw row can't be passed
 * where home-currency amounts are expected, or the other way round.
 */
export type HomeExpense = Omit<Expense, "original_currency" | "base_currency" | keyof ConversionColumns> & {
  /** Null when the expense was entered in the home currency. */
  original: OriginalAmount | null;
};

type StoredPayment = { amount_cents: number; original_currency: string };

/** A payment in the group's home currency, kept apart from the stored row in the same way. */
export type HomePayment<P extends StoredPayment = Payment> = Omit<P, "original_currency"> & {
  original: OriginalAmount | null;
};

/** Rows as the database returns them, plus what is needed to read them. */
export type StoredRows<P> = {
  currency: GroupCurrency;
  memberOrder: string[];
  expenses: Expense[];
  splits: Split[];
  payments: P[];
};

/**
 * The group's rows with every amount in the home currency: the only way rows
 * should reach the calculation layer.
 */
export function homeGroupData<P extends StoredPayment>(rows: StoredRows<P>): {
  memberOrder: string[];
  expenses: HomeExpense[];
  splits: Split[];
  payments: HomePayment<P>[];
} {
  const { currency, memberOrder } = rows;
  const homeCurrency = currency.home;
  const rank = new Map(memberOrder.map((id, i) => [id, i]));
  const byExpense = new Map<string, Split[]>();

  const expenses = rows.expenses.map((row): HomeExpense => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out of `rest`
    const { original_currency, base_currency, base_amount_cents, exchange_rate, rate_source, rate_date, ...rest } = row;
    const conversion = conversionInHome(row, currency);
    if (conversion) byExpense.set(row.id, []);
    return {
      ...rest,
      amount_cents: conversion?.baseCents ?? row.amount_cents,
      original:
        original_currency === homeCurrency
          ? null
          : { cents: row.amount_cents, currency: original_currency, converted: conversion !== null }
    };
  });

  // Splits of an unconverted expense are already right; only the others change.
  const splits: Split[] = [];
  for (const split of rows.splits) {
    const bucket = byExpense.get(split.expense_id);
    if (bucket) bucket.push(split);
    else splits.push(split);
  }
  for (const expense of expenses) {
    const bucket = byExpense.get(expense.id);
    if (!bucket) continue;
    // The database returns splits in no particular order, so put them in ledger
    // order before deciding who takes a leftover cent.
    const last = memberOrder.length;
    bucket.sort(
      (a, b) =>
        (rank.get(a.user_id) ?? last) - (rank.get(b.user_id) ?? last) || (a.user_id < b.user_id ? -1 : 1)
    );
    const cents = allocateCents(expense.amount_cents, bucket.map((s) => s.amount_cents));
    bucket.forEach((s, i) => splits.push({ ...s, amount_cents: cents[i] }));
  }

  const payments = rows.payments.map((row): HomePayment<P> => {
    const { original_currency, ...rest } = row;
    if (original_currency === homeCurrency) return { ...rest, original: null };
    // Payments have no rate of their own. The group's is all they need, because
    // they are recorded in whatever its home currency was at the time. One in any
    // other currency is from before that was checked, and counts one for one.
    const converted = isGroupCurrency(currency, original_currency);
    const savedIn = converted ? original_currency : currency.first;
    return {
      ...rest,
      amount_cents: convertCents(row.amount_cents, groupRate(currency, savedIn, homeCurrency), savedIn, homeCurrency),
      original: { cents: row.amount_cents, currency: original_currency, converted }
    };
  });

  return { memberOrder, expenses, splits, payments };
}

// ---------- saving ----------

/** How a save says what the expense counts as. The server turns it into columns. */
export type ConversionChoice =
  /** Look up the published rate for this day. */
  | { kind: "published"; day: string }
  /** The home-currency total, as typed. */
  | { kind: "manual"; baseCents: number }
  /** Editing: leave the rate it already has, even if the amount changed. */
  | { kind: "keep" };

/**
 * The home-currency total of an edit that keeps its rate. An untouched amount
 * keeps its stored total to the cent, which matters for typed totals: their
 * rate is worked out from the total, not the other way round. With no stored
 * conversion the expense goes on counting one for one.
 */
export function keptBaseCents(
  stored: HomeConversion | null,
  storedCents: number,
  cents: number,
  from: string,
  to: string
): number {
  if (!stored) return cents;
  return cents === storedCents ? stored.baseCents : convertCents(cents, stored.rate, from, to);
}

/**
 * Which conversion the composer is on, worked out from what is on screen so
 * that undoing a change to the currency or the date brings the old rate back.
 *
 *   typed        the person typed the home-currency total themselves
 *   keep         editing, and nothing the rate depends on has changed
 *   published    look one up for the expense's date
 */
export function conversionKind(input: {
  currency: string;
  homeCurrency: string;
  day: string;
  /** The home-currency total as typed, or null when it hasn't been touched. */
  typed: string | null;
  /** "Use the published rate" was pressed. */
  wantsPublished: boolean;
  /** The expense being edited, or null for a new one. */
  stored: { currency: string; day: string; conversion: HomeConversion | null } | null;
}): "none" | "typed" | "keep" | "published" {
  const { currency, homeCurrency, day, typed, wantsPublished, stored } = input;
  if (currency === homeCurrency) return "none";
  if (typed !== null) return "typed";
  if (stored && !wantsPublished && stored.currency === currency) {
    // A published rate belongs to its date. A typed total, or counting one for
    // one, was somebody's decision and has nothing to do with the date.
    if (stored.conversion?.source !== "published" || stored.day === day) return "keep";
  }
  return "published";
}

// ---------- wording ----------

const RATE_FORMAT = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 5 });

/**
 * "1 USD = 1.4123 CAD" or "1 CAD = 112.83 JPY": whichever way round keeps the
 * number at 1 or more, because "1 JPY = 0.0088629 CAD" means nothing to anyone.
 */
export function rateText(rate: number, from: string, to: string): string {
  return rate >= 1
    ? `1 ${from} = ${RATE_FORMAT.format(rate)} ${to}`
    : `1 ${to} = ${RATE_FORMAT.format(1 / rate)} ${from}`;
}

const RATE_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const RATE_DAY_YEAR = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC"
});

/** "Sep 18 rate", "Sep 18, 2025 rate", or "today's rate". */
export function rateDayText(rateDate: string, today: string): string {
  if (rateDate >= today) return "today's rate";
  const date = new Date(`${rateDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "published rate";
  return `${(rateDate.slice(0, 4) === today.slice(0, 4) ? RATE_DAY : RATE_DAY_YEAR).format(date)} rate`;
}

/** "Japanese yen" for JPY; the code itself if we don't know it. */
export function currencyName(code: string): string {
  return CURRENCIES[code]?.name ?? code;
}

/** The line under a converted total in the details panel. `today` is the viewer's own day. */
export function conversionNote(stored: HomeConversion, from: string, to: string, today: string): string {
  const rate = rateText(stored.rate, from, to);
  if (stored.source === "group") return `${rate} · the group's rate`;
  if (stored.source === "one-for-one") return `${rate} · from one for one, before exchange rates`;
  const own = stored.source === "published" && stored.rateDate ? rateDayText(stored.rateDate, today) : null;
  // With the group's rate on top, this isn't the number that was published or typed.
  if (stored.viaGroup) return `${rate} · ${own ? `from ${own.startsWith("today") ? "" : "the "}${own}` : "from a total set by hand"}`;
  return `${rate} · ${own ?? "set by hand"}`;
}

/**
 * True when a typed total is so far from the published rate that it is more
 * likely a slip (a missing zero, or an amount changed afterwards) than a card
 * company's margin.
 */
export function looksOff(typedCents: number, publishedCents: number): boolean {
  return publishedCents > 0 && (typedCents > publishedCents * 1.25 || typedCents < publishedCents * 0.75);
}
