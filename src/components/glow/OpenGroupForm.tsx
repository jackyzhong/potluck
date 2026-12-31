"use client";

// "Open a group" by typing its four words or pasting its link. Links tapped in a
// chat open in Safari rather than in the installed iPhone app, so this is how a
// group gets into the app.

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { pathFromTyped } from "@/src/lib/groupLink";
import { Button } from "./Button";

export function OpenGroupForm() {
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    const path = pathFromTyped(text);
    if (path) router.push(path);
    else setError("Type all four words from the group's link, or paste the whole link.");
  }

  return (
    <form onSubmit={submit} noValidate className="mx-4 mt-4 flex flex-col gap-2">
      <label htmlFor={id} className="px-1 text-[length:var(--text-meta)] font-bold">
        Open another group
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          placeholder="Its four words, or its link"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={error !== null}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-12 min-w-0 flex-1 rounded-pill border-0 bg-surface px-4 text-[16px] text-text shadow-card placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
        <Button type="submit" size={48} variant="secondary" disabled={text.trim() === ""}>
          Open
        </Button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="m-0 px-1 text-[length:var(--text-meta)] font-semibold text-negative">
          {error}
        </p>
      ) : null}
    </form>
  );
}
