"use client";

// The phone ledger: events under a heading per day, edge to edge. The heading has
// the date and the viewer's balance at the end of that day, so a row only needs
// the payer, the title and its impact. Amounts in the home currency leave the
// currency out, because the heading and the hero name it.

import { Avatar } from "./Avatar";
import { Button } from "./Button";
import { useFilters } from "./FilterProvider";
import { LedgerEmpty } from "./LedgerEmpty";
import { usePanelNav } from "./usePanel";
import { Money } from "./Money";
import { useLedgerView, type LedgerItem } from "./useLedgerView";

function Impact({ item, currency }: { item: LedgerItem; currency: string }) {
  const { row, direction } = item;
  if (!row.involved || row.impactCents === null) {
    return <span className="text-[length:var(--text-meta)] font-normal text-text-muted">not involved</span>;
  }
  if (row.kind === "payment") {
    return (
      <span className="font-semibold text-text">
        <Money cents={Math.abs(row.impactCents)} currency={currency} bare />
        {direction ? <span className="sr-only"> {direction}</span> : null}
      </span>
    );
  }
  return <Money cents={row.impactCents} currency={currency} signed bare tone="auto" />;
}

function Meta({ item, currency }: { item: LedgerItem; currency: string }) {
  const { row } = item;
  if (row.kind === "payment") {
    return <>Payment{row.note ? ` · ${row.note}` : ""}</>;
  }
  return (
    <>
      {item.payer.isViewer ? "You" : item.payer.name} paid{" "}
      {row.original ? (
        <>
          <Money cents={row.original.cents} currency={row.original.currency} />
          {row.original.converted ? null : " at 1:1"}
        </>
      ) : (
        <Money cents={row.totalCents} currency={currency} bare />
      )}
    </>
  );
}

const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

/** The rows, newest first, split where the day changes. */
function byDay(items: LedgerItem[]): LedgerItem[][] {
  const days: LedgerItem[][] = [];
  for (const item of items) {
    if (item.firstOfDay) days.push([]);
    days[days.length - 1].push(item);
  }
  return days;
}

export function LedgerList() {
  const { items, filtered, currency, ready, hasViewer, totalCount, query, select } = useLedgerView();
  const nav = usePanelNav();
  const { clearAll } = useFilters();

  if (!ready) return <LedgerEmpty />;
  if (items.length === 0 && totalCount > 0) {
    return (
      <LedgerEmpty
        title={query ? `Nothing matches “${query}”` : "Nothing matches these filters."}
        action={
          <Button variant="soft" inPanel size={44} onClick={clearAll}>
            {query ? "Clear search and filters" : "Clear filters"}
          </Button>
        }
      >
        Try a different name, amount or word.
      </LedgerEmpty>
    );
  }
  if (items.length === 0) return (
      <LedgerEmpty
        title="No expenses yet"
        action={
          <Button variant="soft" inPanel size={44} onClick={nav.openAdd}>
            Add expense
          </Button>
        }
      >
        Add the first one and Potluck keeps the tally.
      </LedgerEmpty>
    );

  return (
    <div>
      {byDay(items).map((day) => {
        const { id, createdAt, balanceAfterCents } = day[0].row;
        return (
          <section key={id} aria-labelledby={`day-${id}`}>
            <div className="sticky top-0 z-[1] flex items-baseline justify-between gap-3 bg-surface px-4 pb-1.5 pt-3 text-[length:var(--text-small)] text-text-muted">
              <h2 id={`day-${id}`} className="m-0 text-[length:inherit] font-bold">
                {DAY.format(new Date(createdAt))}
              </h2>
              {/* With rows hidden, the top one may not be the day's last. */}
              {hasViewer && !filtered ? (
                <span>
                  Balance <Money cents={balanceAfterCents} currency={currency} className="font-semibold" />
                </span>
              ) : null}
            </div>
            <ul className="m-0 list-none p-0">
              {day.map((item) => (
                <li key={item.row.id} className="group">
                  <button
                    type="button"
                    data-nav-row={item.row.id}
                    aria-current={item.selected ? "true" : undefined}
                    onClick={() => select(item.row.id)}
                    className={`grid w-full cursor-pointer grid-cols-[38px_1fr] items-center gap-3 border-0 px-4 text-left text-[length:var(--text-body-phone)] text-text active:bg-surface-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                      item.selected ? "bg-positive-soft" : "bg-transparent"
                    }`}
                  >
                    {item.payer.isViewer ? (
                      <Avatar name={item.payer.name} variant="you" size={38} />
                    ) : (
                      <Avatar name={item.payer.name} slot={item.payer.slot} id={item.payer.id} size={38} />
                    )}
                    <span className="flex min-h-[66px] min-w-0 items-center justify-between gap-3 border-b border-line py-2.5 group-last:border-b-0">
                      <span className="min-w-0">
                        <span className="line-clamp-2 block font-bold leading-snug">{item.title}</span>
                        <span className="block text-[length:var(--text-meta)] leading-snug text-text-muted">
                          <Meta item={item} currency={currency} />
                          {item.waiting ? <strong className="font-bold"> · waiting to send</strong> : null}
                        </span>
                      </span>
                      {hasViewer ? (
                        <span className="shrink-0 text-right text-[17px] font-bold">
                          <Impact item={item} currency={currency} />
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
