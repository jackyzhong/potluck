import "server-only";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { bucketsFor, visitorAddress, type RateLimitKind } from "@/src/lib/rateLimit";
import { db } from "./supabase";

/** Who is asking, as a keyed hash, so nothing we store holds an IP address. */
export async function visitorId(): Promise<string> {
  // Vercel sets this header itself, so a visitor can't choose their address.
  const address = visitorAddress((await headers()).get("x-forwarded-for")) ?? "unknown";
  return createHmac("sha256", process.env.SUPABASE_SECRET_KEY ?? "")
    .update(`rate-limit:${address}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Count this request. Returns 0 when it may go ahead, or how many seconds the
 * visitor should wait. Call it after checking the input and before any work.
 *
 * If the counting itself fails the request is allowed: losing the limiter
 * shouldn't stop people from using their group. Anything that costs money per
 * call must not rely on that.
 */
export async function secondsToWait(kind: RateLimitKind, ledgerId: string | null = null): Promise<number> {
  const { data, error } = await db.rpc("take_tokens", { p_buckets: bucketsFor(kind, await visitorId(), ledgerId) });
  if (error || typeof data !== "number") {
    console.error("rate limit check failed, allowing the request:", error);
    return 0;
  }
  return data;
}
