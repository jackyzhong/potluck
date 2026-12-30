// src/app/g/[slug]/page.tsx
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { carryQuery, groupPath, linkLetters } from "@/src/lib/groupLink";
import { slowDownMessage } from "@/src/lib/rateLimit";
import { liveChannel } from "@/src/lib/server/live";
import { openLedger } from "@/src/lib/server/ledgers";
import { StatusCardPage } from "@/src/components/glow/StatusCardPage";
import { GroupView } from "@/src/components/offline/GroupView";

export async function generateMetadata({ params }: PageProps<"/g/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  return {
    // The link is the group's only password, so keep it out of search engines.
    robots: { index: false, follow: false },
    manifest: linkLetters(slug) ? `/g/${encodeURIComponent(slug)}/app.webmanifest` : undefined
  };
}

export default async function LedgerPage({ params, searchParams }: PageProps<"/g/[slug]">) {
  const { slug: typed } = await params;

  // Anything that can't be a link is not sent to the database.
  const letters = linkLetters(typed);
  if (!letters) notFound();

  // Throws when the database can't be read, which shows error.tsx. A link that
  // matches no group is the only thing that means "not found".
  const { wait, group } = await openLedger(letters);
  if (wait > 0) {
    return (
      <StatusCardPage title="Too many wrong links" body={slowDownMessage(wait)} actions={null} />
    );
  }
  if (!group) notFound();
  if (typed !== group.ledger.slug) redirect(`${groupPath(group.ledger.slug)}${carryQuery(await searchParams)}`);

  return <GroupView group={group} channel={liveChannel(group.ledger.id)} />;
}
