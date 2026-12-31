// POST /api/v1/groups/<ledger id>/payments
//
// Adds a payment. The body is a PaymentInput (src/lib/validation.ts) plus an
// `id` the caller makes up, as for expenses.

import { apiResult, jsonBody } from "@/src/lib/server/api";
import { createPayment } from "@/src/lib/server/writes";

export async function POST(request: Request, { params }: RouteContext<"/api/v1/groups/[id]/payments">) {
  const [{ id }, body] = await Promise.all([params, jsonBody(request)]);
  return apiResult(await createPayment(id, body?.id, body));
}
