"use client";

// Changing the group's home currency (?panel=currency). Pick one, see what it
// does to the viewer's balance, then change it for everyone. Nothing recorded is
// rewritten (src/lib/glow/groupCurrency.ts), which is why this can promise that
// changing back is always possible.

import { useEffect, useMemo, useRef, useState } from "react";
import { setHomeCurrency } from "@/src/app/g/[slug]/actions";
import { useGroupRefresh } from "@/src/components/offline/GroupRefresh";
import { useOffline } from "@/src/lib/offline/connection";
import {
  currencyName,
  groupRate,
  groupRateDate,
  homeGroupData,
  memberTotals,
  rateDayText,
  rateText,
  ratesToLookUp,
  withHome,
  type GroupCurrency,
  type HomeRate
} from "@/src/lib/glow";
import { Button } from "./Button";
import { CurrencyPicker } from "./CurrencyPicker";
import { CheckIcon } from "./icons";
import { Money } from "./Money";
import { PILL_OPTION_CLASS } from "./PillPopover";
import { useToast } from "./ToastProvider";
import { usePanelNav } from "./usePanel";
import { useRateQuote, type RateQuote } from "./useRateQuote";
import { useGlowData, useViewer } from "./ViewerProvider";

/** The rest are behind "Another currency". */
const MAX_SUGGESTED = 6;

export function HomeCurrencyPanel() {
  const { ledgerId, groupCurrency: group, stored } = useGlowData();
  const refresh = useGroupRefresh();
  const nav = usePanelNav();
  const toast = useToast();
  const offline = useOffline();
  const [picked, setPicked] = useState<string | null>(null);
  const [useToday, setUseToday] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  // Something else may be open in the panel by the time a change has finished.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // What it is now, what it has been, then what people have paid in.
  const suggested = [
    ...new Set([
      group.home,
      group.first,
      ...Object.keys(group.rates),
      ...stored.expenses.map((e) => e.original_currency)
    ])
  ].slice(0, MAX_SUGGESTED);
  const options = picked && !suggested.includes(picked) ? [...suggested, picked] : suggested;
  const target = picked && picked !== group.home ? picked : null;

  // At most two rates are ever missing. The server looks them up again on saving.
  const today = new Date().toISOString().slice(0, 10);
  const missing = target ? ratesToLookUp(group, target, useToday) : [];
  const [codeA = "", codeB = ""] = missing;
  const a = useRateQuote({ from: group.first, to: codeA, day: today, wanted: codeA !== "" });
  const b = useRateQuote({ from: group.first, to: codeB, day: today, wanted: codeB !== "" });
  const quotes = [a, b].slice(0, missing.length);
  const failed = quotes.some((q) => q.quote.status === "failed");
  const ready = quotes.every((q) => q.quote.status === "ready");
  const next = target && ready ? withHome(group, target, foundRates(missing, quotes.map((q) => q.quote))) : null;

  function pick(code: string) {
    setPicked(code);
    setUseToday(false);
    setError(null);
  }

  async function change() {
    if (!target || !next || saving || offline) return;
    setSaving(true);
    setError(null);
    try {
      const result = await setHomeCurrency(ledgerId, group.home, target, useToday);
      await refresh(); // also after a refusal, which means that it has changed
      if (result.ok) {
        toast.show(`Amounts are now in ${target}`);
        if (open.current) nav.close();
        return;
      }
      setError(result.error);
    } catch {
      setError("Couldn't change the currency. Check your connection and try again.");
    }
    setSaving(false);
  }

  return (
    <>
      <p className="m-0 text-text-secondary">
        Balances and totals are shown in this currency, for everyone in the group.
      </p>

      <div role="group" aria-label="Group currency" className="flex flex-col gap-0.5">
        {options.map((code) => {
          const selected = code === (target ?? group.home);
          return (
            <button
              key={code}
              type="button"
              aria-pressed={selected}
              data-autofocus={code === group.home || undefined}
              disabled={saving}
              onClick={() => pick(code)}
              className={`${PILL_OPTION_CLASS} ${selected ? "bg-surface-muted" : ""}`}
            >
              <span className="w-10 shrink-0 font-bold">{code}</span>
              <span className="min-w-0 grow truncate font-normal text-text-muted">
                {currencyName(code)}
                {code === group.home ? " · now" : ""}
              </span>
              {selected ? <CheckIcon size={18} className="shrink-0 text-positive" /> : null}
            </button>
          );
        })}
        <CurrencyPicker
          value={target ?? group.home}
          onChange={pick}
          first={suggested}
          label="Another currency"
          text="Another currency"
          triggerClassName="h-11 gap-1.5 rounded-pill bg-transparent px-2.5 text-text"
        />
      </div>

      {target ? (
        <div
          ref={previewRef}
          tabIndex={-1}
          className="flex flex-col gap-2.5 rounded-chip outline-none bg-surface-sunken p-4 text-[length:var(--text-meta)]"
        >
          {next ? (
            <Preview
              before={group}
              after={next}
              today={today}
              onUseToday={
                useToday
                  ? null
                  : () => {
                      previewRef.current?.focus(); // the button that has it is about to go
                      setUseToday(true);
                    }
              }
            />
          ) : failed ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2">
              <span>Couldn&apos;t get today&apos;s rate.</span>
              <button type="button" onClick={() => quotes.forEach((q) => q.retry())} className={LINK}>
                Try again
              </button>
            </div>
          ) : (
            <span role="status">Getting the rate…</span>
          )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="m-0 text-[length:var(--text-meta)] font-semibold text-negative">
          {error}
        </p>
      ) : null}

      {target ? (
        <>
          <Button size={48} disabled={!next || saving || offline} onClick={() => void change()}>
            {saving ? "Changing…" : offline ? "Needs a connection" : `Change to ${target}`}
          </Button>
          <p className="m-0 text-[length:var(--text-meta)] text-text-muted">
            Expenses and payments stay as they were entered, so you can change back at any time.
          </p>
        </>
      ) : null}
    </>
  );
}

