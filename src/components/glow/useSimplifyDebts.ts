"use client";

// The group's Simplify setting, as the Balances tab reads and writes it.
//
// The setting belongs to the ledger (`ledgers.simplify_debts`), not to whoever
// is looking, so a toggle changes the plan for everyone. The page passes the
// saved value down; this hook shows the new value straight away while the write
// is in flight, then refreshes so the server's value takes over. If the write
// fails React puts the saved value back and the error shows inline (D15).

import { useCallback, useOptimistic, useState, useTransition } from "react";
import { useGroupRefresh } from "@/src/components/offline/GroupRefresh";
import { setSimplifyDebts } from "@/src/app/g/[slug]/actions";

export function useSimplifyDebts(ledgerId: string, saved: boolean) {
  const refresh = useGroupRefresh();
  const [saving, startSaving] = useTransition();
  const [simplified, showSimplified] = useOptimistic(saved);
  const [error, setError] = useState<string | null>(null);

  const set = useCallback(
    (next: boolean) => {
      setError(null);
      startSaving(async () => {
        showSimplified(next);
        try {
          const result = await setSimplifyDebts(ledgerId, next);
          if (!result.ok) {
            setError(result.error);
            return;
          }
        } catch {
          setError("Couldn't save that for the group. Check your connection and try again.");
          return;
        }
        await refresh(); // the switch shows what was saved once this ends
      });
    },
    [ledgerId, refresh, showSimplified]
  );

  return { simplified, saving, error, set };
}
