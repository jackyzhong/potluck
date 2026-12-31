import "server-only";

// Exchange rates, looked up on the server while an expense is being added.
//
// Source: Frankfurter (https://frankfurter.dev), which blends the reference
// rates central banks publish. Free, no key, updated through the day, with
// history. To move to another source, change `fetchRate` and nothing else.
//
// This is only reached while someone is adding or editing a foreign expense.
// The result is stored on the expense, so opening a group never comes here.

import { CURRENCIES } from "@/src/lib/currencies";
import { isCalendarDay } from "@/src/lib/validation";

export type Rate = {
  /** Units of `to` per one unit of `from`. */
  rate: number;
  /** The day the rate is from, never later than the day asked for. */
  date: string;
};

/** `none`: there isn't one and won't be. `unavailable`: it couldn't be asked. */
export type NoRate = "none" | "unavailable";

const ENDPOINT = "https://api.frankfurter.dev/v2/rate";
const TIMEOUT_MS = 5000;
/** Today's rate can still be revised, so look again after an hour. */
const CACHE_SECONDS = 3600;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The day to ask the source for. It has nothing for dates weeks ahead, and an
 * expense can be dated ahead (a booking paid now for next month), so the future
 * gets the newest rate there is. Tomorrow is allowed because it is already
 * tomorrow for some people, and for some banks.
 */
function askableDay(day: string): string {
  const tomorrow = new Date(Date.now() + DAY_MS).toISOString().slice(0, 10);
  return day < tomorrow ? day : tomorrow;
}

async function fetchRate(from: string, to: string, day: string): Promise<Rate | NoRate> {
  const response = await fetch(`${ENDPOINT}/${from}/${to}?date=${day}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    next: { revalidate: CACHE_SECONDS }
  });
  if (!response.ok) {
    console.error(`rates: ${from} to ${to} on ${day} returned ${response.status}`);
    return response.status === 404 ? "none" : "unavailable";
  }
  const body = (await response.json()) as { rate?: unknown; date?: unknown } | null;
  if (typeof body?.rate !== "number" || !Number.isFinite(body.rate) || body.rate <= 0 || !isCalendarDay(body.date)) {
    console.error(`rates: ${from} to ${to} on ${day} returned something unreadable`);
    return "unavailable";
  }
  // Late in the evening here it is already tomorrow where some banks publish.
  return { rate: body.rate, date: body.date > day ? day : body.date };
}

/** The published rate for a day, or why there isn't one. */
export async function lookUpRate(from: string, to: string, day: string): Promise<Rate | NoRate> {
  if (!Object.hasOwn(CURRENCIES, from) || !Object.hasOwn(CURRENCIES, to) || from === to || !isCalendarDay(day)) {
    return "none";
  }
  try {
    return await fetchRate(from, to, askableDay(day));
  } catch (error) {
    console.error(`rates: ${from} to ${to} on ${day} failed:`, error);
    return "unavailable";
  }
}
