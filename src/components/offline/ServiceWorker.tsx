"use client";

import { useEffect } from "react";

/** Turns on offline support (src/offline/service-worker.js). Draws nothing. */
export function ServiceWorker() {
  useEffect(() => {
    // Files change on every edit in development, and saved ones would hide that.
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      // Potluck works without it, just not offline.
      console.warn("Offline support isn't available:", error);
    });
  }, []);
  return null;
}
