"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { InstallHint } from "@/src/components/glow/InstallHint";
import { Money } from "@/src/components/glow/Money";
import { OpenGroupForm } from "@/src/components/glow/OpenGroupForm";
import { OfflineBar } from "@/src/components/offline/OfflineBar";
import { WaitingNotice } from "@/src/components/offline/WaitingNotice";
import {
  browserStorage,
  pruneVisitedGroups,
  readStoredViewer,
  readVisitedGroups,
  recordVisitedGroup
} from "@/src/lib/glow/viewer";
import { groupSummary, type GroupSummary } from "@/src/lib/glow/groupSummary";
import { groupPath } from "@/src/lib/groupLink";
import { confirmSent, hasSent, loadWaiting, onSent } from "@/src/lib/offline/outbox";
import { withWaiting } from "@/src/lib/offline/waiting";
import { reportReached } from "@/src/lib/offline/connection";
import { fetchGroup, keepOnlyGroups, saveGroup, savedGroups } from "@/src/lib/offline/savedGroups";
import { getVisitedGroups, groupIdForWords } from "./actions";

/** How soon to try again when the server couldn't be reached. */
const RETRY_MS = 15_000;

const INSTALLED_FROM_KEY = "potluck:installed-from";

/**
 * The installed app opens this page with the words of the group it was installed
 * from (see the group's app.webmanifest). Add that group the first time only:
 * the address is the same on every launch.
 */
async function addInstalledFrom(storage: ReturnType<typeof browserStorage>): Promise<void> {
  const words = new URLSearchParams(window.location.search).get("open");
  if (!words || !storage) return;
  try {
    if (storage.getItem(INSTALLED_FROM_KEY) === words) return;
    const id = await groupIdForWords(words);
    if (id && !readVisitedGroups(storage).includes(id)) recordVisitedGroup(storage, id);
    storage.setItem(INSTALLED_FROM_KEY, words);
  } catch {
    // No connection, or storage is blocked. The next launch tries again.
  }
}

/** What the saved copies say, to show at once and when there is no connection. */
async function summariesFromCopies(storage: ReturnType<typeof browserStorage>) {
  const [copies, waiting] = await Promise.all([
    savedGroups(readVisitedGroups(storage)).catch(() => []),
    loadWaiting().catch(() => [])
  ]);
  return {
    summaries: copies.map((copy) =>
      groupSummary(withWaiting(copy.bundle, waiting).group, readStoredViewer(storage, copy.id))
    ),
    // The oldest, so that "saved at" is true of every row.
    asOf: copies.length > 0 ? Math.min(...copies.map((copy) => copy.savedAt)) : null
  };
}

/** Make every group on the list openable offline, not only the ones opened lately. */
async function updateCopies(summaries: GroupSummary[]): Promise<void> {
  const ids = summaries.map((s) => s.id);
  await keepOnlyGroups(ids);
  const saved = new Map((await savedGroups(ids)).map((copy) => [copy.id, copy.bundle.ledger.revision]));
  for (const { id, revision } of summaries) {
    if (saved.get(id) === revision && !hasSent(id)) continue;
    const askedAt = Date.now();
    const bundle = await fetchGroup(id);
    if (!bundle) continue;
    await saveGroup(bundle);
    confirmSent(bundle, askedAt);
  }
}

