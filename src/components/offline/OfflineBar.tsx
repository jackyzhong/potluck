"use client";

import { useOffline } from "@/src/lib/offline/connection";
import { useHydrated } from "@/src/components/glow/useHydrated";

const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** "3:42 PM", or "Dec 28, 3:42 PM" on another day. */
function when(time: number): string {
  const date = new Date(time);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay ? TIME.format(date) : `${DAY.format(date)}, ${TIME.format(date)}`;
}

/** Says that what's on screen may be out of date, and from when it is. */
export function OfflineBar({ asOf, className = "" }: { asOf: number | null; className?: string }) {
  const offline = useOffline();
  const hydrated = useHydrated();
  return (
    <div role="status" className={className}>
      {hydrated && offline ? (
        <p className="m-0 rounded-tile bg-surface-muted-2 px-3.5 py-2.5 text-[length:var(--text-meta)] text-text">
          <strong>No connection.</strong>{" "}
          {asOf === null ? "This may be out of date." : `Showing what was saved at ${when(asOf)}.`}
        </p>
      ) : null}
    </div>
  );
}
