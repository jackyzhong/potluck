// GET /api/v1/groups/<ledger id>
//
// A whole group as JSON: the same rows its page is made from. Pages running from
// a saved copy use it to catch up. The id is the key to the group, as it is for
// every write, so there is nothing more to check.

import { loadLedgers } from "@/src/lib/server/ledgers";
import { isUuid } from "@/src/lib/validation";

export async function GET(_request: Request, { params }: RouteContext<"/api/v1/groups/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Invalid request." }, { status: 400 });
  try {
    const [group] = await loadLedgers([id]);
    if (!group) return Response.json({ error: "No such group." }, { status: 404 });
    return Response.json(group, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("loading a group failed:", error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }
}
