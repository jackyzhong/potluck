import "server-only";

import type { ActionResult } from "@/src/lib/validation";

/** The JSON a request carries, or null when it isn't an object. */
export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * How the API answers a write. 422: refused, and sending it again won't help.
 * 429 and 503 come with Retry-After. 429: too many at once, so hold everything.
 * 503: something broke for this one, and others may still get through.
 */
export function apiResult<T>(result: ActionResult<T>): Response {
  if (result.ok) return Response.json(result.data);
  const { error, retryAfter, tooMany } = result;
  return retryAfter === undefined
    ? Response.json({ error }, { status: 422 })
    : Response.json({ error }, { status: tooMany ? 429 : 503, headers: { "retry-after": String(retryAfter) } });
}
