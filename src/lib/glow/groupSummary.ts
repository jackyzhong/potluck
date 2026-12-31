// One row of the "Your groups" list, worked out from a group's rows. The server
// does it online, and the browser does it from its saved copies offline.

import type { LedgerBundle } from "@/src/lib/server/ledgers";
import { homeGroupData } from "./conversion.ts";
import { groupCurrency } from "./groupCurrency.ts";
import { memberTotals } from "./ledger.ts";
import { buildMemberOrder } from "./viewer.ts";

export type GroupSummary = {
  id: string;
  slug: string;
  title: string;
  emoji: string;
  baseCurrency: string;
  revision: number;
  memberCount: number;
  viewerName: string | null;
  viewerNetCents: number | null;
};

export function groupSummary(bundle: LedgerBundle, viewerId: string | null): GroupSummary {
  const { ledger, users: members, expenses, splits, payments } = bundle;
  const activeMembers = members.filter((m) => !m.archived_at);
  const viewer = viewerId ? (activeMembers.find((m) => m.id === viewerId) ?? null) : null;
  const currency = groupCurrency(ledger);

  let viewerNetCents: number | null = null;
  if (viewer) {
    const totals = memberTotals(
      homeGroupData({ currency, memberOrder: buildMemberOrder(members), expenses, splits, payments })
    );
    viewerNetCents = totals[viewer.id]?.net ?? 0;
  }

  return {
    id: ledger.id,
    slug: ledger.slug,
    title: ledger.title,
    emoji: ledger.emoji || "🍲",
    baseCurrency: currency.home,
    revision: ledger.revision,
    memberCount: activeMembers.length,
    viewerName: viewer?.name ?? null,
    viewerNetCents
  };
}
