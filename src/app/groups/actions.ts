"use server";

import { groupSummary, type GroupSummary } from "@/src/lib/glow/groupSummary";
import { linkLetters } from "@/src/lib/groupLink";
import { loadLedgers, openLedger } from "@/src/lib/server/ledgers";
import { isUuid } from "@/src/lib/validation";

export type VisitedGroupInput = {
  ledgerId: string;
  viewerId: string | null;
};

const MAX_GROUPS = 50;

/**
 * Load lightweight summaries for ledgers opened on the caller's device.
 * Only validates UUIDs from the localStorage index — missing or deleted
 * ledgers are omitted so the client can prune them. Throws when the read
 * fails, because an empty answer would make the client forget every group.
 */
export async function getVisitedGroups(entries: unknown): Promise<GroupSummary[]> {
  if (!Array.isArray(entries)) return [];

  const clean: VisitedGroupInput[] = [];
  const seen = new Set<string>();
  for (const raw of entries) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as { ledgerId?: unknown; viewerId?: unknown };
    if (typeof item.ledgerId !== "string" || !isUuid(item.ledgerId)) continue;
    const ledgerId = item.ledgerId.toLowerCase();
    if (seen.has(ledgerId)) continue;
    seen.add(ledgerId);
    const viewerId =
      typeof item.viewerId === "string" && isUuid(item.viewerId) ? item.viewerId.toLowerCase() : null;
    clean.push({ ledgerId, viewerId });
    if (clean.length >= MAX_GROUPS) break;
  }

  const bundles = await loadLedgers(clean.map((c) => c.ledgerId));
  const byId = new Map(bundles.map((b) => [b.ledger.id, b]));

  return clean.flatMap(({ ledgerId, viewerId }) => {
    const bundle = byId.get(ledgerId);
    return bundle ? [groupSummary(bundle, viewerId)] : [];
  });
}

/**
 * The id of the group with these words, or null when there isn't one (or this
 * visitor has tried too many wrong ones). Throws when the read fails.
 */
export async function groupIdForWords(words: unknown): Promise<string | null> {
  const letters = typeof words === "string" ? linkLetters(words) : null;
  return letters ? ((await openLedger(letters)).group?.ledger.id ?? null) : null;
}
