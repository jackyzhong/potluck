// A group's home currency, which can be changed at any time, and what is needed
// to show rows recorded under one home currency in another.
//
// Changing it rewrites nothing. The group keeps one rate for each currency it has
// used as home, all measured against the first one, so there is exactly one rate
// between any two of them and it is the same in both directions. That is why
// changing to US dollars and back gives everyone the balance they had before.

import { CURRENCIES } from "../currencies.ts";

/** Units of a currency per one unit of the group's first one, and the day that is from. */
export type HomeRate = { rate: number; date: string };

export type GroupCurrency = {
  /** What balances are shown in now. */
  home: string;
  /** What the group started with. Every rate below is measured against it. */
  first: string;
  /** The other currencies this group has used as home. */
  rates: Readonly<Record<string, HomeRate>>;
};

/** The columns of a `ledgers` row this is stored in. Copies saved by older versions lack the last two. */
export type CurrencyColumns = {
  base_currency: string | null;
  first_currency?: string | null;
  home_rates?: Record<string, HomeRate> | null;
};

export function groupCurrency(ledger: CurrencyColumns): GroupCurrency {
  const home = ledger.base_currency || "CAD";
  return { home, first: ledger.first_currency ?? home, rates: ledger.home_rates ?? {} };
}

/** True for every currency this group has, or has had, as home. */
export function isGroupCurrency(group: GroupCurrency, code: string): boolean {
  return code === group.home || code === group.first || Object.hasOwn(group.rates, code);
}

const perFirst = (group: GroupCurrency, code: string): number => (code === group.first ? 1 : group.rates[code].rate);

/** Units of `to` per one unit of `from`, both currencies this group has had. */
export function groupRate(group: GroupCurrency, from: string, to: string): number {
  return from === to ? 1 : perFirst(group, to) / perFirst(group, from);
}

/**
 * The currencies whose rate against the first one has to be looked up to change
 * to `to`. Normally only one the group has never used: the others keep their
 * rate, so that going back shows what was there before. `refresh` asks for
 * today's rate anyway.
 */
export function ratesToLookUp(group: GroupCurrency, to: string, refresh: boolean): string[] {
  const wanted = refresh ? [group.home, to] : isGroupCurrency(group, to) ? [] : [to];
  return [...new Set(wanted)].filter((code) => code !== group.first);
}

/** The group once its home currency is `to`, with `found` added to its rates. */
export function withHome(group: GroupCurrency, to: string, found: Readonly<Record<string, HomeRate>>): GroupCurrency {
  return { ...group, home: to, rates: { ...group.rates, ...found } };
}

/** The day the rate between two of the group's currencies is from, or null when it comes from two lookups. */
export function groupRateDate(group: GroupCurrency, a: string, b: string): string | null {
  const dates = [...new Set([a, b])].filter((code) => code !== group.first).map((code) => group.rates[code]?.date);
  return dates.length > 0 && dates.every((d) => d !== undefined && d === dates[0]) ? dates[0] : null;
}

export const isCurrencyCode = (value: unknown): value is string =>
  typeof value === "string" && Object.hasOwn(CURRENCIES, value);
