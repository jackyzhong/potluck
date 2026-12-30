// Whether Potluck can reach its server, as one value for the whole page.
//
// `navigator.onLine` alone isn't enough: it stays true on a phone with one bar
// that loads nothing, and on Wi-Fi with no internet. So requests report how they
// went, and the browser's word is used only for "definitely offline".

import { useSyncExternalStore } from "react";

let reachable = true;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Call after a request: true when anything at all came back, false when nothing did. */
export function reportReached(reached: boolean): void {
  if (reached === reachable) return;
  reachable = reached;
  notify();
}

export function isOffline(): boolean {
  return !navigator.onLine || !reachable;
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function useOffline(): boolean {
  return useSyncExternalStore(subscribe, isOffline, () => false);
}
