// "Copy for AI": builds a receipt-splitting prompt for any AI chat and parses
// the Potluck link the AI returns.
//
// Everything travels in the URL fragment (#add=1&...) so receipt details never
// reach the server or its logs. The input is untrusted: every field except
// add=1 is optional, bad values are ignored with plain-English notes rather
// than throwing, and names are decoded only after splitting raw `,` and `:`
// separators so commas and colons inside member names survive intact.
//
// Pure: no React, no browser globals, so `npm test` runs it directly.

import { CURRENCIES, currencyDecimals } from "../currencies.ts";
import { isCalendarDay, LIMITS } from "../validation.ts";
import { parseAmountCents } from "./composer.ts";
import type { StoredRow } from "./composerSplit.ts";

export type AiMember = {
  id: string;
  name: string;
};

export type AiPromptOptions = {
  /** Canonical group URL without query or fragment, e.g. "https://example.com/g/otter-lantern-maple-brave". */
  groupUrl: string;
  /** Group's home currency code, e.g. "CAD". */
  homeCurrency: string;
  /** Today's date as "YYYY-MM-DD". */
  today: string;
  /** Active member names in ledger order. */
  memberNames: readonly string[];
};

export type AiLinkData = {
  description?: string | null;
  /** In minor units of `currency` (cents for CAD, yen for JPY). */
  amountCents?: number | null;
  currency?: string;
  /** "YYYY-MM-DD". */
  date?: string | null;
  payerName?: string | null;
  /** Exact amounts per person. Takes precedence over `forNames`. */
  split?: readonly { name: string; amountCents: number }[];
  /** Equal split among these people (used when `split` is omitted). */
  forNames?: readonly string[];
};

export type ParsedAiLink = {
  description: string | null;
  /** In minor units of `currency`, or null when omitted or unusable. */
  amountCents: number | null;
  /** Validated ISO currency code; falls back to `homeCurrency`. */
  currency: string;
  /** Validated "YYYY-MM-DD", or null when omitted or invalid. */
  date: string | null;
  /** Matched active member id, or null when omitted or unknown. */
  payerId: string | null;
  /** Active member ids to include in an equal split (everyone when neither `split` nor `for` applies). */
  participantIds: string[];
  /** `"exact"` when `split` produced at least one valid row, otherwise `"equal"`. */
  splitMode: "equal" | "exact";
  /** Populated when `splitMode === "exact"`. */
  splits?: StoredRow[];
  /** Plain-English notes describing anything that was dropped from the link. */
  problems: string[];
};

// Ordinary decimal amounts only: no currency letters or scientific notation ("1e5").
const PLAIN_AMOUNT = /^(?:\d+(?:,\d{3})*|\d+)(?:\.\d+)?$|^\.\d+$/;
const MAX_QUOTED_LENGTH = 30;

function formatMajorUnits(cents: number, decimals: number): string {
  if (decimals === 0) return String(Math.trunc(cents));
  const scale = 10 ** decimals;
  const whole = Math.trunc(cents / scale);
  const frac = String(Math.abs(cents % scale)).padStart(decimals, "0");
  return `${whole}.${frac}`;
}

function decodePart(raw: string): string | null {
  try {
    // Turn form-style "+" into spaces before decoding so `%2B` stays a literal "+".
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return null;
  }
}

function normalizeName(name: string): string {
  return name.normalize("NFC").trim().toLowerCase();
}

function safeQuote(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_QUOTED_LENGTH) return clean;
  return `${clean.slice(0, MAX_QUOTED_LENGTH - 1)}…`;
}

function parsePlainAmount(
  text: string,
  decimals: number,
  allowZero: boolean
): { ok: true; cents: number } | { ok: false; reason: "unreadable" | "too_large" } {
  if (!PLAIN_AMOUNT.test(text)) return { ok: false, reason: "unreadable" };
  const cents = parseAmountCents(text, decimals);
  if (cents === null) {
    const frac = text.split(".")[1] ?? "";
    return frac.length > decimals
      ? { ok: false, reason: "unreadable" }
      : { ok: false, reason: "too_large" };
  }
  if (cents > LIMITS.amountCents) return { ok: false, reason: "too_large" };
  if (!allowZero && cents <= 0) return { ok: false, reason: "unreadable" };
  return { ok: true, cents };
}

