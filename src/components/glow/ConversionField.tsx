"use client";

// "Counts as CA$ 44.31": what a foreign expense comes to in the group's home
// currency, on the composer's gradient card. It starts as the published rate
// and can be typed over, for when a card statement says otherwise.

import {
  conversionNote,
  convertCents,
  currencyName,
  impliedRate,
  looksOff,
  rateDayText,
  rateText,
  type HomeConversion
} from "@/src/lib/glow/conversion";
import { filterAmountInput } from "@/src/lib/glow/composer";
import { formatMoney } from "@/src/lib/glow/money";
import { currencyDecimals } from "@/src/lib/currencies";
import { currencyPrefix } from "./SplitBodies";
import type { RateQuote } from "./useRateQuote";

export type ConversionFieldProps = {
  kind: "typed" | "keep" | "published";
  /** What the expense was paid in, and what the group settles in. */
  currency: string;
  homeCurrency: string;
  /** The amount in `currency`, or null while there isn't one. */
  totalCents: number | null;
  /** What it comes to, or null while that isn't known. */
  baseCents: number | null;
  /** The text in the field once someone has typed there. */
  typed: string | null;
  /** The conversion being kept, when `kind` is "keep". Null: counted one for one. */
  stored: HomeConversion | null;
  quote: RateQuote;
  /** The expense's day, and the viewer's own today, both "2026-09-18". */
  day: string;
  today: string;
  /** Null puts the field back to working itself out. */
  onType: (text: string | null) => void;
  onUsePublished: () => void;
  onRetry: () => void;
};

const linkButton =
  "-my-2 min-h-11 shrink-0 cursor-pointer border-0 bg-transparent px-0 text-left font-bold text-on-glow underline underline-offset-2 focus-visible:rounded-input focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-glow";

export function ConversionField(props: ConversionFieldProps) {
  const { kind, currency, homeCurrency, totalCents, baseCents, typed, stored, quote, day, today } = props;
  const decimals = currencyDecimals(homeCurrency);
  const shown = typed ?? (baseCents === null ? "" : (baseCents / 10 ** decimals).toFixed(decimals));
  const failed = kind !== "keep" && quote.status === "failed";

  const rateLabel = day >= today ? "Use today's rate" : `Use the ${rateDayText(day, today)}`;
  const tryAgain = { label: "Try again", run: props.onRetry };

  let note: string;
  let action: { label: string; run: () => void } | null = null;
  if (kind === "keep") {
    note = stored
      ? conversionNote(stored, currency, homeCurrency, today)
      : "Counted one for one, from before exchange rates.";
    if (stored?.source !== "published") action = { label: rateLabel, run: props.onUsePublished };
  } else if (kind === "published") {
    note =
      quote.status === "ready" && quote.estimate
        ? `Estimate, from ${quote.date < today ? "the " : ""}${rateDayText(quote.date, today)}. The real one is looked up when this sends.`
        : quote.status === "ready"
          ? `${rateText(quote.rate, currency, homeCurrency)} · ${rateDayText(quote.date, today)}`
          : failed
            ? `Couldn't get a rate for the ${currencyName(currency)}. Type what it came to in ${homeCurrency}.`
            : "Getting the rate…";
    if (failed) action = tryAgain;
  } else {
    const published =
      quote.status === "ready" && totalCents !== null
        ? convertCents(totalCents, quote.rate, currency, homeCurrency)
        : null;
    const rate =
      totalCents !== null && baseCents !== null && baseCents > 0
        ? rateText(impliedRate(totalCents, baseCents, currency, homeCurrency), currency, homeCurrency)
        : null;
    note =
      published !== null && baseCents !== null && looksOff(baseCents, published)
        ? `Check this total: the published rate gives ${formatMoney(published, { currency: homeCurrency })}.`
        : rate
          ? `${rate} · set by hand`
          : "Type what it came to, for example from your card statement.";
    action = failed ? tryAgain : { label: rateLabel, run: props.onUsePublished };
  }

  return (
    <div className="flex flex-col gap-1 border-t border-on-glow/25 pt-2.5">
      <label className="flex items-center justify-between gap-3">
        <span className="text-[length:var(--text-meta)] font-semibold">Counts as</span>
        <span className="flex h-10 w-[168px] max-w-[60%] items-center gap-1.5 rounded-input bg-on-glow-input px-3 tabular-nums focus-within:outline-2 focus-within:outline-on-glow max-sm:h-11">
          <span className="text-[length:var(--text-meta)]">{currencyPrefix(homeCurrency)}</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={`Total in ${homeCurrency}`}
            placeholder={kind === "published" && quote.status === "loading" ? "…" : (0).toFixed(decimals)}
            value={shown}
            onChange={(e) => props.onType(filterAmountInput(e.target.value, decimals))}
            onBlur={(e) => {
              // Emptied and left: go back to the published rate, if there is one.
              if (e.target.value.trim() === "" && !failed) props.onType(null);
            }}
            className="min-w-0 w-full flex-1 border-0 bg-transparent p-0 text-right font-bold text-on-glow outline-none max-sm:text-[16px] placeholder:font-normal placeholder:text-on-glow/60"
          />
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-x-2 text-[length:var(--text-meta)]">
        <span role="status">{note}</span>
        {action ? (
          <button type="button" onClick={action.run} className={linkButton}>
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
