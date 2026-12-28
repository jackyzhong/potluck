"use client";

// Small secondary "Copy for AI" section inside the Add expense panel. Copies a
// prompt with the active member names, home currency, today's date and group
// link so someone can paste it into any AI chat with a receipt photo.

import { useState } from "react";
import { buildAiPrompt } from "@/src/lib/glow/aiLink";
import { dayString } from "@/src/lib/glow/composer";
import { Button } from "./Button";
import { useGlowData, useViewer } from "./ViewerProvider";

export function CopyForAi() {
  const { currency } = useGlowData();
  const { pickable } = useViewer();
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    const groupUrl = `${window.location.origin}${window.location.pathname.replace(/\/+$/, "")}`;
    const prompt = buildAiPrompt({
      groupUrl,
      homeCurrency: currency,
      today: dayString(new Date()),
      memberNames: pickable.map((m) => m.name)
    });
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[length:var(--text-meta)] font-semibold text-text-secondary">
          Have a receipt?
        </span>
        <Button
          variant={status === "copied" ? "soft" : "secondary"}
          inPanel={status === "copied"}
          size={44}
          onClick={() => void copy()}
          className="shrink-0"
        >
          {status === "copied" ? "Prompt copied" : "Copy for AI"}
        </Button>
      </div>
      <p className="m-0 text-[length:var(--text-small)] leading-[1.35] text-text-muted">
        Paste into any AI chat with a receipt photo. The prompt includes this group&apos;s link, which gives access to the group.
      </p>
      <p
        role="status"
        className={status === "failed" ? "m-0 text-[length:var(--text-small)] text-negative" : "sr-only"}
      >
        {status === "copied"
          ? "Prompt copied. Paste it into any AI chat with a receipt photo."
          : status === "failed"
            ? "Couldn't copy the prompt. Check your browser's clipboard permissions and try again."
            : ""}
      </p>
    </div>
  );
}
