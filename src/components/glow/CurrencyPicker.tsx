"use client";

// The currency menu shared by the expense composer and the create-group page.
// Fifty currencies is too many to scroll through, so there is a search field;
// it filters as you type, and typing with an option focused goes to it too.

import { useRef, useState, type KeyboardEvent } from "react";
import { CURRENCIES, pickerCurrencies } from "@/src/lib/currencies";
import { CheckIcon } from "./icons";
import { PILL_OPTION_CLASS, PillPopover } from "./PillPopover";

function CurrencyMenu({
  value,
  first,
  onPick
}: {
  value: string;
  first: readonly string[];
  onPick: (code: string) => void;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const options = pickerCurrencies(first, query);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" && e.target === search.current) {
      // Never submit the form behind the menu.
      e.preventDefault();
      if (options.length > 0) onPick(options[0].code);
      return;
    }
    // Focusing the field during keydown is enough: the letter then lands in it.
    if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) search.current?.focus();
  }

  return (
    <div onKeyDown={onKeyDown} className="flex flex-col gap-1">
      <input
        ref={search}
        type="text"
        data-nav
        autoComplete="off"
        aria-label="Search currencies"
        placeholder="Search currencies"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="box-border h-10 w-full shrink-0 rounded-input border-0 bg-surface-sunken px-3 font-semibold text-text placeholder:font-normal placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent max-sm:h-11 max-sm:text-[16px]"
      />
      <div role="listbox" aria-label="Currency" className="flex max-h-[264px] flex-col gap-0.5 overflow-y-auto overscroll-contain">
        {options.map((c) => (
          <button
            key={c.code}
            type="button"
            role="option"
            data-nav
            aria-selected={c.code === value}
            onClick={() => onPick(c.code)}
            className={`${PILL_OPTION_CLASS} shrink-0`}
          >
            <span className="w-10 shrink-0 font-bold">{c.code}</span>
            <span className="min-w-0 grow truncate font-normal text-text-muted">{c.name}</span>
            {c.code === value ? <CheckIcon size={16} className="shrink-0 text-positive" /> : null}
          </button>
        ))}
        {options.length === 0 ? (
          <p className="m-0 px-2.5 py-3 text-[length:var(--text-meta)] text-text-muted">
            No currency matches “{query.trim()}”
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function CurrencyPicker({
  value,
  onChange,
  first = [],
  label,
  align,
  text,
  triggerClassName
}: {
  value: string;
  onChange: (code: string) => void;
  /** Codes to list at the top: the home currency, then the ones already used. */
  first?: readonly string[];
  /** What the currency is for, read out before its name. */
  label: string;
  align?: "left" | "right";
  /** What the button says. Left out, the chosen currency's code. */
  text?: string;
  triggerClassName: string;
}) {
  return (
    <PillPopover
      ariaLabel={text ?? `${label}: ${CURRENCIES[value]?.name ?? value}`}
      menuLabel={label}
      menuRole="group"
      align={align}
      triggerClassName={triggerClassName}
      trigger={text ?? value}
    >
      {(close) => (
        <CurrencyMenu
          value={value}
          first={first}
          onPick={(code) => {
            onChange(code);
            close();
          }}
        />
      )}
    </PillPopover>
  );
}
