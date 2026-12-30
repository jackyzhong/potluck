"use client";

// What the service worker shows when a group's page can't be loaded: the same
// page, from the copy saved in this browser. The address stays the group's own,
// so which group to show is read from there, and reloading tries the real page.

import { useEffect, useState } from "react";
import Link from "next/link";
import { STATUS_BUTTON_PRIMARY, STATUS_BUTTON_SECONDARY, StatusCardPage } from "@/src/components/glow/StatusCardPage";
import { linkLetters } from "@/src/lib/groupLink";
import { reportReached } from "@/src/lib/offline/connection";
import { findSavedGroup, type GroupKey, type SavedGroup } from "@/src/lib/offline/savedGroups";
import { isUuid } from "@/src/lib/validation";
import { GroupView } from "./GroupView";

function groupInAddress(pathname: string): GroupKey | null {
  const [, kind, name] = pathname.split("/");
  if (kind === "ledger") return isUuid(name) ? { id: name.toLowerCase() } : null;
  const letters = kind === "g" && name ? linkLetters(name) : null;
  return letters ? { letters } : null;
}

type State = { status: "loading" } | { status: "missing"; group: boolean } | { status: "found"; saved: SavedGroup };

export function SavedGroupPage({ loading }: { loading: React.ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    const key = groupInAddress(window.location.pathname);
    const find = key ? findSavedGroup(key).catch(() => null) : Promise.resolve(null);
    void find.then((saved) => {
      if (cancelled) return;
      // This page is only shown when the real one couldn't be loaded.
      reportReached(false);
      setState(saved ? { status: "found", saved } : { status: "missing", group: key !== null });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === "loading") return loading;
  if (state.status === "missing") {
    return (
      <StatusCardPage
        title="No connection"
        body={
          state.group
            ? "This group hasn't been saved on this device yet. Open it once with a connection, and it'll be here next time you're without one."
            : "This page needs a connection. The groups you've opened on this device still work."
        }
        actions={
          <>
            <Link href="/groups" className={STATUS_BUTTON_SECONDARY}>
              Your groups
            </Link>
            <button type="button" onClick={() => window.location.reload()} className={STATUS_BUTTON_PRIMARY}>
              Try again
            </button>
          </>
        }
      />
    );
  }
  return <GroupView group={state.saved.bundle} channel={null} savedAt={state.saved.savedAt} />;
}
