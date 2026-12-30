// src/app/g/[slug]/page.tsx
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { carryQuery, groupPath, linkLetters } from "@/src/lib/groupLink";
import { slowDownMessage } from "@/src/lib/rateLimit";
import { liveChannel } from "@/src/lib/server/live";
import { openLedger } from "@/src/lib/server/ledgers";
import { StatusCardPage } from "@/src/components/glow/StatusCardPage";
import GroupFrame from "./GroupFrame";
import { ViewerProvider } from "@/src/components/glow/ViewerProvider";
import { LedgerList } from "@/src/components/glow/LedgerList";
import { LedgerTable } from "@/src/components/glow/LedgerTable";
import { FilteredHero } from "@/src/components/glow/FilteredHero";
import { FilterProvider } from "@/src/components/glow/FilterProvider";
import { ActivityToolbar } from "@/src/components/glow/ActivityToolbar";
import { ShareOfSpendCard } from "@/src/components/glow/ShareOfSpendCard";
import { RightPanel } from "@/src/components/glow/RightPanel";
import { BalancesTab } from "@/src/components/glow/BalancesTab";
import { LiveUpdates } from "@/src/components/glow/LiveUpdates";
import { ToastProvider } from "@/src/components/glow/ToastProvider";

export async function generateMetadata({ params }: PageProps<"/g/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  return {
    // The link is the group's only password, so keep it out of search engines.
    robots: { index: false, follow: false },
    manifest: linkLetters(slug) ? `/g/${encodeURIComponent(slug)}/app.webmanifest` : undefined
  };
}

export default async function LedgerPage({ params, searchParams }: PageProps<"/g/[slug]">) {
  const { slug: typed } = await params;

  // Anything that can't be a link is not sent to the database.
  const letters = linkLetters(typed);
  if (!letters) notFound();

  // Throws when the database can't be read, which shows error.tsx. A link that
  // matches no group is the only thing that means "not found".
  const { wait, group } = await openLedger(letters);
  if (wait > 0) {
    return (
      <StatusCardPage title="Too many wrong links" body={slowDownMessage(wait)} actions={null} />
    );
  }
  if (!group) notFound();
  if (typed !== group.ledger.slug) redirect(`${groupPath(group.ledger.slug)}${carryQuery(await searchParams)}`);
  const { ledger, users, expenses, splits, payments } = group;

  const baseCurrency = ledger.base_currency || "CAD";

  return (
    <ViewerProvider
      ledgerId={ledger.id}
      currency={baseCurrency}
      users={users}
      expenses={expenses}
      splits={splits}
      payments={payments}
    >
      {/* T07 built the frame. Each slot below is filled by a later task; until
          then it holds today's content, narrowed so it stays readable. */}
      <LiveUpdates ledgerId={ledger.id} revision={ledger.revision} channel={liveChannel(ledger.id)} />
      <ToastProvider>
      <FilterProvider>
      <GroupFrame
        slug={ledger.slug}
        title={ledger.title}
        emoji={ledger.emoji || "🍲"}
        baseCurrency={baseCurrency}
        users={users}
        // toolbar: T10 · panel: T11 · summary: T08 · ledger: T09
        summary={
          <>
            <FilteredHero />
            <ShareOfSpendCard />
          </>
        }
        panel={<RightPanel />}
        // ledger: T09. Both layouts are in the DOM; CSS shows one (phone below 640px).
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
        // toolbar: T10. Hidden below 640px by the frame (D20).
        toolbar={<ActivityToolbar />}
        // balances: T16. The tab mounts its own right panel (Mark paid, expense details).
        balances={<BalancesTab ledgerId={ledger.id} simplified={ledger.simplify_debts ?? true} />}
      />
      </FilterProvider>
      </ToastProvider>
    </ViewerProvider>
  );
}
