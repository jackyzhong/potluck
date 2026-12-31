// Validation for everything a browser sends to a server action.
//
// Server actions are reachable by a plain POST from anyone, not only through
// the app's UI, so nothing here may assume the form did its job. Each parser
// takes `unknown` and either returns a clean value or a message safe to show.
//
// Kept free of Next.js and Supabase imports so `npm test` can exercise it.

import { CURRENCIES } from "./currencies.ts";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const LIMITS = {
  title: 50,
  memberName: 50,
  description: 50,
  note: 50,
  emoji: 32,
  splits: 200,
  // Large enough for any real expense, small enough that sums of many of them
  // stay well inside Number.MAX_SAFE_INTEGER.
  amountCents: 1_000_000_000_00
} as const;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function fail<T>(error: string): Parsed<T> {
  return { ok: false, error };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requiredText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

/** Blank becomes null; anything that is not a string, or is too long, fails. */
function optionalText(value: unknown, max: number): { ok: boolean; value: string | null } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, value: null };
  const trimmed = value.trim();
  if (trimmed.length > max) return { ok: false, value: null };
  return { ok: true, value: trimmed.length > 0 ? trimmed : null };
}

function positiveCents(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= LIMITS.amountCents
    ? (value as number)
    : null;
}

function currency(value: unknown): string | null {
  return typeof value === "string" && Object.hasOwn(CURRENCIES, value) ? value : null;
}

function timestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

// ---------------------------------------------------------------------------

export type LedgerInput = { title: string; emoji: string; baseCurrency: string; members: string[] };

export function parseLedgerInput(input: unknown): Parsed<LedgerInput> {
  const raw = record(input);
  if (!raw) return fail("Invalid request.");

  const title = requiredText(raw.title, LIMITS.title);
  if (!title) return fail(`Give the group a name of up to ${LIMITS.title} characters.`);

  const emoji = requiredText(raw.emoji, LIMITS.emoji);
  if (!emoji) return fail("Pick an emoji for the group.");

  const baseCurrency = currency(raw.baseCurrency);
  if (!baseCurrency) return fail("Pick a supported currency.");

  if (!Array.isArray(raw.members) || raw.members.length === 0) {
    return fail("Add at least one person to the group.");
  }
  if (raw.members.length > LIMITS.splits) {
    return fail(`Groups can start with up to ${LIMITS.splits} people.`);
  }

  const members: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw.members) {
    const parsed = parseMemberName(entry);
    if (!parsed.ok) return parsed;
    const key = parsed.value.toLowerCase();
    if (seen.has(key)) return fail(`${parsed.value} is already in the list.`);
    seen.add(key);
    members.push(parsed.value);
  }

  return { ok: true, value: { title, emoji, baseCurrency, members } };
}

export function parseMemberName(input: unknown): Parsed<string> {
  const name = requiredText(input, LIMITS.memberName);
  return name
    ? { ok: true, value: name }
    : fail(`Names must be between 1 and ${LIMITS.memberName} characters.`);
}

export const SPLIT_MODES = ["equal", "exact", "percent", "shares"] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];

/** `weight` is the percent or share count typed for the person; null for the other modes. */
export type SplitInput = { userId: string; amountCents: number; weight: number | null };

/**
 * How a foreign expense becomes home currency. `stored` puts back exactly what
 * a deleted expense had, so only an Undo may send it.
 */
export type ConversionInput =
  | { kind: "published"; day: string }
  | { kind: "manual"; baseCents: number }
  | { kind: "keep" }
  | { kind: "stored"; baseCents: number; rate: number; source: "published" | "manual"; rateDate: string | null };

