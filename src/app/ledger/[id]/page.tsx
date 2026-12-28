// Links from before groups had word links. They keep working by forwarding to
// the new address, with whatever the old one had open.

import { notFound, redirect } from "next/navigation";
import { carryQuery, groupPath } from "@/src/lib/groupLink";
import { db } from "@/src/lib/server/supabase";
import { isUuid } from "@/src/lib/validation";

export default async function OldLedgerLink({ params, searchParams }: PageProps<"/ledger/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const { data, error } = await db.from("ledgers").select("slug").eq("id", id).maybeSingle();
  if (error) throw new Error(`looking up an old link failed: ${error.message}`, { cause: error });
  if (!data) notFound();

  // Temporary, so browsers ask again: a group's words could change one day.
  redirect(`${groupPath(data.slug)}${carryQuery(await searchParams)}`);
}
