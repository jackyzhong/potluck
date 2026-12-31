"use client";

// What is only on this device: how much is waiting to send, and anything the
// server refused, which needs a person to decide.

import { useState } from "react";
import { Button } from "@/src/components/glow/Button";
import { formatMoney } from "@/src/lib/glow/money";
import { useOffline } from "@/src/lib/offline/connection";
import { discardWaiting, retryWaiting, useDelayed, useWaiting } from "@/src/lib/offline/outbox";
import type { WaitingEntry } from "@/src/lib/offline/waiting";

function describe(entry: WaitingEntry): string {
  const amount = formatMoney(entry.input.amountCents, { currency: entry.input.currency });
  const name = entry.kind === "expense" ? entry.input.description?.trim() || "Untitled expense" : "Payment";
  return `${name}, ${amount}`;
}

function Refused({ entry }: { entry: WaitingEntry }) {
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    void work()
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  return (
    <div role="alert" className="flex flex-col gap-1 rounded-tile bg-negative-soft px-3.5 pb-1 pt-2.5 text-[length:var(--text-meta)] text-text">
      <span>
        <strong className="text-negative">Not saved for the group:</strong> {describe(entry)}
      </span>
      <span>{entry.problem} It isn&apos;t counted in any balance.</span>
      <span className="-ml-2 flex">
        <Button variant="text" className="px-2" disabled={busy} onClick={() => run(() => retryWaiting(entry.id))}>
          Try again
        </Button>
        <Button
          variant="text"
          tone="negative"
          className="px-2"
          disabled={busy}
          onClick={() => run(() => discardWaiting(entry.id))}
        >
          Delete
        </Button>
      </span>
    </div>
  );
}

/** `ledgerId` left out: everything waiting, for every group. */
export function WaitingNotice({ ledgerId, className = "" }: { ledgerId?: string; className?: string }) {
  const offline = useOffline();
  const entries = useWaiting().filter((e) => ledgerId === undefined || e.ledgerId === ledgerId);
  const delayed = useDelayed();
  const refused = entries.filter((e) => e.problem !== null);
  const count = entries.length - refused.length;
  return (
    <div className={className}>
      {count > 0 ? (
        <p role="status" className="m-0 rounded-tile bg-surface-muted-2 px-3.5 py-2.5 text-[length:var(--text-meta)] text-text">
          <strong>{count} waiting to send.</strong>{" "}
          {offline
            ? `Only this device has ${count === 1 ? "it" : "them"}. Open Potluck when you're back online.`
            : entries.some((e) => delayed.has(e.id))
              ? "Potluck couldn't take " + (count === 1 ? "it" : "all of them") + " yet, and will keep trying."
              : "Sending…"}
        </p>
      ) : null}
      {refused.map((entry) => (
        <Refused key={entry.id} entry={entry} />
      ))}
    </div>
  );
}
