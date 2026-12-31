import type { CSSProperties } from "react";
import { Avatar } from "./Avatar";
import { Money } from "./Money";
import { formatMoney } from "@/src/lib/glow/money";
import type { PairBalance } from "@/src/lib/glow/ledger";
import type { GlowMember } from "@/src/lib/glow/viewer";

export type PersonChipsProps = {
  /** The chips to draw, already in order and without zeros (`forViewer.chips`, D11). */
  chips: readonly PairBalance[];
  /** Everyone in the group, to look the names up. */
  members: readonly GlowMember[];
  /** The home currency: spoken in the label, and it sets the decimals. The chips print no symbol. */
  currency?: string;
  /** Called with the member's id when a chip is pressed. T10 turns this into the "with {name}" filter. */
  onSelect?: (memberId: string) => void;
  /** The member the ledger is currently filtered to, if any (T10). Marks that chip pressed. */
  selectedId?: string | null;
};

// Five to a row, or fewer when the longest amount needs a wider chip. A column is
// never narrower than a fifth of the row, which is what stops a sixth from fitting
// (less a hair, so rounding can't drop the fifth).
const list =
  "m-0 grid list-none gap-1 p-0 [--gap:4px] [--need:var(--need-phone)] sm:gap-1.5 sm:[--gap:6px] sm:[--need:var(--need-wide)] " +
  "grid-cols-[repeat(auto-fill,minmax(max(var(--need),calc((100%-4*var(--gap))/5-0.1px)),1fr))]";

/** The width a chip needs for an amount this long, with a little room either side. */
function widthNeeded(characters: number): CSSProperties {
  return {
    "--need-phone": `${characters * 8 + 8}px`,
    "--need-wide": `${characters * 8.4 + 12}px`
  } as CSSProperties;
}

/**
 * One chip per person the viewer isn't square with: avatar, name, and a compact
 * signed amount ("+28.79"). People the viewer owes get the darker tile. Meant to
 * sit on the gradient card (docs/03 "PersonChips").
 */
export function PersonChips({ chips, members, currency, onSelect, selectedId }: PersonChipsProps) {
  const byId = new Map(members.map((m) => [m.id, m]));
  const longest = Math.max(0, ...chips.map((c) => formatMoney(c.cents, { currency, compact: true }).length));
  return (
    <ul
      aria-label="Balances by person, press to filter"
      className={list}
      style={widthNeeded(longest)}
    >
      {chips.map((chip) => {
        const member = byId.get(chip.memberId);
        if (!member) return null;
        const owes = chip.cents < 0;
        const pressed = selectedId === undefined ? undefined : selectedId === chip.memberId;
        return (
          <li key={chip.memberId} className="min-w-0">
            <button
              type="button"
              onClick={() => onSelect?.(chip.memberId)}
              aria-pressed={pressed}
              aria-label={`${member.name}, ${owes ? "you owe" : "owes you"} ${formatMoney(Math.abs(chip.cents), { currency })}`}
              className={`flex min-h-11 w-full cursor-pointer flex-col items-center gap-[3px] rounded-[14px] border-0 px-0 pb-2 pt-2 text-on-glow transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-glow sm:rounded-chip sm:py-2.5 ${
                owes ? "bg-hero-owe-chip-bg" : "bg-on-glow-tile"
              } ${pressed ? "outline-2 outline-offset-0 outline-on-glow" : ""}`}
            >
              <span className="sm:hidden">
                <Avatar
                  name={member.name}
                  variant="onGlow"
                  size={36}
                  className={owes ? "text-hero-owe-chip-bg!" : ""}
                />
              </span>
              <span className="hidden sm:inline-flex">
                <Avatar
                  name={member.name}
                  variant="onGlow"
                  size={38}
                  className={owes ? "text-hero-owe-chip-bg!" : ""}
                />
              </span>
              <span className="w-full truncate px-1 text-[length:var(--text-small)] sm:text-[length:var(--text-meta)]">
                {member.name}
              </span>
              <span className="text-[length:var(--text-small)] font-bold tabular-nums sm:text-[length:var(--text-meta)]">
                <Money cents={chip.cents} currency={currency} compact />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
