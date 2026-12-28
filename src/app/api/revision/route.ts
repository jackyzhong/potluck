// GET /api/revision?group=<ledger id>
//
// "Has anything changed?", asked by open pages before they reload their data.
// It costs one indexed row, where a reload costs the whole group.

import { db } from "@/src/lib/server/supabase";
import { isUuid } from "@/src/lib/validation";

export async function GET(request: Request) {
  const ledgerId = new URL(request.url).searchParams.get("group");
  if (!isUuid(ledgerId)) return Response.json({ error: "Invalid request." }, { status: 400 });

  const { data, error } = await db.from("ledgers").select("revision").eq("id", ledgerId).maybeSingle();
  if (error) {
    console.error("revision check failed:", error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }
  if (!data) return Response.json({ error: "No such group." }, { status: 404 });
  return Response.json({ revision: data.revision }, { headers: { "cache-control": "no-store" } });
}
