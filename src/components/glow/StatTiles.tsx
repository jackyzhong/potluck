import type { CSSProperties } from "react";
import { statTiles } from "@/src/lib/glow/balances";
import type { MemberTotals } from "@/src/lib/glow/ledger";
import { formatMoney } from "@/src/lib/glow/money";
import { Money } from "./Money";

export type StatTilesProps = {
  /** The viewer's paid / share / sent / received / net (`useGlowData().totals[viewerId]`). */
  totals: MemberTotals;
  currency: string;
};

// Three across when the longest amount fits its tile, otherwise one per line with
// the amount on the right. `--need` is the width at which all three fit, and
// `100cqw` is the width there is. Multiplying the difference by 999 turns it into
// "as wide as possible" or "zero", so the tiles and labels all switch together.
const list =
  "m-0 flex flex-wrap gap-1.5 [--need:var(--need-phone)] sm:gap-2 sm:[--need:var(--need-wide)]";
const tile =
  "flex min-w-0 flex-[1_1_calc((var(--need)-100cqw)*999)] flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-tile bg-on-glow-tile p-2.5 sm:rounded-chip sm:px-4 sm:py-3.5";
const label =
  "flex-[1_1_calc((100cqw-var(--need))*999)] text-[length:var(--text-small)] sm:text-[length:var(--text-meta)]";
const value =
  "m-0 text-[length:17px] font-bold tabular-nums sm:text-[length:22px] sm:font-extrabold";

/** The width three tiles need: each amount's characters, plus padding, plus two gaps. */
function widthNeeded(phone: number, wide: number): CSSProperties {
  return {
    "--need-phone": `${3 * (phone * 10.2 + 20) + 12}px`,
    "--need-wide": `${3 * (wide * 14 + 32) + 16}px`
  } as CSSProperties;
}

/**
 * Three tiles on the gradient: You paid, Your share (negative), Paid back
 * (negative), which add up to the hero amount. If the viewer has sent more than
 * they received, the third tile reads "You've paid back" with a positive amount,
 * so the sum still holds (docs/05 "Net balance").
 */
export function StatTiles({ totals, currency }: StatTilesProps) {
  const t = statTiles(totals);
  const signed = t.paymentsKind === "youPaidBack";
  const longest = (bare: boolean) =>
    Math.max(
      formatMoney(t.paidCents, { currency, bare }).length,
      formatMoney(t.shareCents, { currency, bare }).length,
      formatMoney(t.paymentsCents, { currency, signed, bare }).length
    );
  // The hero amount above names the currency, so a phone's tiles leave it out.
  const amount = (cents: number, sign = false) => (
    <>
      <span className="sm:hidden">
        <Money cents={cents} currency={currency} signed={sign} bare />
      </span>
      <span className="max-sm:hidden">
        <Money cents={cents} currency={currency} signed={sign} />
      </span>
    </>
  );
  return (
    <div className="@container">
      <dl className={list} style={widthNeeded(longest(true), longest(false))}>
        <div className={tile}>
          <dt className={label}>You paid</dt>
          <dd className={value}>
            {amount(t.paidCents)}
          </dd>
        </div>
        <div className={tile}>
          <dt className={label}>Your share</dt>
          <dd className={value}>
            {amount(t.shareCents)}
          </dd>
        </div>
        <div className={tile}>
          <dt className={label}>
            {signed ? (
              "You've paid back"
            ) : (
              <>
                <span className="sm:hidden">Paid back</span>
                <span className="max-sm:hidden">Already paid back to you</span>
              </>
            )}
          </dt>
          <dd className={value}>
            {amount(t.paymentsCents, signed)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
