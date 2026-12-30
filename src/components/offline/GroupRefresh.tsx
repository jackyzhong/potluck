"use client";

// The rows a group page draws, and "show me the latest" after a save or when
// something changed.
//
// The latest rows are fetched as JSON rather than with router.refresh(). When
// that fails, Next.js loads the whole page again, and whatever was being typed
// is lost. When this fails, nothing on the page changes.

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { reportReached } from "@/src/lib/offline/connection";
import { fetchGroup, saveGroup } from "@/src/lib/offline/savedGroups";
import type { LedgerBundle } from "@/src/lib/server/ledgers";

const GroupRefreshContext = createContext<(() => Promise<void>) | null>(null);

export const GroupRefreshProvider = GroupRefreshContext.Provider;

/** Resolves once the rows are here, or couldn't be had. It never rejects. */
export function useGroupRefresh(): () => Promise<void> {
  const refresh = useContext(GroupRefreshContext);
  if (!refresh) throw new Error("useGroupRefresh needs a GroupView around it.");
  return refresh;
}

type Loaded = {
  bundle: LedgerBundle;
  /** When these rows were asked for. They have everything saved before that. */
  askedAt: number;
};

/**
 * What was last loaded for each group. Next.js keeps the page as the server
 * first sent it, and shows that again on the way back from another page.
 * Only ever filled in the browser.
 */
const lastLoaded = new Map<string, Loaded>();

/**
 * The newest rows there are, starting from `given`. `savedAt` is when `given`
 * was last known to be right, or null when the server has only just sent it.
 */
export function useGroupRows(given: LedgerBundle, savedAt: number | null) {
  const { id } = given.ledger;
  const [loaded, setLoaded] = useState<Loaded | null>(() => lastLoaded.get(id) ?? null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const newer = loaded !== null && loaded.bundle.ledger.revision >= given.ledger.revision;
  const group = newer ? loaded.bundle : given;
  const askedAt = newer ? loaded.askedAt : 0;

  const refresh = useCallback(() => {
    const askedAt = Date.now();
    return fetchGroup(id).then(
      (bundle) => {
        reportReached(true);
        if (!bundle) return;
        // Two of these can finish in either order. Never go back to older rows.
        const last = lastLoaded.get(id);
        const next = last && last.bundle.ledger.revision > bundle.ledger.revision ? last : { bundle, askedAt };
        lastLoaded.set(id, next);
        setLoaded(next);
        setCheckedAt(Date.now());
        saveGroup(next.bundle).catch(() => {});
      },
      // LiveUpdates looks again every few seconds until the server answers.
      () => reportReached(false)
    );
  }, [id]);

  // Keep a copy for when there is no connection. Not being able to (private
  // browsing, a full phone) only means the group can't be opened offline.
  const fromServer = savedAt === null;
  useEffect(() => {
    if (fromServer) saveGroup(given).then(() => setCheckedAt(Date.now()), () => {});
  }, [fromServer, given]);

  /** The server says these rows are still right. */
  const stillRight = useCallback(() => {
    setCheckedAt(Date.now());
    saveGroup(group).catch(() => {});
  }, [group]);

  return { group, askedAt, asOf: Math.max(savedAt ?? 0, checkedAt ?? 0) || null, refresh, stillRight };
}