/** Build the URL fragment (`#add=1&...`) with each member name encoded before joining. */
export function buildAiFragment(data: AiLinkData): string {
  const currency = data.currency && Object.hasOwn(CURRENCIES, data.currency) ? data.currency : undefined;
  const decimals = currency ? currencyDecimals(currency) : 2;
  const parts: string[] = ["add=1"];

  if (data.description) parts.push(`what=${encodeURIComponent(data.description)}`);
  if (data.amountCents !== undefined && data.amountCents !== null) {
    parts.push(`total=${formatMajorUnits(data.amountCents, decimals)}`);
  }
  if (currency) parts.push(`currency=${encodeURIComponent(currency)}`);
  if (data.date) parts.push(`date=${encodeURIComponent(data.date)}`);
  if (data.payerName) parts.push(`paid=${encodeURIComponent(data.payerName)}`);
  if (data.split && data.split.length > 0) {
    const encoded = data.split
      .map(({ name, amountCents }) => `${encodeURIComponent(name)}:${formatMajorUnits(amountCents, decimals)}`)
      .join(",");
    parts.push(`split=${encoded}`);
  } else if (data.forNames && data.forNames.length > 0) {
    parts.push(`for=${data.forNames.map((name) => encodeURIComponent(name)).join(",")}`);
  }

  return `#${parts.join("&")}`;
}

/** Build a complete AI prefill link for a group URL. */
export function buildAiLink(groupUrl: string, data: AiLinkData): string {
  return `${groupUrl.replace(/#.*$/, "")}${buildAiFragment(data)}`;
}

/**
 * Build the prompt copied by "Copy for AI". Short and concrete so any AI chat
 * can turn a receipt photo into a valid Potluck link on the first try.
 */
