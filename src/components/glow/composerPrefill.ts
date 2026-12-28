"use client";

// A one-shot hand-off from "Duplicate" (T12) or an AI receipt link to the add
// composer (T13).
//
//   setComposerPrefill({ description, amountCents, currency, payerId, participantIds });
//   nav.openAdd();
//
// The composer reads it when it mounts in add mode and clears it once it has,
// so it applies to that one opening only. Duplicate leaves `date` unset so a
// duplicate is dated today (docs/03 "Duplicate"); an AI link can supply one.
// It is a module variable, not React state, because the caller that sets it
// and the composer that reads it live in different parts of the page.
//
// T14: a duplicate keeps the split. `splitMode` and `splits` are the stored mode
// and rows of the expense being copied; the composer reopens them the same way
// Edit does (a row with no stored mode opens in Exact, D13). Without `splits`
// (the T13 shape) it is an equal split between `participantIds`.

import { useSyncExternalStore } from "react";
import type { StoredRow } from "@/src/lib/glow/composerSplit";

export type ComposerPrefill = {
  description: string | null;
  /** In minor units of `currency`, or null to leave the amount blank. */
  amountCents: number | null;
  /**
   * The currency the expense is entered in. For a duplicate, its rate isn't
   * copied: a duplicate is dated today, so it gets today's.
   */
  currency: string;
  /** Null leaves the payer as the current viewer. */
  payerId: string | null;
  /** Members to include in the equal split. Ids that aren't current members are ignored. */
  participantIds: string[];
  /** Optional "YYYY-MM-DD" date (set by AI links; omitted by Duplicate so it stays today). */
  date?: string | null;
  /** The stored or parsed `split_mode`; null for rows saved before modes existed. */
  splitMode?: string | null;
  /** The split rows, with `weight` for percent and shares. */
  splits?: StoredRow[];
  /** Plain-English notes about fields dropped while reading an AI link. */
  problems?: string[];
};

let pending: ComposerPrefill | null = null;
let version = 0;
const listeners = new Set<() => void>();

export function setComposerPrefill(prefill: ComposerPrefill): void {
  pending = prefill;
  version += 1;
  listeners.forEach((l) => l());
}

/** The prefill waiting for the composer, without using it up. */
export function peekComposerPrefill(): ComposerPrefill | null {
  return pending;
}

/**
 * Use it up. The composer calls this from an effect, after it has read the
 * value. Passing the prefill that was read keeps an unmounting composer from
 * clearing a newer prefill that just arrived.
 */
export function clearComposerPrefill(expected?: ComposerPrefill | null): void {
  if (expected === undefined || pending === expected) pending = null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Bumps on every `setComposerPrefill` so an already-open Add composer can remount cleanly. */
export function useComposerPrefillVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => 0);
}