export type ExpenseInput = {
  payerId: string;
  description: string | null;
  amountCents: number;
  currency: string;
  /** Null for an expense in the group's own currency. */
  conversion: ConversionInput | null;
  /**
   * The home currency the form was showing, which `conversion` is into. It can
   * have changed by the time this arrives. Left out, it is the group's current
   * one; for an Undo, the first one the group had, as in the database.
   */
  homeCurrency?: string | null;
  createdAt: string;
  /** Null when the caller sends no mode (the current form), stored as null. */
  splitMode: SplitMode | null;
  /** The member adding the expense. Whether they belong to the ledger is checked by the database. */
  createdBy: string | null;
  splits: SplitInput[];
};

/** Percentages are compared to 100 with this much slack, so 33.33 + 33.33 + 33.34 passes. */
const PERCENT_EPSILON = 1e-6;

function calendarDay(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  // "2026-02-31" parses in some engines by rolling over; it isn't a day.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

export function isCalendarDay(value: unknown): value is string {
  return calendarDay(value) !== null;
}

function parseConversion(input: unknown): Parsed<ConversionInput | null> {
  if (input === null || input === undefined) return { ok: true, value: null };
  const raw = record(input);
  if (!raw) return fail("Invalid request.");
  switch (raw.kind) {
    case "keep":
      return { ok: true, value: { kind: "keep" } };
    case "published": {
      const day = calendarDay(raw.day);
      return day ? { ok: true, value: { kind: "published", day } } : fail("Enter a valid date.");
    }
    case "manual": {
      const baseCents = positiveCents(raw.baseCents);
      return baseCents === null
        ? fail("Enter a converted total greater than zero.")
        : { ok: true, value: { kind: "manual", baseCents } };
    }
    case "stored": {
      const baseCents = positiveCents(raw.baseCents);
      const { rate, source } = raw;
      if (baseCents === null) return fail("Invalid request.");
      if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return fail("Invalid request.");
      if (source !== "published" && source !== "manual") return fail("Invalid request.");
      const rateDate = source === "published" ? calendarDay(raw.rateDate) : null;
      if (source === "published" && rateDate === null) return fail("Invalid request.");
      return { ok: true, value: { kind: "stored", baseCents, rate, source, rateDate } };
    }
    default:
      return fail("Invalid request.");
  }
}

export function parseExpenseInput(input: unknown): Parsed<ExpenseInput> {
  const raw = record(input);
  if (!raw) return fail("Invalid request.");

  if (!isUuid(raw.payerId)) return fail("Choose who paid.");

  const description = optionalText(raw.description, LIMITS.description);
  if (!description.ok) return fail(`Descriptions are limited to ${LIMITS.description} characters.`);

  const amountCents = positiveCents(raw.amountCents);
  if (amountCents === null) return fail("Enter an amount greater than zero.");

  const code = currency(raw.currency);
  if (!code) return fail("Pick a supported currency.");

  const conversion = parseConversion(raw.conversion);
  if (!conversion.ok) return conversion;
  const homeCurrency = raw.homeCurrency == null ? null : currency(raw.homeCurrency);
  if (raw.homeCurrency != null && !homeCurrency) return fail("Invalid request.");

  const createdAt = timestamp(raw.createdAt);
  if (!createdAt) return fail("Enter a valid date.");

  let splitMode: SplitMode | null = null;
  if (raw.splitMode !== null && raw.splitMode !== undefined) {
    if (!SPLIT_MODES.includes(raw.splitMode as SplitMode)) return fail("Pick a valid way to split.");
    splitMode = raw.splitMode as SplitMode;
  }
  const weighted = splitMode === "percent" || splitMode === "shares";

  let createdBy: string | null = null;
  if (raw.createdBy !== null && raw.createdBy !== undefined) {
    if (!isUuid(raw.createdBy)) return fail("Invalid request.");
    createdBy = raw.createdBy.toLowerCase();
  }

  if (!Array.isArray(raw.splits) || raw.splits.length === 0) {
    return fail("Split the expense between at least one person.");
  }
  if (raw.splits.length > LIMITS.splits) return fail("Too many people in one split.");

  const splits: SplitInput[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const entry of raw.splits) {
    const split = record(entry);
    if (!split || !isUuid(split.userId)) return fail("Invalid split.");
    // Zero is allowed: an equal split of 1 cent between three people gives two
    // of them nothing, and that is still a correct split.
    if (!Number.isSafeInteger(split.amountCents) || (split.amountCents as number) < 0) {
      return fail("Invalid split amount.");
    }
    const userId = split.userId.toLowerCase();
    if (seen.has(userId)) return fail("Each person can only appear once in a split.");
    seen.add(userId);

    let weight: number | null = null;
    if (weighted) {
      // Percent and shares can't be reopened without what was typed.
      if (typeof split.weight !== "number" || !Number.isFinite(split.weight) || split.weight < 0) {
        return fail("Invalid split.");
      }
      if (splitMode === "shares" && !Number.isSafeInteger(split.weight)) return fail("Shares must be whole numbers.");
      if (splitMode === "percent" && split.weight > 100) return fail("A percentage can't be more than 100.");
      weight = split.weight;
    } else if (split.weight !== null && split.weight !== undefined) {
      return fail("Invalid split.");
    }

    total += split.amountCents as number;
    splits.push({ userId, amountCents: split.amountCents as number, weight });
  }

  // The invariant every balance depends on: shares add up to exactly the total.
  if (total !== amountCents) return fail("The split doesn't add up to the expense total.");

  if (weighted) {
    const weightTotal = splits.reduce((sum, split) => sum + (split.weight ?? 0), 0);
    if (splitMode === "percent" && Math.abs(weightTotal - 100) > PERCENT_EPSILON) {
      return fail("The percentages must add up to 100.");
    }
    if (splitMode === "shares" && weightTotal < 1) return fail("Give at least one person a share.");
  }

  return {
    ok: true,
    value: {
      payerId: raw.payerId.toLowerCase(),
      description: description.value,
      amountCents,
      currency: code,
      conversion: conversion.value,
      homeCurrency,
      createdAt,
      splitMode,
      createdBy,
      splits
    }
  };
}

export type PaymentInput = {
  payerId: string;
  payeeId: string;
  amountCents: number;
  currency: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
};

export function parsePaymentInput(input: unknown): Parsed<PaymentInput> {
  const raw = record(input);
  if (!raw) return fail("Invalid request.");

  if (!isUuid(raw.payerId) || !isUuid(raw.payeeId)) return fail("Choose who paid and who received it.");
  const payerId = raw.payerId.toLowerCase();
  const payeeId = raw.payeeId.toLowerCase();
  if (payerId === payeeId) return fail("Someone can't pay themselves.");

  const amountCents = positiveCents(raw.amountCents);
  if (amountCents === null) return fail("Enter an amount greater than zero.");

  const code = currency(raw.currency);
  if (!code) return fail("Pick a supported currency.");

  const note = optionalText(raw.note, LIMITS.note);
  if (!note.ok) return fail(`Notes are limited to ${LIMITS.note} characters.`);

  const createdAt = timestamp(raw.createdAt);
  if (!createdAt) return fail("Enter a valid date.");

  let createdBy: string | null = null;
  if (raw.createdBy !== null && raw.createdBy !== undefined) {
    if (!isUuid(raw.createdBy)) return fail("Invalid request.");
    createdBy = raw.createdBy.toLowerCase();
  }

  return { ok: true, value: { payerId, payeeId, amountCents, currency: code, note: note.value, createdAt, createdBy } };
}

/**
 * What every server action returns. Errors are messages safe to show a user;
 * database details are logged on the server and never sent to the browser.
 */
export type ActionResult<T = undefined> = 
  | { ok: true; data: T }
  | {
      ok: false;
      error: string;
      /** Set when an edit was refused because the row changed: the version it is at now. */
      currentVersion?: number;
      /**
       * Set when nothing is wrong with what was sent, and the same thing is worth
       * trying again after this many seconds.
       */
      retryAfter?: number;
      /** The refusal is about how many came at once, not about this one. */
      tooMany?: true;
    };