export function buildAiPrompt({ groupUrl, homeCurrency, today, memberNames }: AiPromptOptions): string {
  const cleanUrl = groupUrl.replace(/[?#].*$/, "");
  const first = memberNames[0] ?? "Sam";
  const second = memberNames[1];
  // 8450 formats as 84.50 for 2-decimal currencies and 8450 for 0-decimal ones (JPY).
  const exampleTotal = 8450;
  const exampleSplit = second
    ? [
        { name: first, amountCents: 2050 },
        { name: second, amountCents: 6400 }
      ]
    : [{ name: first, amountCents: exampleTotal }];

  const exampleLink = buildAiLink(cleanUrl, {
    description: "Dinner",
    amountCents: exampleTotal,
    currency: homeCurrency,
    date: today,
    payerName: first,
    split: exampleSplit
  });

  const membersLine = memberNames.length > 0 ? memberNames.join(", ") : "(no members yet)";

  return [
    "Split the receipt I'm about to share for our Potluck group.",
    "",
    "Group details:",
    `- Members (use only these exact names): ${membersLine}`,
    `- Home currency: ${homeCurrency}`,
    `- Today's date: ${today}`,
    "",
    "Rules:",
    "- If the receipt doesn't say who had what or who paid, ask me before making the link.",
    "- Share tax, tip, fees, and discounts in proportion to each person's subtotal.",
    "- Make the split amounts add up to the exact total (adjust by a cent if needed so the sum matches).",
    "- Use the receipt's 3-letter currency code (for example CAD, USD, EUR, JPY) and plain numbers with no currency symbols (whole numbers for 0-decimal currencies like JPY).",
    "- Once everything is clear, reply with only the Potluck link and a short summary table.",
    "",
    "Link format:",
    `${cleanUrl}#add=1&what=<description>&total=<amount>&currency=<CODE>&date=<YYYY-MM-DD>&paid=<name>&split=<name>:<amount>,<name>:<amount>`,
    "",
    "- For an equal split between some people, use &for=<name>,<name> instead of &split=... (or omit both to split equally between everyone).",
    `- Keep <description> to ${LIMITS.description} characters or less.`,
    '- Percent-encode special characters in values; in split and for, percent-encode each name before joining with ":" and "," (for example spaces as %20, commas as %2C, colons as %3A).',
    "- Example:",
    exampleLink
  ].join("\n");
}

/**
 * Parse a URL fragment (`#add=1&...`) into an Add-expense prefill and a list
 * of plain-English problems for anything dropped. Returns null when the
 * fragment is not an AI add link (missing `add=1`). Never throws.
 */
export function parseAiFragment(
  fragment: string,
  opts: { members: readonly AiMember[]; homeCurrency: string }
): ParsedAiLink | null {
  const raw = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (!raw) return null;

  // Split the raw fragment manually so percent-encoded "," and ":" inside names
  // stay encoded until after `split` and `for` are split on their separators.
  const params = new Map<string, string>();
  for (const pair of raw.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    const key = decodePart(pair.slice(0, eq));
    if (key !== null) params.set(key.trim().toLowerCase(), pair.slice(eq + 1));
  }

  if (params.get("add") !== "1") return null;

  const problems: string[] = [];
  const addProblem = (msg: string) => {
    if (!problems.includes(msg)) problems.push(msg);
  };

  /** One field, decoded and trimmed. Null when it is missing, blank or unreadable (which is noted). */
  const field = (key: string, label: string): string | null => {
    const text = decodePart(params.get(key) ?? "");
    if (text === null) addProblem(`Ignored an unreadable ${label}.`);
    return text?.trim() || null;
  };

  const byName = new Map(opts.members.map((m) => [normalizeName(m.name), m]));
  /** The member with this name, or null (which is noted). */
  const memberNamed = (name: string): AiMember | null => {
    const match = byName.get(normalizeName(name));
    if (!match) addProblem(`Couldn't match "${safeQuote(name)}" to anyone in this group.`);
    return match ?? null;
  };

  // Currency comes first: it decides how many decimals the amounts have.
  let currency = opts.homeCurrency;
  const code = field("currency", "currency")?.toUpperCase();
  if (code && Object.hasOwn(CURRENCIES, code)) currency = code;
  else if (code) addProblem(`Currency "${safeQuote(code)}" isn't supported; used ${opts.homeCurrency} instead.`);
  const decimals = currencyDecimals(currency);

  let description = field("what", "description");
  if (description && description.length > LIMITS.description) {
    addProblem(`Ignored the description because it's over ${LIMITS.description} characters.`);
    description = null;
  }

  let amountCents: number | null = null;
  const total = field("total", "total");
  if (total) {
    const parsed = parsePlainAmount(total, decimals, false);
    if (parsed.ok) amountCents = parsed.cents;
    else if (parsed.reason === "too_large") addProblem("Ignored the total because it's too large.");
    else addProblem(`Ignored total "${safeQuote(total)}" because it couldn't be read.`);
  }

  let date = field("date", "date");
  if (date && !isCalendarDay(date)) {
    addProblem(`Ignored invalid date "${safeQuote(date)}".`);
    date = null;
  }

  const payerName = field("paid", "payer name");
  const payerId = payerName ? (memberNamed(payerName)?.id ?? null) : null;

  // Who it is split between (`split` for exact amounts, otherwise `for` for equal between some).
  let splitMode: "equal" | "exact" = "equal";
  let participantIds = opts.members.map((m) => m.id);
  let splits: StoredRow[] | undefined;

  const rawSplit = params.get("split");
  const rawFor = params.get("for");

  if (rawSplit) {
    const entries = rawSplit.split(",").filter((e) => e !== "");
    const capped = entries.slice(0, LIMITS.splits);
    if (entries.length > LIMITS.splits) {
      addProblem(`Ignored split entries past the limit of ${LIMITS.splits} people.`);
    }

    const rows: StoredRow[] = [];
    const seenIds = new Set<string>();

    for (const entry of capped) {
      const colon = entry.lastIndexOf(":");
      if (colon === -1) {
        addProblem("Ignored a split entry that couldn't be read.");
        continue;
      }
      const rawName = entry.slice(0, colon);
      const rawAmt = entry.slice(colon + 1);

      const decodedName = decodePart(rawName);
      if (decodedName === null) {
        addProblem("Ignored a split entry with an unreadable name.");
        continue;
      }
      const trimmedName = decodedName.trim();
      if (!trimmedName) {
        addProblem("Ignored a split entry with no name.");
        continue;
      }
      const member = memberNamed(trimmedName);
      if (!member) continue;

      const decodedAmt = decodePart(rawAmt);
      if (decodedAmt === null) {
        addProblem(`Ignored ${member.name}'s unreadable split amount.`);
        continue;
      }
      const trimmedAmt = decodedAmt.trim();
      const parsed = parsePlainAmount(trimmedAmt, decimals, true);
      if (!parsed.ok) {
        if (parsed.reason === "too_large") {
          addProblem(`Ignored ${member.name}'s split amount because it's too large.`);
        } else {
          addProblem(`Ignored ${member.name}'s amount "${safeQuote(trimmedAmt)}" because it couldn't be read.`);
        }
        continue;
      }

      if (seenIds.has(member.id)) {
        addProblem(`${member.name} was listed more than once; kept the first amount.`);
        continue;
      }
      seenIds.add(member.id);
      rows.push({ userId: member.id, amountCents: parsed.cents, weight: null });
    }

    if (rows.length > 0) {
      splitMode = "exact";
      splits = rows;
      participantIds = rows.map((r) => r.userId);
    }
  } else if (rawFor) {
    const entries = rawFor.split(",").filter((e) => e !== "");
    const capped = entries.slice(0, LIMITS.splits);
    if (entries.length > LIMITS.splits) {
      addProblem(`Ignored people past the limit of ${LIMITS.splits}.`);
    }

    const matched: string[] = [];
    const seenIds = new Set<string>();

    for (const rawName of capped) {
      const decodedName = decodePart(rawName);
      if (decodedName === null) {
        addProblem("Ignored a name that couldn't be read.");
        continue;
      }
      const trimmedName = decodedName.trim();
      if (!trimmedName) continue;
      const member = memberNamed(trimmedName);
      if (!member) continue;
      if (!seenIds.has(member.id)) {
        seenIds.add(member.id);
        matched.push(member.id);
      }
    }

    if (matched.length > 0) {
      participantIds = matched;
    }
  }

  return {
    description,
    amountCents,
    currency,
    date,
    payerId,
    participantIds,
    splitMode,
    ...(splits ? { splits } : {}),
    problems
  };
}
