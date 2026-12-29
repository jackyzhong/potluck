"use client";

// Shared, non-URL panel state: whether the open form has unsaved input, the
// "Discard…?" prompt waiting for an answer, where an add was opened from, and
// which element opened the panel. It is a module store, not a context, because
// the things that navigate (ledger rows, header buttons, the composer) live in
// different slots of the page and share no provider.

import { useEffect, useSyncExternalStore } from "react";
import { EMPTY_PANEL, type PanelState } from "@/src/lib/glow/panel";
import type { ToastAction } from "./Toast";

export type PendingDiscard = { title: string; proceed: () => void };

type Session = {
  dirty: boolean;
  /** The row the open form edits, or null for a new one. Set together with `dirty`. */
  formId: string | null;
  pending: PendingDiscard | null;
  /** Where an add was opened from, so Close goes back there. */
  previous: PanelState;
  /** The id an edit was opened for in this visit (see parsePanel). */
  editingId: string | null;
};

let session: Session = { dirty: false, formId: null, pending: null, previous: EMPTY_PANEL, editingId: null };
const listeners = new Set<() => void>();

function update(patch: Partial<Session>) {
  session = { ...session, ...patch };
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getPanelSession(): Session {
  return session;
}
export function usePanelSession(): Session {
  return useSyncExternalStore(subscribe, getPanelSession, getPanelSession);
}

export function setPanelHistory(patch: Pick<Partial<Session>, "previous" | "editingId">) {
  update(patch);
}

// ---------- dirty form API (T13, T14) ----------

/**
 * Call from a form with `isDirty` true while it holds unsaved input. While
 * it's true, anything that would leave the form (Close, Esc, a click on a row,
 * swipe down, the scrim) asks "Discard…?" first. The flag clears when the form
 * unmounts. Only add and edit prompt; details never does. An edit passes the id
 * of its row, so it can stay open if that row is deleted (see parsePanel).
 */
export function usePanelDirty(isDirty: boolean, formId: string | null = null) {
  useEffect(() => {
    update({ dirty: isDirty, formId });
    return () => update({ dirty: false, formId: null, pending: null });
  }, [isDirty, formId]);
}

/** Forget unsaved input without asking (after a successful save or delete). */
export function clearPanelDirty() {
  if (session.dirty) update({ dirty: false });
}

/** Open the prompt. `proceed` runs only if the user picks Discard. */
export function askToDiscard(pending: PendingDiscard) {
  update({ pending });
}
export function answerDiscard(discard: boolean) {
  const pending = session.pending;
  if (!pending) return;
  update(discard ? { pending: null, dirty: false } : { pending: null });
  if (discard) pending.proceed();
}

// ---------- pending undo (D26) ----------

let pendingUndo: { id: string; run: () => void | Promise<void> } | null = null;

/** Remember how to restore a row just deleted by this client so Undo can bring it back. */
export function registerUndoDelete(id: string, run: () => void | Promise<void>) {
  pendingUndo = { id, run };
}

export function consumeUndoDelete(id: string): (() => void | Promise<void>) | null {
  if (!pendingUndo || pendingUndo.id !== id) return null;
  const run = pendingUndo.run;
  pendingUndo = null;
  return run;
}

/**
 * Run an Undo. The row is already gone, so when putting it back fails (offline,
 * or rate limited) offer another go: this is the only copy of it left.
 */
export async function runUndo(
  toast: { show: (message: string, options: { variant: "error"; action: ToastAction }) => void },
  restore: () => Promise<{ ok: true } | { ok: false; error: string }>,
  onRestored: () => void
): Promise<void> {
  let error = "Couldn't undo that. Check your connection.";
  try {
    const result = await restore();
    if (result.ok) return onRestored();
    error = result.error;
  } catch {
    // The connection message above.
  }
  toast.show(error, {
    variant: "error",
    action: { label: "Try again", onClick: () => void runUndo(toast, restore, onRestored) }
  });
}

// Leaving the page (reload, close tab) with unsaved input.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (session.dirty) e.preventDefault();
  });
}

// ---------- the opener ----------

// Safari and Firefox on macOS don't focus a button on click, so activeElement
// is <body> by the time the panel opens. Remember the last thing pressed.
let lastPressed: HTMLElement | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        'button, a[href], [role="button"], [tabindex]'
      );
      if (el && !el.closest("[data-panel-shell]")) lastPressed = el;
    },
    true
  );
}

/** The element that opened the panel: the focused one, else the last one pressed. */
export function panelOpener(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && !active.closest("[data-panel-shell]")) return active;
  return lastPressed?.isConnected ? lastPressed : null;
}
