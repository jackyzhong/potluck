"use client";

// The exchange rate shown while an expense is being typed. It is a preview: the
// server looks the rate up again when the expense is saved.

import { useCallback, useEffect, useState } from "react";

export type RateQuote =
  | { status: "loading" }
  | { status: "ready"; rate: number; date: string }
  | { status: "failed" };

type Answer = { key: string; quote: RateQuote };

/**
 * The rate from `from` to `to` on `day` ("2026-09-18"). `wanted` false asks for
 * nothing. Changing any of them drops the old answer at once, so a rate is never
 * shown for a currency or a date it isn't for.
 */
export function useRateQuote(input: { from: string; to: string; day: string; wanted: boolean }): {
  quote: RateQuote;
  retry: () => void;
} {
  const { from, to, day, wanted } = input;
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const key = `${from}|${to}|${day}|${attempt}`;

  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const settle = (quote: RateQuote) => {
      if (!controller.signal.aborted) setAnswer({ key, quote });
    };
    fetch(`/api/rate?${new URLSearchParams({ from, to, day })}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return settle({ status: "failed" });
        const { rate, date } = (await response.json()) as { rate: number; date: string };
        settle({ status: "ready", rate, date });
      })
      .catch(() => settle({ status: "failed" }));
    return () => controller.abort();
  }, [wanted, from, to, day, key]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { quote: answer?.key === key ? answer.quote : { status: "loading" }, retry };
}
