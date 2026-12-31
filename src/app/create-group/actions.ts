"use server";

import { slowDownMessage } from "@/src/lib/rateLimit";
import { secondsToWait } from "@/src/lib/server/rate-limit";
import { db } from "@/src/lib/server/supabase";
import { parseLedgerInput, type ActionResult } from "@/src/lib/validation";

/** Create a group and its initial members atomically; return its id, its link and its creator's id. */
export async function createLedger(input: unknown): Promise<ActionResult<{ id: string; creatorUserId: string; slug: string }>> {
  const parsed = parseLedgerInput(input);
  if (!parsed.ok) return parsed;
  const wait = await secondsToWait("createGroup");
  if (wait > 0) return { ok: false, error: slowDownMessage(wait) };

  const { data, error } = await db.rpc("create_ledger", {
    p_title: parsed.value.title,
    p_emoji: parsed.value.emoji,
    p_base_currency: parsed.value.baseCurrency,
    p_members: parsed.value.members
  });

  const made = data as { ledger_id?: unknown; creator_user_id?: unknown; slug?: unknown } | null;
  if (
    error ||
    typeof made?.ledger_id !== "string" ||
    typeof made.creator_user_id !== "string" ||
    typeof made.slug !== "string"
  ) {
    console.error("createLedger:", error);
    return { ok: false, error: "Failed to create the group. Please try again." };
  }
  return { ok: true, data: { id: made.ledger_id, creatorUserId: made.creator_user_id, slug: made.slug } };
}
