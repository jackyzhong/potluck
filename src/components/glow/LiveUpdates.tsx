"use client";

// Keeps an open group page up to date. Draws nothing.
//
// Three things make it look for changes:
//   1. a "changed" message, sent by the server after every write
//   2. coming back to the tab, or back online
//   3. once a minute, only while messages aren't getting through
//
// Looking means asking for the group's revision number, and reloading the data
// only when it has gone up. That first request matters: if router.refresh()
// fails (no signal, database down) Next replaces the page, and anything being
// typed with it. So we only refresh right after hearing from the server.

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import type { LiveChannel } from "@/src/lib/server/live";

/** One save can send several messages at once; look once for all of them. */
const SETTLE_MS = 400;
const FALLBACK_MS = 60_000;
/** How long a hidden tab keeps its connection. The free plan allows 200 at once. */
const HIDDEN_MS = 30_000;

export function LiveUpdates({
  ledgerId,
  revision,
  channel
}: {
  ledgerId: string;
  revision: number;
  channel: LiveChannel | null;
}) {
  const router = useRouter();
  // The newest revision on screen, readable by callbacks set up once.
  const shown = useRef(revision);
  useEffect(() => {
    shown.current = revision;
  }, [revision]);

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
        const response = await fetch(`/api/revision?group=${ledgerId}`, { cache: "no-store" });
        if (!response.ok) return;
        const latest = (await response.json()).revision;
        if (!stopped && latest > shown.current) router.refresh();
      } catch {
        // Offline. The page stays as it is until the next look.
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
    const fallback = window.setInterval(() => {
      if (!live) void look();
    }, FALLBACK_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", lookSoon);
    window.addEventListener("online", lookSoon);
    return () => {
      stopped = true;
      window.clearTimeout(settle);
      window.clearTimeout(hidden);
      window.clearInterval(fallback);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", lookSoon);
      window.removeEventListener("online", lookSoon);
      disconnect?.();
    };
  }, [ledgerId, url, key, topic, router]);

  return null;
}
