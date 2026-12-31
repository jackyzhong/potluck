"use client";

import { useMemo, useRef } from "react";

/**
 * The id for the entry a form is about to save. Pressing Save again on the same
 * thing after an error gives the same id, in case the first try did get through.
 * Anything different gets its own, and so does the next entry once `done` says
 * this one is saved: two identical coffees are two expenses.
 */
export function useNewEntryId(): { idFor: (content: unknown) => string; done: () => void } {
  const last = useRef<{ content: string; id: string } | null>(null);
  return useMemo(
    () => ({
      idFor(content) {
        const text = JSON.stringify(content);
        if (last.current?.content !== text) last.current = { content: text, id: crypto.randomUUID() };
        return last.current.id;
      },
      done() {
        last.current = null;
      }
    }),
    []
  );
}
