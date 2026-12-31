"use client";

// How to put Potluck on an iPhone's Home Screen. Safari has no way for a page to
// offer it, so people have to be told. Android and desktop browsers offer it
// themselves. Hidden once installed, or once dismissed on this device.

import { useState } from "react";
import { browserStorage } from "@/src/lib/glow/viewer";
import { Button } from "./Button";
import { useHydrated } from "./useHydrated";

const DISMISSED_KEY = "potluck:install-hint";

function shouldShow(): boolean {
  const { userAgent, platform, maxTouchPoints } = navigator;
  // An iPad says it is a Mac, but no Mac has a touch screen.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
  if (!ios || window.matchMedia("(display-mode: standalone)").matches) return false;
  try {
    return browserStorage()?.getItem(DISMISSED_KEY) !== "dismissed";
  } catch {
    return true;
  }
}

export function InstallHint({ hasGroups }: { hasGroups: boolean }) {
  const hydrated = useHydrated();
  const [dismissed, setDismissed] = useState(false);
  if (!hydrated || dismissed || !shouldShow()) return null;

  return (
    <section
      aria-label="Add Potluck to your Home Screen"
      className="mx-4 mt-4 flex items-start gap-3 rounded-card bg-surface p-4 shadow-card"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="m-0 text-[length:var(--text-body-phone)] font-bold">Use Potluck like an app</h2>
        <p className="m-0 text-[length:var(--text-meta)] text-text-muted">
          {hasGroups ? "Open a group, tap" : "Tap"} Share, then <strong>Add to Home Screen</strong>.
          {hasGroups ? " That group will be waiting in the app. Open the others there with their four words." : null}
        </p>
      </div>
      <Button
        variant="text"
        tone="positive"
        className="-mr-2 -mt-2 shrink-0 px-2"
        onClick={() => {
          try {
            browserStorage()?.setItem(DISMISSED_KEY, "dismissed");
          } catch {
            // It comes back next visit.
          }
          setDismissed(true);
        }}
      >
        Not now
      </Button>
    </section>
  );
}
