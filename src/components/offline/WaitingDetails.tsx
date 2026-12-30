"use client";

// The bottom of the details panel for an entry that is only on this device. It
// can't be edited until it is sent, but it can be taken back.

import { useState } from "react";
import { Button } from "@/src/components/glow/Button";
import { useToast } from "@/src/components/glow/ToastProvider";
import { usePanelNav } from "@/src/components/glow/usePanel";
import { discardWaiting } from "@/src/lib/offline/outbox";

export function WaitingDetails({ id, estimated }: { id: string; estimated: boolean }) {
  const { close } = usePanelNav();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function discard() {
    setBusy(true);
    setError(null);
    try {
      if (await discardWaiting(id)) return close();
      // By now the panel shows it as any other entry, so say it where that can be seen.
      toast.show("That was just sent. Delete it again to remove it for everyone.");
    } catch {
      setError("Couldn't delete that. Please try again.");
    }
    setBusy(false);
  }

  return (
    <>
      <div className="rounded-tile bg-surface-sunken px-3.5 py-3 text-[length:var(--text-meta)]">
        <strong>Waiting to send.</strong>{" "}
        Only this device has it so far. You can edit it once it&apos;s sent.
        {estimated ? " Its exchange rate is an estimate, and the real one is looked up when it sends." : null}
      </div>
      {error ? (
        <p role="alert" className="m-0 text-[length:var(--text-meta)] font-semibold text-negative">
          {error}
        </p>
      ) : null}
      <Button variant="text" tone="negative" size={48} disabled={busy} onClick={() => void discard()} className="self-start">
        {busy ? "Deleting…" : "Delete"}
      </Button>
    </>
  );
}
