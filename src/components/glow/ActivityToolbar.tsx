"use client";

// The Activity toolbar (docs/01 "Toolbar", boards 03/04): the search field, the
// four single-select filters, and, while a hero chip is pressed, a removable
// "With {name}" chip. On a phone it is one row: the filters behind a search
// button, which swaps them for the field.

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "./Button";
import { FilterChips, type FilterOption } from "./FilterChips";
import { useFilters } from "./FilterProvider";
import { CloseIcon, SearchIcon } from "./icons";
import { SearchField } from "./SearchField";
import { useIsPhone } from "./useIsPhone";
import { useLedgerView } from "./useLedgerView";
import { useViewer } from "./ViewerProvider";
import type { FilterKind } from "@/src/lib/glow/filter";

const OPTIONS: readonly FilterOption<FilterKind>[] = [
  { value: "all", label: "All" },
  { value: "expenses", label: "Expenses" },
  { value: "payments", label: "Payments" },
  { value: "involving", label: "Involving me" }
];

export function ActivityToolbar() {
  const { filter, setKind, setQuery, clearPerson } = useFilters();
  const { members } = useViewer();
  const { items, totalCount, filtered, query } = useLedgerView();
  const person = filter.personId ? members.find((m) => m.id === filter.personId) : null;
  const phone = useIsPhone();
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || filter.query !== "";

  function openSearch() {
    // iOS only brings the keyboard up for a focus() inside the tap itself.
    flushSync(() => setSearchOpen(true));
    inputRef.current?.focus();
  }

  return (
    <>
      <div className={`flex items-center gap-1.5 max-sm:px-4 sm:contents ${totalCount === 0 ? "max-sm:hidden" : ""}`}>
        <SearchField
          data-shortcut="search"
          inputRef={inputRef}
          value={filter.query}
          onChange={setQuery}
          placeholder={phone ? "Search activity" : undefined}
          className={`max-sm:grow max-sm:bg-surface-sunken max-sm:shadow-none max-sm:focus-within:-outline-offset-2 sm:min-w-[240px] sm:max-w-[360px] sm:flex-[1_1_320px] ${
            searching ? "" : "max-sm:hidden"
          }`}
        />
        {searching ? (
          <Button
            variant="text"
            onClick={() => {
              setQuery("");
              setSearchOpen(false);
            }}
            className="-mr-3 px-3 sm:hidden"
          >
            Cancel
          </Button>
        ) : (
          <button
            type="button"
            aria-label="Search activity"
            onClick={openSearch}
            className="-ml-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-text focus-visible:outline-2 focus-visible:outline-accent sm:hidden"
          >
            <SearchIcon size={22} />
          </button>
        )}
        <FilterChips
          aria-label="Filter activity"
          options={OPTIONS}
          value={filter.kind}
          onChange={setKind}
          className={`max-sm:-mr-4 max-sm:grow max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:py-1 max-sm:pr-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
            searching ? "max-sm:hidden" : ""
          }`}
        />
      </div>
      {person ? (
        <button
          type="button"
          onClick={clearPerson}
          aria-label={`Clear filter: with ${person.name}`}
          className="flex h-11 cursor-pointer items-center gap-2 self-start rounded-pill border-0 bg-positive-soft pl-4 pr-3.5 text-[length:var(--text-body)] font-bold text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-sm:mx-4"
        >
          With {person.name}
          <CloseIcon size={14} />
        </button>
      ) : null}
      {filtered && items.length > 0 && totalCount > 0 ? (
        <span aria-live="polite" className="mx-5 mt-1 text-[length:var(--text-meta)] text-text-muted sm:hidden">
          {query.trim()
            ? `${items.length} of ${totalCount} match \u201c${query.trim()}\u201d`
            : `${items.length} of ${totalCount} match`}
        </span>
      ) : null}
    </>
  );
}
