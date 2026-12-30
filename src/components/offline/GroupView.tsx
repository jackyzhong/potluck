"use client";

// The whole group page, drawn from one group's rows. Two pages use it:
//
//   /g/[slug]   rows just read by the server
//   /offline    rows saved in the browser (SavedGroupPage)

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
import type { LedgerBundle } from "@/src/lib/server/ledgers";
import type { LiveChannel } from "@/src/lib/server/live";
import { GroupRefreshProvider, useGroupRows } from "./GroupRefresh";
import { OfflineBar } from "./OfflineBar";

export type GroupViewProps = {
  group: LedgerBundle;
  channel: LiveChannel | null;
  /** When these rows were last known to be right. Null: the server has only just sent them. */
  savedAt?: number | null;
};

export function GroupView({ group: given, channel, savedAt = null }: GroupViewProps) {
  const { group, asOf, refresh, stillRight } = useGroupRows(given, savedAt);
  const { ledger, users, expenses, splits, payments } = group;
  const currency = ledger.base_currency || "CAD";

  return (
    <GroupRefreshProvider value={refresh}>
      <ViewerProvider
        ledgerId={ledger.id}
        currency={currency}
        users={users}
        expenses={expenses}
        splits={splits}
        payments={payments}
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
              baseCurrency={currency}
              users={users}
              notice={<OfflineBar asOf={asOf} className="px-4 pb-3 empty:hidden sm:px-6" />}
              summary={
                <>
                  <FilteredHero />
                  <ShareOfSpendCard />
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