const LINK =
  "-my-2 min-h-11 cursor-pointer border-0 bg-transparent px-0 text-left font-bold text-text underline underline-offset-2 focus-visible:rounded-input focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function foundRates(codes: string[], quotes: RateQuote[]): Record<string, HomeRate> {
  return Object.fromEntries(
    quotes.flatMap((q, i) => (q.status === "ready" ? [[codes[i], { rate: q.rate, date: q.date }]] : []))
  );
}

/** The rate, and what it does to the two numbers people look at first. */
function Preview({
  before,
  after,
  today,
  onUseToday
}: {
  before: GroupCurrency;
  after: GroupCurrency;
  today: string;
  /** Null when today's rate is what is shown. */
  onUseToday: (() => void) | null;
}) {
  const { data, stored, totals, groupSpentCents } = useGlowData();
  const { viewerId } = useViewer();
  const { memberOrder } = data;
  const then = useMemo(() => {
    const converted = homeGroupData({ currency: after, memberOrder, ...stored });
    return {
      totals: memberTotals(converted),
      spent: converted.expenses.reduce((sum, e) => sum + e.amount_cents, 0)
    };
  }, [after, memberOrder, stored]);

  // Each expense keeps the rate it was saved at, so what cancelled out may not now.
  const unsettles = memberOrder.some((id) => totals[id]?.net === 0 && (then.totals[id]?.net ?? 0) !== 0);
  const date = groupRateDate(after, before.home, after.home);
  const row = (label: string, from: number, to: number, signed: boolean) => (
    <div className="flex flex-wrap justify-between gap-x-3">
      <span className="text-text-muted">{label}</span>
      <span className="font-semibold tabular-nums">
        <Money cents={from} currency={before.home} signed={signed} />
        <span aria-hidden="true"> → </span>
        <span className="sr-only"> becomes </span>
        <Money cents={to} currency={after.home} signed={signed} className="font-extrabold" />
      </span>
    </div>
  );
  return (
    <>
      {viewerId ? row("Your balance", totals[viewerId]?.net ?? 0, then.totals[viewerId]?.net ?? 0, true) : null}
      {row("Group spent", groupSpentCents, then.spent, false)}
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-line pt-2.5">
        <span role="status">
          {rateText(groupRate(after, after.home, before.home), after.home, before.home)}
          {date ? ` · ${rateDayText(date, today)}` : ""}
        </span>
        {onUseToday && date !== today && (date === null || date < today) ? (
          <button type="button" onClick={onUseToday} className={LINK}>
            Use today&apos;s rate
          </button>
        ) : null}
      </div>
      {unsettles ? (
        <p className="m-0 text-text-muted">
          Someone who is settled up in {before.home} will be slightly off in {after.home}, because expenses keep the
          rates they were added at.
        </p>
      ) : null}
    </>
  );
}
