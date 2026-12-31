// src/app/g/[slug]/GroupFrame.tsx
"use client";

// The Glow page frame: header, tabs, the slots below, the phone tab bar and
// the shortcut footer. It owns the open/closed state of the three old modals
// (Add expense, Add payment, Manage members) until T13 and T15 replace the first
// two.
//
// SLOTS. The server page fills these props; each later task fills one and
// touches nothing else here.
//
//   summary   T08  hero + share-of-spend card. Wrapped in a flex-wrap row with a
//                  16px gap, so give the hero `flex: 3 1 560px` and the share
//                  card `flex: 1 1 280px` (board 03). A phone shows only the hero.
//   toolbar   T10  search + filter chips.
//   ledger    T09  the ledger table / list. Wrapper is `flex: 999 1 560px`.
//   panel     T11  the right panel. Wrapper is `flex: 1 1 300px`; T11 decides what
//                  shows at each width (inline, drawer, sheet). Leave it out and the
//                  ledger takes the full width.
//   balances  T16  the whole Balances tab.
//
// `summary`, `toolbar`, `ledger` and `panel` show on the Activity tab,
// `balances` on the Balances tab. The page passes both tabs; the frame mounts
// only the one ?tab= names, read on the client so switching needs no server trip.

import { useState, type ReactNode } from "react";
import { GroupHeader } from "@/src/components/glow/GroupHeader";
import { useGroupTab } from "@/src/components/glow/GroupTabs";
import { useFilters } from "@/src/components/glow/FilterProvider";
import { PhoneTabBar } from "@/src/components/glow/PhoneTabBar";
import { ShortcutFooter } from "@/src/components/glow/ShortcutFooter";
import { usePanelNav } from "@/src/components/glow/usePanel";
import { useOpenPayment } from "@/src/components/glow/paymentPrefill";
import { useShortcuts } from "@/src/components/glow/useShortcuts";
import { useViewer } from "@/src/components/glow/ViewerProvider";

type User = {
  id: string;
  name: string;
  is_placeholder: boolean;
  archived_at?: string | null;
};

export type GroupFrameProps = {
  /** The words in the group's link. */
  slug: string;
  title: string;
  emoji: string;
  baseCurrency: string;
  users: User[];
  /** A line under the header, on both tabs. */
  notice?: ReactNode;
  summary?: ReactNode;
  toolbar?: ReactNode;
  ledger?: ReactNode;
  panel?: ReactNode;
  balances?: ReactNode;
};

/** Room for the phone tab bar, under the last thing on the page. */
const TAB_BAR_ROOM = "max-sm:pb-[calc(80px+env(safe-area-inset-bottom))]";

export default function GroupFrame({
  slug,
  title,
  emoji,
  notice,
  summary,
  toolbar,
  ledger,
  panel,
  balances
}: GroupFrameProps) {
  const { tab } = useGroupTab();
  const [viewerOpen, setViewerOpen] = useState(false);
  const { promptOpen, dismissPrompt } = useViewer();
  const effectiveViewerOpen = viewerOpen || promptOpen;
  const handleViewerOpenChange = (next: boolean) => {
    if (!next && promptOpen) dismissPrompt();
    setViewerOpen(next);
  };
  // Add expense and Manage members open the right panel, not old modals.
  const { openAdd, openMembers, openCurrency } = usePanelNav();
  const openPayment = useOpenPayment(); // Add payment and P open the right panel (T15)
  const { filter } = useFilters();
  // While searching, the keyboard has half the screen, so only results show.
  const searching = filter.query.trim() !== "";
  useShortcuts({ tab, viewerMenuOpen: effectiveViewerOpen, setViewerMenuOpen: handleViewerOpenChange }); // T17

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text">
      <GroupHeader
        slug={slug}
        title={title}
        emoji={emoji}
        onAddPayment={() => openPayment()}
        onAddExpense={openAdd}
        viewerMenu={{
          open: effectiveViewerOpen,
          onOpenChange: handleViewerOpenChange,
          promptMode: promptOpen && !viewerOpen,
          onManageMembers: openMembers,
          onChangeCurrency: openCurrency
        }}
      />
      {notice}

      {tab === "balances" ? (
        <main className={`px-4 pb-4 pt-1 sm:px-6 ${TAB_BAR_ROOM}`}>
          <div role="tabpanel" aria-label="Balances">
            {balances}
          </div>
        </main>
      ) : (
        <main className="max-sm:flex max-sm:grow max-sm:flex-col">
          <div role="tabpanel" aria-label="Activity" className="flex grow flex-col">
          {summary ? (
            <div
              data-slot="summary"
              className={`flex flex-wrap gap-4 px-4 pt-1 sm:px-6 ${searching ? "max-sm:hidden" : ""}`}
            >
              {summary}
            </div>
          ) : null}
          {toolbar ? (
            <div
              data-slot="toolbar"
              // On a phone the toolbar and the list are one white sheet, edge to edge.
              className="flex flex-col gap-2 max-sm:mt-4 max-sm:rounded-t-hero max-sm:bg-surface max-sm:pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3 sm:px-6 sm:pb-3 sm:pt-4"
            >
              {toolbar}
            </div>
          ) : null}
          <div
            data-slot="content"
            className={`flex flex-wrap items-start gap-4 pb-4 max-sm:grow max-sm:bg-surface max-sm:pt-2 sm:px-6 ${TAB_BAR_ROOM} ${
              summary || toolbar ? "sm:pt-4" : "sm:pt-1"
            }`}
          >
            <div data-slot="ledger" className="min-w-0 flex-[999_1_560px]">
              {ledger}
            </div>
            {panel ? (
              <div data-slot="panel" className="min-w-0 flex-[1_1_300px]">
                {panel}
              </div>
            ) : null}
          </div>
          </div>
        </main>
      )}

      <div className="mt-auto">
        <ShortcutFooter tab={tab} />
      </div>

      <PhoneTabBar hidden={effectiveViewerOpen} onAdd={openAdd} />
    </div>
  );
}
