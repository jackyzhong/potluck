// POST /api/v1/groups/<ledger id>/expenses
//
// Adds an expense. The body is an ExpenseInput (src/lib/validation.ts) plus an
// `id` the caller makes up, a UUID. Sending the same id again changes nothing
// and answers the same way, so a request whose answer was lost can be repeated.

import { apiResult, jsonBody } from "@/src/lib/server/api";
import { createExpense } from "@/src/lib/server/writes";

export async function POST(request: Request, { params }: RouteContext<"/api/v1/groups/[id]/expenses">) {
  const [{ id }, body] = await Promise.all([params, jsonBody(request)]);
  return apiResult(await createExpense(id, body?.id, body));
}
