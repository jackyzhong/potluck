"use client";

// The whole group page, drawn from one group's rows. Two pages use it:
//
//   /g/[slug]   rows just read by the server
//   /offline    rows saved in the browser (SavedGroupPage)

import { useEffect, useMemo } from "react";
import GroupFrame from "@/src/app/g/[slug]/GroupFrame";
import { ActivityToolbar } from "@/src/components/glow/ActivityToolbar";
import { BalancesTab } from "@/src/components/glow/BalancesTab";
import { FilteredHero } from "@/src/components/glow/FilteredHero";
import { FilterProvider } from "@/src/components/glow/FilterProvider";
import { LedgerList } from "@/src/components/glow/LedgerList";
import { LedgerTable } from "@/src/components/glow/LedgerTable";
import { LiveUpdates } from "@/src/components/glow/LiveUpdates";
import { RightPanel } from "@/src/components/glow/RightPanel";
import { ShareOfSpendCard } from "@/src/components/glow/ShareOfSpendCard";
import { ToastProvider } from "@/src/components/glow/ToastProvider";
import { ViewerProvider } from "@/src/components/glow/ViewerProvider";
import { groupCurrency } from "@/src/lib/glow/groupCurrency";
import { useOffline } from "@/src/lib/offline/connection";
import { confirmSent, useSent, useWaiting } from "@/src/lib/offline/outbox";
import { withWaiting } from "@/src/lib/offline/waiting";
import type { LedgerBundle } from "@/src/lib/server/ledgers";
import type { LiveChannel } from "@/src/lib/server/live";
import { GroupRefreshProvider, useGroupRows } from "./GroupRefresh";
import { OfflineBar } from "./OfflineBar";
import { WaitingNotice } from "./WaitingNotice";

/** Several entries often send one after another; load the group once for all of them. */
const SETTLE_MS = 400;

export type GroupViewProps = {
  group: LedgerBundle;
  channel: LiveChannel | null;
  /** When these rows were last known to be right. Null: the server has only just sent them. */
  savedAt?: number | null;
};

export function GroupView({ group: given, channel, savedAt = null }: GroupViewProps) {
  const { group, askedAt, asOf, refresh, stillRight } = useGroupRows(given, savedAt);
  const { ledger } = group;
  const waiting = useWaiting();
  const sent = useSent();
  // What's drawn: the server's rows and the ones added here since.
  const { users, expenses, splits, payments } = useMemo(
    () => withWaiting(group, [...waiting, ...sent]).group,
    [group, waiting, sent]
  );
  const waitingIds = useMemo(() => withWaiting(group, waiting).waitingIds, [group, waiting]);
  const currency = useMemo(() => groupCurrency(ledger), [ledger]);

  // Load the rows that have what was just sent. If that fails, `offline` turns
  // true, and this tries again once it is false.
  const offline = useOffline();
  const sentIds = sent.filter((e) => e.ledgerId === ledger.id).map((e) => e.id).join();
  useEffect(() => {
    if (!sentIds || offline) return;
    const timer = window.setTimeout(refresh, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [sentIds, offline, refresh]);
  useEffect(() => {
    if (sentIds) confirmSent(group, askedAt);
  }, [sentIds, group, askedAt]);

  return (
    <GroupRefreshProvider value={refresh}>
      <ViewerProvider
        ledgerId={ledger.id}
        currency={currency}
        users={users}
        expenses={expenses}
        splits={splits}
        payments={payments}
        waitingIds={waitingIds}
      >
        <LiveUpdates
          ledgerId={ledger.id}
          revision={ledger.revision}
          channel={channel}
          lookNow={savedAt !== null}
          onUnchanged={stillRight}
        />
        <ToastProvider>
          <FilterProvider>
            <GroupFrame
              slug={ledger.slug}
              title={ledger.title}
              emoji={ledger.emoji || "🍲"}
              baseCurrency={currency.home}
              users={users}
              notice={
                <>
                  <OfflineBar asOf={asOf} className="px-4 pb-3 empty:hidden sm:px-6" />
                  <WaitingNotice ledgerId={ledger.id} className="flex flex-col gap-2 px-4 pb-3 empty:hidden sm:px-6" />
                </>
              }
              summary={
                <>
                  <FilteredHero />
                  {/* A phone has it on Balances, so the list starts higher. */}
                  <div className="flex flex-[1_1_280px] max-sm:hidden">
                    <ShareOfSpendCard />
                  </div>
                </>
              }
              panel={<RightPanel />}
              // Both layouts are in the DOM; CSS shows one (phone below 640px).
              ledger={
                <>
                  <div className="max-sm:hidden">
                    <LedgerTable />
                  </div>
                  <div className="sm:hidden">
                    <LedgerList />
                  </div>
                </>
              }
              toolbar={<ActivityToolbar />}
              // The tab mounts its own right panel (Mark paid, expense details).
              balances={<BalancesTab ledgerId={ledger.id} simplified={ledger.simplify_debts ?? true} />}
            />
          </FilterProvider>
        </ToastProvider>
      </ViewerProvider>
    </GroupRefreshProvider>
  );
}
