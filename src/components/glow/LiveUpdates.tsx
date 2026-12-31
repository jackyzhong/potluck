"use client";

// Keeps an open group page up to date. Draws nothing.
//
// Three things make it look for changes:
//   1. a "changed" message, sent by the server after every write
//   2. coming back to the tab, or back online
//   3. once a minute, only while messages aren't getting through
//
// Looking means asking for the group's revision number, and loading its rows
// again only when it has gone up.

import { useEffect, useRef } from "react";
import { useGroupRefresh } from "@/src/components/offline/GroupRefresh";
import { isOffline, reportReached } from "@/src/lib/offline/connection";
import type { LiveChannel } from "@/src/lib/server/live";

/** One save can send several messages at once; look once for all of them. */
const SETTLE_MS = 400;
const FALLBACK_MS = 60_000;
/** How long a hidden tab keeps its connection. The free plan allows 200 at once. */
const HIDDEN_MS = 30_000;
/** How soon to look again when the server couldn't be reached. */
const UNREACHABLE_MS = 15_000;

export function LiveUpdates({
  ledgerId,
  revision,
  channel,
  lookNow = false,
  onUnchanged
}: {
  ledgerId: string;
  revision: number;
  channel: LiveChannel | null;
  /** Look as soon as the page opens, for one drawn from a saved copy. */
  lookNow?: boolean;
  /** The server says what's on screen is still right. */
  onUnchanged?: () => void;
}) {
  const refresh = useGroupRefresh();
  // The newest revision on screen, readable by callbacks set up once.
  const shown = useRef(revision);
  useEffect(() => {
    shown.current = revision;
  }, [revision]);
  const unchanged = useRef(onUnchanged);
  useEffect(() => {
    unchanged.current = onUnchanged;
  }, [onUnchanged]);

  const { url, key, topic } = channel ?? {};

  useEffect(() => {
    let stopped = false;
    let live = false;
    let settle: number | undefined;
    let hidden: number | undefined;
    let disconnect: (() => void) | null = null;

    async function look() {
      if (stopped || document.hidden) return; // coming back to the tab looks again
      try {
        const response = await fetch(`/api/revision?group=${ledgerId}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(10_000)
        });
        reportReached(true);
        if (!response.ok) return;
        const latest = (await response.json()).revision;
        if (stopped) return;
        if (latest > shown.current) refresh();
        else unchanged.current?.();
      } catch {
        // Offline. The page stays as it is until the next look.
        if (!stopped) reportReached(false);
      }
    }
    function lookSoon() {
      window.clearTimeout(settle);
      settle = window.setTimeout(look, SETTLE_MS);
    }

    function connect() {
      if (disconnect || !url || !key || !topic) return;
      let cancelled = false;
      let close = () => {};
      disconnect = () => {
        cancelled = true;
        live = false;
        disconnect = null;
        close();
      };
      // Loaded on demand, so it doesn't slow the first view of the page.
      void import("@supabase/supabase-js").then(({ RealtimeClient }) => {
        if (cancelled) return;
        const client = new RealtimeClient(`${url.replace(/^http/, "ws")}/realtime/v1`, { params: { apikey: key } });
        close = () => void client.removeAllChannels();
        client
          .channel(topic)
          .on("broadcast", { event: "changed" }, lookSoon)
          .subscribe((status) => {
            live = status === "SUBSCRIBED";
            if (live) lookSoon(); // whatever was missed while not connected
          });
      }, () => {
        disconnect = null; // didn't load; coming back to the tab tries again
      });
    }

    function onVisibility() {
      window.clearTimeout(hidden);
      if (document.hidden) {
        hidden = window.setTimeout(() => disconnect?.(), HIDDEN_MS);
      } else {
        connect();
        lookSoon();
      }
    }

    if (!document.hidden) connect();
    if (lookNow) lookSoon();
    const fallback = window.setInterval(() => {
      if (!live) void look();
    }, FALLBACK_MS);
    const unreachable = window.setInterval(() => {
      if (isOffline()) void look();
    }, UNREACHABLE_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", lookSoon);
    window.addEventListener("online", lookSoon);
    return () => {
      stopped = true;
      window.clearTimeout(settle);
      window.clearTimeout(hidden);
      window.clearInterval(fallback);
      window.clearInterval(unreachable);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", lookSoon);
      window.removeEventListener("online", lookSoon);
      disconnect?.();
    };
  }, [ledgerId, url, key, topic, refresh, lookNow]);

  return null;
}
