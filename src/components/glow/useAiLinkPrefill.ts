"use client";

// Reads an AI receipt link from the URL fragment (#add=1&...), pre-fills the
// Add expense composer, opens the panel, and removes the fragment so a reload
// doesn't fill it in again.
//
// Also listens to `hashchange` for links opened in a tab already on this group.
// If a composer already holds unsaved input, it goes through the existing
// "Discard…?" prompt first.

import { useEffect, useRef } from "react";
import { parseAiFragment } from "@/src/lib/glow/aiLink";
import { discardTitle } from "@/src/lib/glow/panel";
import { setComposerPrefill, type ComposerPrefill } from "./composerPrefill";
import { askToDiscard, getPanelSession } from "./panelStore";
import { usePanelNav } from "./usePanel";
import { useGlowData, useViewer } from "./ViewerProvider";

function stripHash() {
  if (!window.location.hash) return;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

export function useAiLinkPrefill() {
  const { currency: homeCurrency } = useGlowData();
  const { pickable } = useViewer();
  const nav = usePanelNav();

  // Keep the latest state in a ref so the hashchange listener and any pending
  // Discard callback read current values without resubscribing on panel changes.
  const latest = useRef({ homeCurrency, pickable, nav });
  useEffect(() => {
    latest.current = { homeCurrency, pickable, nav };
  });

  useEffect(() => {
    function handleHash() {
      const hash = window.location.hash;
      if (!hash) return;

      const { homeCurrency: home, pickable: members, nav: currentNav } = latest.current;
      const parsed = parseAiFragment(hash, { members, homeCurrency: home });
      if (!parsed) return;

      // Remove the fragment right away so reloading never re-applies the link.
      stripHash();

      const prefill: ComposerPrefill = {
        description: parsed.description,
        amountCents: parsed.amountCents,
        currency: parsed.currency,
        payerId: parsed.payerId,
        participantIds: parsed.participantIds,
        date: parsed.date,
        splitMode: parsed.splitMode,
        splits: parsed.splits,
        problems: parsed.problems.length > 0 ? parsed.problems : undefined
      };

      const apply = () => {
        // setComposerPrefill bumps the version keying the Add composer, so an
        // untouched Add panel that is already open remounts and picks this up.
        setComposerPrefill(prefill);
        latest.current.nav.openAdd();
      };

      const { state } = currentNav;
      const hasDirtyForm =
        getPanelSession().dirty &&
        (state.kind === "add" || state.kind === "edit" || state.kind === "pay");

      if (hasDirtyForm) {
        askToDiscard({ title: discardTitle(state), proceed: apply });
      } else {
        apply();
      }
    }

    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);
}
