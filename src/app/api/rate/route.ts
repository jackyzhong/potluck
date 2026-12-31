// GET /api/rate?from=JPY&to=CAD&day=2026-09-18
//
// The composer's preview of what a foreign expense will count as. A route
// handler rather than a server action because actions run one at a time per
// browser, so a slow lookup would hold up the save behind it. Saving looks the
// rate up again on the server and never trusts the one shown here.

import { CURRENCIES } from "@/src/lib/currencies";
import { slowDownMessage } from "@/src/lib/rateLimit";
import { secondsToWait } from "@/src/lib/server/rate-limit";
import { lookUpRate } from "@/src/lib/server/rates";
import { isCalendarDay } from "@/src/lib/validation";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const day = params.get("day");
  if (!Object.hasOwn(CURRENCIES, from) || !Object.hasOwn(CURRENCIES, to) || from === to || !isCalendarDay(day)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const wait = await secondsToWait("rate");
  if (wait > 0) {
    return Response.json({ error: slowDownMessage(wait) }, { status: 429, headers: { "retry-after": String(wait) } });
  }

  const rate = await lookUpRate(from, to, day);
  if (typeof rate === "string") return Response.json({ error: "No rate available." }, { status: 502 });
  return Response.json(rate, { headers: { "cache-control": "public, max-age=600, s-maxage=3600" } });
}