export default function GroupsPage() {
  const [groups, setGroups] = useState<GroupSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asOf, setAsOf] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let retry: number | undefined;
    const storage = browserStorage();
    async function load() {
      const copies = await summariesFromCopies(storage);
      if (cancelled) return;
      if (copies.summaries.length > 0) {
        setGroups(copies.summaries);
        setAsOf(copies.asOf);
      }
      try {
        await addInstalledFrom(storage);
        const entries = readVisitedGroups(storage).map((ledgerId) => ({
          ledgerId,
          viewerId: readStoredViewer(storage, ledgerId)
        }));
        const summaries = entries.length === 0 ? [] : await getVisitedGroups(entries);
        if (cancelled) return;
        reportReached(true);
        setFailed(false);
        pruneVisitedGroups(
          storage,
          summaries.map((s) => s.id)
        );
        setGroups(summaries);
        updateCopies(summaries).catch(() => {}); // they stay as old as they are
      } catch {
        // Keep the saved list as it is; it's the only copy on this device.
        if (cancelled) return;
        reportReached(false);
        retry = window.setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
        if (copies.summaries.length === 0) setFailed(true);
      }
    }
    void load();

    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [attempt]);

  // An installed app has no reload button and stays open for days.
  useEffect(() => {
    const again = () => {
      if (!document.hidden) setAttempt((n) => n + 1);
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("online", again);
    const stop = onSent(again); // the totals just changed
    return () => {
      stop();
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("online", again);
    };
  }, []);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[540px] flex-col bg-bg text-[length:var(--text-body-phone)] leading-[1.35] text-text">
      <header className="flex items-center p-4">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-text no-underline focus-visible:rounded-pill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span aria-hidden="true" className="text-[28px] leading-none">
            🍲
          </span>
          <span className="text-[20px] font-extrabold tracking-[-0.01em]">Potluck</span>
        </Link>
      </header>

      <div className="flex flex-col gap-0.5 px-4">
        <h1 className="m-0 text-[length:var(--text-page-title-phone)] font-extrabold tracking-[-0.01em]">
          Your groups
        </h1>
        <span className="text-[length:var(--text-meta)] text-text-muted">
          Groups you&apos;ve opened on this device
        </span>
      </div>

      <OfflineBar asOf={asOf} className="px-4 pt-4 empty:hidden" />
      <WaitingNotice className="flex flex-col gap-2 px-4 pt-4 empty:hidden" />
      <main className="mx-4 mt-4 flex flex-col rounded-card bg-surface px-3.5 shadow-card">
        {failed ? (
          <div role="alert" className="flex flex-col items-center gap-1 px-4 py-8 text-center">
            <span className="font-bold text-text">Couldn&apos;t load your groups</span>
            <span className="text-[length:var(--text-meta)] text-text-muted">
              Check your connection and try again. Nothing has been lost.
            </span>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
              className="mt-3 inline-flex h-11 cursor-pointer items-center justify-center rounded-pill bg-surface-muted-2 px-5 font-bold text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Try again
            </button>
          </div>
        ) : groups === null ? (
          <div aria-busy="true" aria-label="Loading groups" className="flex flex-col">
            {[0, 1].map((row) => (
              <div
                key={row}
                className="grid min-h-16 grid-cols-[36px_minmax(0,1fr)_72px] items-center gap-3 border-b border-line py-2 last:border-b-0"
              >
                <span className="size-9 rounded-full bg-surface-muted-2 motion-safe:animate-pulse" />
                <span className="flex flex-col gap-1.5">
                  <span className="h-3.5 w-32 rounded-lg bg-surface-muted-2 motion-safe:animate-pulse" />
                  <span className="h-3 w-44 rounded-lg bg-surface-muted-2 motion-safe:animate-pulse" />
                </span>
                <span className="flex flex-col items-end gap-1.5">
                  <span className="h-3.5 w-16 rounded-lg bg-surface-muted-2 motion-safe:animate-pulse" />
                  <span className="h-3 w-12 rounded-lg bg-surface-muted-2 motion-safe:animate-pulse" />
                </span>
              </div>
            ))}
          </div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
            <span className="font-bold text-text">No groups on this device yet</span>
            <span className="text-[length:var(--text-meta)] text-text-muted">
              Create a group, or open one with the link somebody shared with you.
            </span>
          </div>
        ) : (
          groups.map((g) => (
            <Link
              key={g.id}
              href={groupPath(g.slug)}
              className="grid min-h-16 grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line py-2 text-text no-underline last:border-b-0 focus-visible:rounded-tile focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            >
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted-2 text-[20px] leading-none"
              >
                {g.emoji}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-bold">{g.title}</span>
                <span className="truncate text-[length:var(--text-meta)] text-text-muted">
                  {g.memberCount} {g.memberCount === 1 ? "person" : "people"}
                  {g.viewerName ? ` · viewing as ${g.viewerName}` : ""}
                </span>
              </span>
              {g.viewerNetCents === null ? (
                <span className="text-[length:var(--text-meta)] font-semibold text-text-muted">Open</span>
              ) : g.viewerNetCents === 0 ? (
                <span className="font-bold tabular-nums text-text-muted">settled up</span>
              ) : (
                <span className="flex flex-col items-end">
                  <Money
                    cents={g.viewerNetCents}
                    currency={g.baseCurrency}
                    signed
                    tone={g.viewerNetCents > 0 ? "positive" : "negative"}
                    className="font-bold"
                  />
                  <span className="text-[length:var(--text-small)] text-text-muted">
                    {g.viewerNetCents > 0 ? "you're owed" : "you owe"}
                  </span>
                </span>
              )}
            </Link>
          ))
        )}
      </main>

      <p className="mx-5 mt-3 text-[length:var(--text-meta)] text-text-muted">
        This list lives on this device only. To open a group somewhere else, use its link.
      </p>

      <OpenGroupForm />
      <InstallHint hasGroups={groups !== null && groups.length > 0} />

      <div className="mt-auto flex px-4 pb-5 pt-3">
        <Link
          href="/create-group"
          className="inline-flex h-[52px] flex-1 items-center justify-center rounded-pill bg-button-primary-bg px-4 text-[16px] font-bold text-button-primary-fg no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Create a group
        </Link>
      </div>
    </div>
  );
}
