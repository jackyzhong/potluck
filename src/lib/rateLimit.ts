// How often things may be written, and how a visitor is told to slow down.
//
// Each limit is a token bucket: `burst` writes can happen at once, and one more
// is earned every `refillSeconds`. They are meant to be invisible to people. A
// flat "one write every 5 seconds" would block Undo, adding several members, or
// everyone at a table entering their share on the same Wi-Fi.
//
// Kept free of Next.js and Supabase imports so `npm test` can exercise it. The
// counting happens in the database; see the rate_limits migration.

import { isIP } from "node:net";

export type RateLimitKind = "write" | "delete" | "undo" | "createGroup" | "rate" | "wrongLink";

export type Bucket = { key: string; burst: number; refill_seconds: number };

type Limit = { burst: number; refillSeconds: number };

export const RATE_LIMITS = {
  /** One address in one group: adding and editing. */
  write: { burst: 20, refillSeconds: 5 },
  /** Slower, so somebody with the link can't empty a group in seconds. */
  delete: { burst: 10, refillSeconds: 10 },
  undo: { burst: 10, refillSeconds: 5 },
  /** Everyone in one group together. */
  group: { burst: 60, refillSeconds: 2 },
  /** One address across every group. */
  address: { burst: 40, refillSeconds: 5 },
  /** 1,000 a day. Nobody reaches it by hand; it caps what one address can store. */
  addressDay: { burst: 1000, refillSeconds: 86.4 },
  createGroup: { burst: 5, refillSeconds: 600 },
  /** Exchange rate previews in the composer. */
  rate: { burst: 30, refillSeconds: 2 },
  /** Links that match no group. Only wrong ones count; see open_ledger(). */
  wrongLink: { burst: 20, refillSeconds: 10 }
} as const satisfies Record<string, Limit>;

const bucket = (name: keyof typeof RATE_LIMITS, ...ids: string[]): Bucket => ({
  key: [name, ...ids].join(":"),
  burst: RATE_LIMITS[name].burst,
  refill_seconds: RATE_LIMITS[name].refillSeconds
});

/** Every bucket a request takes a token from. `address` identifies the visitor. */
export function bucketsFor(kind: RateLimitKind, address: string, ledgerId: string | null): Bucket[] {
  if (kind === "rate" || kind === "wrongLink") return [bucket(kind, address)];

  const shared = [bucket("address", address), bucket("addressDay", address)];
  if (kind === "createGroup") return [bucket("createGroup", address), ...shared];

  // Ids are matched whatever their case, so they have to be counted that way.
  const group = (ledgerId ?? "").toLowerCase();
  // Undo puts back something that is otherwise lost, so other people's writes
  // must not be able to hold it up.
  if (kind === "undo") return [bucket("undo", address, group), bucket("addressDay", address)];
  return [bucket(kind, address, group), bucket("group", group), ...shared];
}

/**
 * The part of an `x-forwarded-for` header that identifies a visitor, or null.
 * An IPv6 connection gets a whole /64 to pick addresses from, so that is what
 * counts as one visitor.
 */
export function visitorAddress(forwardedFor: string | null): string | null {
  const ip = forwardedFor?.split(",")[0].trim().split("%")[0].toLowerCase() ?? "";
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
  if (mapped && isIP(mapped) === 4) return mapped;
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return null;

  const [head, tail] = ip.split("::");
  const before = head ? head.split(":") : [];
  const after = tail ? tail.split(":") : [];
  const written = before.length + after.length + (ip.includes(".") ? 1 : 0);
  const groups = tail === undefined ? before : [...before, ...Array(8 - written).fill("0"), ...after];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** What to tell someone who has to wait. */
export function slowDownMessage(seconds: number): string {
  if (seconds >= 90) return `That's a lot at once. Try again in ${Math.ceil(seconds / 60)} minutes.`;
  return `That's a lot at once. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}
