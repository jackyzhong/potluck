import "server-only";

import { createHmac } from "node:crypto";

// Live updates (features.md §8). When a group changes, open pages get an empty
// "something changed" message through Supabase Realtime and then ask us what
// changed. The message carries nothing, so a leaked or faked one is harmless.

export type LiveChannel = { url: string; key: string; topic: string };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY ?? "";
// Safe to show to browsers: this key can't read any table.
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;

/** Named with a keyed hash, because the ledger id itself is what lets someone edit the group. */
function topicFor(ledgerId: string): string {
  const hash = createHmac("sha256", secretKey).update(`live:${ledgerId.toLowerCase()}`).digest("hex");
  return `group:${hash.slice(0, 32)}`;
}

/** What a page needs to listen, or null when live messages aren't set up here. */
export function liveChannel(ledgerId: string): LiveChannel | null {
  return url && publishableKey ? { url, key: publishableKey, topic: topicFor(ledgerId) } : null;
}

/** Tell every open page of this group to look for changes. Never throws: the save already worked. */
export async function announceChange(ledgerId: string): Promise<void> {
  if (!publishableKey) return; // nobody can be listening
  try {
    const response = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: secretKey, "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ topic: topicFor(ledgerId), event: "changed", payload: {} }] }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) console.error("live update not sent:", response.status, await response.text());
  } catch (error) {
    console.error("live update not sent:", error);
  }
}
