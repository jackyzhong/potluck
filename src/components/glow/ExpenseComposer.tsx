"use client";

// The expense composer: add and edit, all four split modes (T13, T14). Boards
// 09/10 (add, Equally), 11/12 (Exact), 13/14 (Percent), 17/18 (phone sheet);
// docs/01 "Add expense", docs/03 `ExpenseComposer`, docs/04 "Composer behaviour".
//
// Anatomy, top to bottom: the gradient card (description, amount, currency) ·
// "Paid by [●] on [date]" · split-mode tabs · the Equally body · status strip ·
// actions. The panel title row above it comes from `PanelHeader`.
//
// The maths is T03's, reached through `src/lib/glow/composerSplit.ts`:
// `splitAmounts` (Equally, Percent, Shares) for the cents, `composerImpact` for
// the viewer's line, `checkSplit` for validity. Nothing here divides money.
// Saving goes through `saveExpense` with the split mode, and `weight` for
// Percent and Shares. Edit reopens the stored mode with its stored numbers
// (D13); a row from before modes were stored opens in Exact.
//
// The amount and the split are in the currency the expense was paid in. When
// that isn't the group's home currency, `ConversionField` shows what the total
// counts as, and the viewer's line is worked out from that converted total.

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent
} from "react";
import { useGroupRefresh } from "@/src/components/offline/GroupRefresh";
import { deleteExpense, restoreExpense, saveExpense } from "@/src/app/g/[slug]/actions";
import { addEntry } from "@/src/lib/offline/outbox";
import { useOffline } from "@/src/lib/offline/connection";
import { useNewEntryId } from "@/src/components/offline/useNewEntryId";
import { currencyDecimals } from "@/src/lib/currencies";
import {
  blankExactIds,
  blankRowFill,
  blankRowsLabel,
  checkSplit,
  composerImpact,
  conversionKind,
  convertCents,
  createdAtFor,
  dayString,
  emptyForm,
  equalSplitExtraCentMembers,
  formatMoney,
  formCents,
  formToSplits,
  homeShares,
  inferSplitMode,
  joinNames,
  keptBaseCents,
  filterAmountInput,
  parseAmountCents,
  refitExact,
  reopenSplit,
  restrictForm,
  rowsShowSave,
  seedForMode,
  smallestUnit,
  splitTotals,
  conversionInHome,
  groupRate,
  groupRateDate,
  isGroupCurrency,
  undoSnapshot,
  type ConversionChoice,
  type SaveSnapshot,
  type SplitCheckInput,
  type SplitForm,
  type SplitMode
} from "@/src/lib/glow";
import { pickableMembers } from "@/src/lib/members";
import { Avatar } from "./Avatar";
import { Button } from "./Button";
import { ConfirmStrip } from "./ConfirmStrip";
import { ConversionField } from "./ConversionField";
import { CopyForAi } from "./CopyForAi";
import { CurrencyPicker } from "./CurrencyPicker";
import { CheckIcon } from "./icons";
import { Money } from "./Money";
import { DatePill, PILL_OPTION_CLASS, PillPopover } from "./PillPopover";
import { SegmentedControl } from "./SegmentedControl";
import { StatusStrip } from "./StatusStrip";
import { clearComposerPrefill, peekComposerPrefill } from "./composerPrefill";
import { answerDiscard, registerUndoDelete, runUndo, usePanelDirty, usePanelSession } from "./panelStore";
import { ExactBody, PercentBody, SharesBody, type SplitRow } from "./SplitBodies";
import { useToast } from "./ToastProvider";
import { usePanelNav } from "./usePanel";
import { useIsPhone } from "./useIsPhone";
import { useRateQuote, type RateQuote } from "./useRateQuote";
import { useGlowData, useViewer } from "./ViewerProvider";

const DESCRIPTION_MAX = 50;
const SAVE_FAILED = "Couldn't save that. Check your connection and try again.";

type Mode = SplitMode;
const MODES = [
  { value: "equal", label: "Equally" },
  { value: "exact", label: "Exact" },
  { value: "percent", label: "Percent" },
  { value: "shares", label: "Shares" }
] as const satisfies readonly { value: Mode; label: string }[];

// ---------- the composer ----------

const WAIT_FOR_ROWS_MS = 5000;

/**
 * `editId` set: edit that expense, reopened in the mode it was saved in.
 * Left out: a new expense (possibly prefilled by Duplicate).
 */
export function ExpenseComposer({ editId }: { editId?: string }) {
  const refresh = useGroupRefresh();
  const nav = usePanelNav();
  const isPhone = useIsPhone();
  const toast = useToast();
  const { pending } = usePanelSession();
  const { ledgerId, data, stored, groupCurrency, slots } = useGlowData();
  // Taken once: if someone changes the group's currency while this is open, what
  // is on screen stays in the old one, and is saved as such (`homeCurrency` below).
  const [group] = useState(groupCurrency);
  const homeCurrency = group.home;
  const { viewerId, pickable, members } = useViewer();
  const editing = editId !== undefined;

  // Edit works from a snapshot of the stored rows, taken once: the form must not
  // change under the person's hands when a refresh brings new data. `counted` is
  // the same expense in the home currency, for how the edit moves a balance.
  const [original] = useState(() => {
    if (!editId) return null;
    const expense = stored.expenses.find((e) => e.id === editId);
    const counted = data.expenses.find((e) => e.id === editId);
    if (!expense || !counted) return null;
    return {
      expense,
      splits: stored.splits.filter((s) => s.expense_id === editId),
      day: dayString(new Date(expense.created_at)),
      conversion: conversionInHome(expense, group),
      counted: { totalCents: counted.amount_cents, splits: data.splits.filter((s) => s.expense_id === editId) }
    };
  });

  // A Duplicate (T12) or AI link leaves a prefill for exactly one opening. Read
  // it for the first render; clear it after mount (an effect, so React's dev
  // double render can't use it up before the real one).
  const [prefill] = useState(() => (editing ? null : peekComposerPrefill()));
  useEffect(() => {
    if (prefill) clearComposerPrefill(prefill);
  }, [prefill]);

  const [description, setDescription] = useState(original?.expense.description ?? prefill?.description ?? "");
  const [currency, setCurrency] = useState(
    original?.expense.original_currency ?? prefill?.currency ?? homeCurrency
  );
  const decimals = currencyDecimals(currency);
  const [amountText, setAmountText] = useState(() => {
    const cents = original?.expense.amount_cents ?? prefill?.amountCents;
    return cents === undefined || cents === null ? "" : (cents / 10 ** decimals).toFixed(decimals);
  });
  // The payer is the viewer until someone picks another (the viewer may only
  // be known after the first render, so it isn't copied into state).
  const [chosenPayer, setChosenPayer] = useState<string | null>(
    original?.expense.payer_id ?? prefill?.payerId ?? null
  );
  const payerId = chosenPayer ?? viewerId;
  const [date, setDate] = useState(() => original?.day ?? prefill?.date ?? dayString(new Date()));
  const [prefillProblems, setPrefillProblems] = useState<string[]>(() => prefill?.problems ?? []);
  // The home-currency total, once someone types it over the published rate.
  const [typedBase, setTypedBase] = useState<string | null>(null);
  // Editing: drop the rate this expense was saved with and look one up.
  const [wantsPublished, setWantsPublished] = useState(false);

  // Who gets a row: everyone in the group, plus anyone archived who is already
  // on the expense being edited (so saving doesn't silently drop them).
  const rowMembers = useMemo(
    () =>
      editing && original
        ? pickableMembers(members, [original.expense.payer_id, ...original.splits.map((s) => s.user_id)])
        : pickable,
    [editing, original, members, pickable]
  );
  const rowIds = useMemo(() => rowMembers.map((m) => m.id), [rowMembers]);

  const [form, setForm] = useState<SplitForm>(() => {
    const stored = original
      ? {
          mode: original.expense.split_mode,
          rows: original.splits.map((s) => ({ userId: s.user_id, amountCents: s.amount_cents, weight: s.weight }))
        }
      : prefill?.splits
        ? { mode: prefill.splitMode, rows: prefill.splits }
        : null;
    if (stored) {
      const shareMap: Record<string, number> = {};
      for (const r of stored.rows) shareMap[r.userId] = (shareMap[r.userId] ?? 0) + r.amountCents;
      const inferredMode = inferSplitMode(
        stored.mode,
        shareMap,
        stored.rows.reduce((sum, r) => sum + r.amountCents, 0)
      );
      const reopened = restrictForm(reopenSplit(inferredMode, stored.rows, decimals), rowIds);
      if (reopened.mode !== "equal" || reopened.included.length > 0) return reopened;
    }
    const fresh = emptyForm(rowIds);
    if (prefill) {
      const wanted = new Set(prefill.participantIds);
      const kept = rowIds.filter((id) => wanted.has(id));
      if (kept.length > 0) fresh.included = kept;
    }
    return fresh;
  });
  // Which tabs hold the person's own numbers. A tab that doesn't is filled from
  // the tab they leave when they switch to it (docs/03).
  const [touched, setTouched] = useState<Record<Mode, boolean>>(() => ({
    equal: false,
    exact: false,
    percent: false,
    shares: false,
    [form.mode]: true
  }));
  const mode = form.mode;

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which version this edit replaces. Moves on only after the person has been
  // told that someone else changed the expense (saveExpense).
  const [version, setVersion] = useState(original?.expense.version);
  const [saved, setSaved] = useState<{ id: string; waiting: boolean; snapshot: SaveSnapshot } | null>(null);
  const newId = useNewEntryId();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const discardWrapRef = useRef<HTMLDivElement>(null);
  const confirmedOnce = useRef(false);
  const tabsId = useId();

  // Unsaved input: add asks once something is typed; edit asks once anything
  // differs from what was opened.
  const signature = JSON.stringify([
    description,
    amountText,
    currency,
    chosenPayer,
    date,
    form,
    typedBase,
    wantsPublished
  ]);
  const [openedSignature] = useState(signature);
  const dirty = editing ? signature !== openedSignature : description.trim() !== "" || amountText.trim() !== "";
  // Deleted by someone else while this form was open. It stays until it's closed.
  const gone = original !== null && !deleting && !saved && !data.expenses.some((e) => e.id === editId);
  usePanelDirty((dirty || gone) && !deleted && !saved, editId);

  // Return focus to Delete if ConfirmStrip is dismissed.
  useEffect(() => {
    if (confirming) {
      confirmedOnce.current = true;
    } else if (confirmedOnce.current) {
      deleteRef.current?.focus();
    }
  }, [confirming]);

  // Move focus onto the safe "Keep editing" button when Discard appears inline.
  useEffect(() => {
    if (!pending) return;
    discardWrapRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [pending]);

  // ----- numbers (all from T03, through composerSplit) -----
  const memberOrder = data.memberOrder;
  const parsedAmount = parseAmountCents(amountText, decimals);
  const total = parsedAmount !== null && parsedAmount > 0 ? parsedAmount : null;
  const hasAmount = total !== null;
  const totals = useMemo(() => splitTotals(form, decimals), [form, decimals]);
  const cents = useMemo(
    () => (total === null ? {} : formCents(total, form, decimals, memberOrder)),
    [total, form, decimals, memberOrder]
  );
  const extraCentIds = useMemo(
    () => (total !== null && mode === "equal" ? equalSplitExtraCentMembers(total, form.included, memberOrder) : []),
    [total, mode, form.included, memberOrder]
  );
  const format = (c: number) => formatMoney(c, { currency });

  // ----- what a foreign expense counts as -----
  const conversion = conversionKind({
    currency,
    homeCurrency,
    day: date,
    typed: typedBase,
    wantsPublished,
    stored: original && {
      currency: original.expense.original_currency,
      day: original.day,
      conversion: original.conversion
    }
  });
  const offline = useOffline();
  const { quote: published, retry } = useRateQuote({
    from: currency,
    to: homeCurrency,
    day: date,
    // A typed total is checked against the published rate, so it wants one too.
    wanted: conversion === "published" || conversion === "typed"
  });
  // No connection to look a rate up with: go by the last one this group used.
  // The server looks up the real one when the expense is sent.
  const lastRate = useMemo(() => {
    const last = stored.expenses.find(
      (e) =>
        e.original_currency === currency &&
        (e.base_currency ?? group.first) === homeCurrency &&
        e.rate_source === "published" &&
        e.exchange_rate
    );
    if (last) {
      return { rate: Number(last.exchange_rate), date: last.rate_date ?? dayString(new Date(last.created_at)) };
    }
    if (currency === homeCurrency || !isGroupCurrency(group, currency)) return null;
    // One the group used as home itself.
    return {
      rate: groupRate(group, currency, homeCurrency),
      date: groupRateDate(group, currency, homeCurrency) ?? dayString(new Date())
    };
  }, [stored.expenses, currency, group, homeCurrency]);
  const quote: RateQuote =
    !editing && offline && published.status !== "ready" && lastRate
      ? { status: "ready", ...lastRate, estimate: true }
      : published;
  const baseCents = ((): number | null => {
    if (total === null) return null;
    switch (conversion) {
      case "none":
        return total;
      case "typed":
        return parseAmountCents(typedBase ?? "", currencyDecimals(homeCurrency));
      case "keep":
        return original
          ? keptBaseCents(original.conversion, original.expense.amount_cents, total, currency, homeCurrency)
          : null;
      case "published":
        return quote.status === "ready" ? convertCents(total, quote.rate, currency, homeCurrency) : null;
    }
  })();
  const conversionBlocked: string | null =
    conversion === "none" || total === null
      ? null
      : conversion === "published" && quote.status === "loading"
        ? "Getting the rate…"
        : baseCents === null || (conversion === "typed" && baseCents === 0)
          ? `Enter the total in ${homeCurrency}`
          : baseCents === 0
            ? `Less than ${formatMoney(1, { currency: homeCurrency })}`
            : null;
  // Everyone's part of the converted total, as it will count in the balances.
  const homeCents = useMemo(
    () => (baseCents === null ? {} : homeShares(baseCents, cents, memberOrder)),
    [baseCents, cents, memberOrder]
  );

  function changeCurrency(code: string) {
    if (code === currency) return;
    const digits = currencyDecimals(code);
    setCurrency(code);
    // A converted total belongs to the currency it was typed for.
    setTypedBase(null);
    setWantsPublished(false);
    if (digits < decimals) {
      setAmountText((text) => filterAmountInput(text, digits));
      setForm((cur) => refitExact(cur, digits));
    }
  }
  // The home currency, then the ones this group already uses, newest first.
  const firstCurrencies = [homeCurrency, ...stored.expenses.map((e) => e.original_currency)];

  const splitInput: SplitCheckInput =
    mode === "equal"
      ? { mode, includedCount: form.included.length }
      : mode === "exact"
        ? { mode, sumCents: totals.exactSum }
        : mode === "percent"
          ? { mode, sumHundredths: totals.percentSum }
          : { mode, totalShares: totals.shareTotal };
  const check = checkSplit({ amountCents: total, split: splitInput, format });
  const impact =
    check.strip?.detail?.kind === "impact" && baseCents !== null && viewerId && payerId
      ? composerImpact({ viewerId, payerId, amountCents: baseCents, shares: homeCents })
      : null;

  const nameOf = (id: string, lower = false) => {
    if (id === viewerId) return lower ? "you" : "You";
    return members.find((m) => m.id === id)?.name ?? "";
  };
  const avatarOf = (id: string, size: 32 | 28 = 32) => {
    const name = nameOf(id);
    return id === viewerId ? (
      <Avatar name={name} variant="you" size={size} />
    ) : (
      <Avatar name={name} slot={slots.get(id)} id={id} size={size} />
    );
  };
  const rows: SplitRow[] = rowMembers.map((m) => ({
    id: m.id,
    name: nameOf(m.id),
    possessive: m.id === viewerId ? "Your" : `${nameOf(m.id)}'s`,
    avatar: avatarOf(m.id)
  }));

  // ----- can it be saved? The reason is the Save button's label (docs/04) -----
  const blockedReason: string | null = gone
    ? "Expense deleted"
    : !hasAmount
      ? check.blockedLabel
      : !payerId
        ? "Choose who paid"
        : (check.blockedLabel ?? conversionBlocked);
  const blocked = blockedReason !== null;
  const cleanEdit = editing && !dirty;
  const submitDisabled = blocked || saving || confirming || cleanEdit;

  // ----- changing numbers -----
  function changeMode(next: Mode) {
    if (next === mode) return;
    setForm((cur) => {
      const seeded =
        next !== "equal" && !touched[next]
          ? seedForMode(next, cur, { totalCents: total, decimals, memberOrder, everyoneIds: rowIds })
          : {};
      return { ...cur, ...seeded, mode: next };
    });
  }
  const touch = (m: Mode) => setTouched((t) => (t[m] ? t : { ...t, [m]: true }));
  const setExactText = (id: string, text: string) => {
    touch("exact");
    setForm((cur) => ({ ...cur, exact: { ...cur.exact, [id]: text } }));
  };
  const setPercentText = (id: string, text: string) => {
    touch("percent");
    setForm((cur) => ({ ...cur, percent: { ...cur.percent, [id]: text } }));
  };
  const setShareCount = (id: string, n: number) => {
    touch("shares");
    setForm((cur) => ({ ...cur, shares: { ...cur.shares, [id]: n } }));
  };
  const toggleIncluded = (id: string) => {
    touch("equal");
    setForm((cur) => ({
      ...cur,
      included: cur.included.includes(id) ? cur.included.filter((x) => x !== id) : [...cur.included, id]
    }));
  };

  // Exact's helper: what's left, shared across the rows with nothing typed.
  const blankIds = mode === "exact" ? blankExactIds(form, rowIds) : [];
  const remaining = total === null ? 0 : total - totals.exactSum;
  const showFill = mode === "exact" && remaining > 0 && blankIds.length > 0;
  function fillBlankRows() {
    const fill = blankRowFill(remaining, blankIds, memberOrder);
    touch("exact");
    setForm((cur) => ({
      ...cur,
      exact: {
        ...cur.exact,
        ...Object.fromEntries(Object.entries(fill).map(([id, c]) => [id, (c / 10 ** decimals).toFixed(decimals)]))
      }
    }));
    // The helper disappears once the rows are full; keep focus somewhere real.
    saveRef.current?.focus();
  }

  async function save(addAnother: boolean) {
    if (submitDisabled || total === null || baseCents === null || !payerId) return;
    // An edit that keeps its day keeps its exact time too, so the row doesn't
    // jump in the ledger. A new day is written per D7.
    const unchangedDay = original && date === original.day;
    const createdAt = unchangedDay ? original.expense.created_at : createdAtFor(date, new Date());
    if (!createdAt) {
      setError("Pick a valid date.");
      return;
    }
    const splits = formToSplits(total, form, decimals, memberOrder);
    const trimmed = description.trim() === "" ? null : description;
    const choice: ConversionChoice | null =
      conversion === "none"
        ? null
        : conversion === "typed"
          ? { kind: "manual", baseCents }
          : conversion === "keep"
            ? { kind: "keep" }
            : { kind: "published", day: date };
    setSaving(true);
    setError(null);
    try {
      const input = {
        payerId,
        description: trimmed,
        amountCents: total,
        currency,
        conversion: choice,
        homeCurrency,
        createdAt,
        splitMode: mode,
        // "Added by" names whoever first added it; the database ignores this on edit.
        createdBy: editing ? null : viewerId,
        splits
      };
      // createdAt holds the time of this press, so the day stands in for it.
      const id = editId ?? newId.idFor({ ...input, createdAt: date });
      let waiting = false;
      let storedBase: number | null;
      if (editing) {
        const result = await saveExpense(ledgerId, id, input, version);
        if (!result.ok) {
          setError(result.error);
          if (result.currentVersion !== undefined) setVersion(result.currentVersion);
          setSaving(false);
          return;
        }
        storedBase = result.data.baseCents;
      } else {
        const result = await addEntry({
          kind: "expense",
          id,
          ledgerId,
          input,
          baseCents: choice === null ? null : baseCents
        });
        if (!result.ok) {
          setError(result.error);
          setSaving(false);
          return;
        }
        newId.done();
        waiting = result.waiting;
        storedBase = result.baseCents;
      }
      if (editing) refresh(); // a new one is drawn already, and GroupView loads the rows
      if (addAnother) {
        // Keep payer, date, mode and participants; start the next one. Exact
        // amounts belonged to the last total, so they go; percentages and
        // shares still mean something.
        setDescription("");
        setAmountText("");
        setTypedBase(null);
        setPrefillProblems([]);
        setForm((cur) => ({ ...cur, exact: {} }));
        setTouched((t) => ({ ...t, exact: false }));
        setSaving(false);
        nav.dispatch({ type: "saved", id, another: true, waiting });
        amountRef.current?.focus();
      } else {
        // Wait for the refreshed rows to show the change before the panel
        // switches to details, or the URL rewrite would race the refresh and
        // Next would drop it (see the effect below).
        setSaved({
          id,
          waiting,
          snapshot: {
            amountCents: total,
            currency,
            baseCents: storedBase,
            payerId,
            description: trimmed,
            splitMode: mode,
            day: date,
            splits
          }
        });
      }
    } catch {
      setError(SAVE_FAILED);
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!saved) return;
    const arrived = editing
      ? rowsShowSave(
          stored.expenses.find((e) => e.id === saved.id),
          stored.splits.filter((s) => s.expense_id === saved.id),
          saved.snapshot,
          (iso) => dayString(new Date(iso))
        )
      : stored.expenses.some((e) => e.id === saved.id);
    if (arrived) {
      nav.dispatch({ type: "saved", id: saved.id, waiting: saved.waiting });
      return;
    }
    // The refresh never showed it (someone else changed it, or the network
    // dropped). Move on rather than leave the form spinning.
    const timer = setTimeout(() => nav.dispatch({ type: "saved", id: saved.id }), WAIT_FOR_ROWS_MS);
    return () => clearTimeout(timer);
  }, [saved, editing, stored, nav]);

  async function remove() {
    if (!editId || deleting || !original) return;
    setDeleting(true);
    setError(null);
    const snapshot = undoSnapshot(original.expense, original.splits);
    try {
      const result = await deleteExpense(ledgerId, editId);
      if (!result.ok) {
        setError(result.error);
        setDeleting(false);
        return;
      }
      registerUndoDelete(editId, () =>
        runUndo(toast, () => restoreExpense(ledgerId, editId, snapshot), refresh)
      );
      // The panel empties once the refreshed rows no longer have it (effect below).
      setDeleted(true);
      refresh();
    } catch {
      setError("Couldn't delete this expense. Check your connection and try again.");
      setDeleting(false);
    }
  }

  useEffect(() => {
    if (!deleted) return;
    if (!data.expenses.some((e) => e.id === editId)) {
      nav.dispatch({ type: "deleted" });
      return;
    }
    const timer = setTimeout(() => nav.dispatch({ type: "deleted" }), WAIT_FOR_ROWS_MS);
    return () => clearTimeout(timer);
  }, [deleted, editId, data.expenses, nav]);

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void save(false);
    }
  }

  // The expense can vanish from under an edit (deleted elsewhere); nothing to edit.
  if (editing && !original) return null;

  // ----- the pieces -----
  const payerOptions = members.filter((m) => !m.archived_at || m.id === chosenPayer);
  const viewerFirst = [...payerOptions].sort(
    (a, b) => Number(b.id === viewerId) - Number(a.id === viewerId)
  );
  const allIncluded = rowIds.every((id) => form.included.includes(id));

  const originalSignedImpact = (() => {
    if (!editing || !original || !viewerId) return null;
    const origShare = original.counted.splits.reduce(
      (sum, s) => (s.user_id === viewerId ? sum + s.amount_cents : sum),
      0
    );
    return (original.expense.payer_id === viewerId ? original.counted.totalCents : 0) - origShare;
  })();

  const stripDetail = (() => {
    if (check.strip?.detail?.kind === "text") return check.strip.detail.text;
    if (check.strip?.detail?.kind !== "impact" || !viewerId) return null;

    if (editing && originalSignedImpact !== null && baseCents !== null && payerId) {
      const draftSignedImpact = (payerId === viewerId ? baseCents : 0) - (homeCents[viewerId] ?? 0);
      const delta = draftSignedImpact - originalSignedImpact;
      if (delta === 0) return "This doesn't change your balance";
      if (delta > 0) {
        return originalSignedImpact < 0 && draftSignedImpact <= 0 ? (
          <>
            You&apos;ll owe <Money cents={delta} currency={homeCurrency} className="font-bold" /> less
          </>
        ) : (
          <>
            You&apos;ll be owed <Money cents={delta} currency={homeCurrency} className="font-bold" /> more
          </>
        );
      }
      return originalSignedImpact > 0 && draftSignedImpact >= 0 ? (
        <>
          You&apos;ll be owed <Money cents={-delta} currency={homeCurrency} className="font-bold" /> less
        </>
      ) : (
        <>
          You&apos;ll owe <Money cents={-delta} currency={homeCurrency} className="font-bold" /> more
        </>
      );
    }

    if (impact === null) return null;
    if (impact.kind === "none") return "This doesn't change your balance";
    return (
      <>
        You&apos;ll {impact.kind === "owed" ? "be owed" : "owe"}{" "}
        <Money cents={Math.abs(impact.cents)} currency={homeCurrency} className="font-bold" /> more
      </>
    );
  })();

  const deleteBody =
    originalSignedImpact !== null && originalSignedImpact > 0 ? (
      <>
        It&apos;ll be removed for everyone, and you&apos;ll be owed{" "}
        <strong className="tabular-nums">{formatMoney(originalSignedImpact, { currency: homeCurrency })}</strong> less.
      </>
    ) : originalSignedImpact !== null && originalSignedImpact < 0 ? (
      <>
        It&apos;ll be removed for everyone, and you&apos;ll owe{" "}
        <strong className="tabular-nums">{formatMoney(-originalSignedImpact, { currency: homeCurrency })}</strong> less.
      </>
    ) : (
      "It'll be removed for everyone."
    );

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3.5"
    >
      {prefillProblems.length > 0 ? (
        <div
          role="status"
          className="flex flex-col gap-1 rounded-tile bg-negative-soft px-3.5 py-2.5 text-[length:var(--text-meta)] leading-[1.35] text-text"
        >
          <span className="font-bold text-negative">Some details from the link were skipped</span>
          {prefillProblems.length === 1 ? (
            <p className="m-0">{prefillProblems[0]}</p>
          ) : (
            <ul className="m-0 list-disc pl-4">
              {prefillProblems.map((problem, i) => (
                <li key={i}>{problem}</li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {/* The gradient card */}
      <div className="flex flex-col gap-2.5 rounded-card p-4 text-on-glow [background:var(--gradient-glow-compact)]">
        <label className="flex flex-col gap-1">
          <span className="flex justify-between text-[length:var(--text-meta)] font-semibold">
            <span>What was it for?</span>
            <span aria-hidden="true" className="tabular-nums">
              {description.length}/{DESCRIPTION_MAX}
            </span>
          </span>
          <input
            type="text"
            maxLength={DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="box-border h-10 rounded-input border-0 bg-on-glow-input max-sm:h-11 px-3 font-semibold text-on-glow focus-visible:outline-2 focus-visible:outline-on-glow"
          />
        </label>
        <div className="flex items-end gap-2.5">
          <label className="flex min-w-0 flex-[1_1_0] flex-col gap-0.5">
            <span className="text-[length:var(--text-meta)] font-semibold">Amount</span>
            <input
              ref={amountRef}
              data-autofocus
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder={(0).toFixed(decimals)}
              value={amountText}
              onChange={(e) => setAmountText(filterAmountInput(e.target.value, decimals))}
              className="box-border h-14 w-full min-w-0 rounded-input border-0 bg-transparent p-0 text-[length:var(--text-amount-input)] font-extrabold tracking-[-0.03em] text-on-glow tabular-nums placeholder:text-on-glow/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-glow"
            />
          </label>
          <CurrencyPicker
            label="Currency"
            value={currency}
            onChange={changeCurrency}
            first={firstCurrencies}
            align="right"
            triggerClassName="h-11 gap-1.5 rounded-pill bg-on-glow-input px-3.5 text-on-glow"
          />
        </div>
        {conversion === "none" ? null : (
          <ConversionField
            kind={conversion}
            currency={currency}
            homeCurrency={homeCurrency}
            totalCents={total}
            baseCents={baseCents}
            typed={typedBase}
            stored={original?.conversion ?? null}
            quote={quote}
            day={date}
            today={dayString(new Date())}
            onType={setTypedBase}
            onUsePublished={() => {
              setTypedBase(null);
              setWantsPublished(true);
            }}
            onRetry={() => {
              // Back to the published rate, unless they have typed a total already.
              if (typedBase?.trim() === "") setTypedBase(null);
              retry();
            }}
          />
        )}
      </div>

      {/* Paid by [member] on [date] */}
      <div className="flex flex-wrap items-center gap-2 font-semibold">
        <span>Paid by</span>
        <PillPopover
          ariaLabel={`Paid by: ${payerId ? nameOf(payerId) : "choose someone"}`}
          menuLabel="Paid by"
          menuRole="listbox"
          triggerClassName={`h-11 gap-2 rounded-pill bg-surface-muted-2 pr-3 text-text ${payerId ? "pl-1.5" : "pl-4"}`}
          trigger={
            payerId ? (
              <>
                {avatarOf(payerId)}
                {nameOf(payerId)}
              </>
            ) : (
              "Choose"
            )
          }
        >
          {(close) =>
            viewerFirst.map((m) => (
              <button
                key={m.id}
                type="button"
                role="option"
                data-nav
                aria-selected={m.id === payerId}
                onClick={() => {
                  setChosenPayer(m.id);
                  close();
                }}
                className={PILL_OPTION_CLASS}
              >
                {avatarOf(m.id)}
                {nameOf(m.id)}
              </button>
            ))
          }
        </PillPopover>
        <span>on</span>
        <DatePill value={date} onChange={setDate} />
      </div>

      <SegmentedControl
        variant="split"
        aria-label="How to split"
        id={tabsId}
        options={MODES}
        value={mode}
        onChange={changeMode}
      />

      {/* Mode body */}
      <div
        role="tabpanel"
        id={`${tabsId}-panel-${mode}`}
        aria-labelledby={`${tabsId}-tab-${mode}`}
        className="flex flex-col"
      >
        {mode === "equal" ? (
          <>
            <div className="flex min-h-11 items-center justify-between text-[length:var(--text-meta)]">
              <span className="text-text-muted">
                {form.included.length} of {rowIds.length} people included
              </span>
              {allIncluded ? null : (
                <Button
                  variant="text"
                  tone="positive"
                  onClick={() => {
                    touch("equal");
                    setForm((cur) => ({ ...cur, included: [...rowIds] }));
                  }}
                  className="px-1"
                >
                  Include everyone
                </Button>
              )}
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {rowMembers.map((m) => {
                const on = form.included.includes(m.id);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => toggleIncluded(m.id)}
                      className="grid min-h-11 w-full cursor-pointer grid-cols-[22px_32px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-input border-0 bg-transparent py-1 text-left text-[length:var(--text-body)] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <span
                        aria-hidden="true"
                        className={`box-border flex size-[22px] items-center justify-center rounded-check ${on ? "bg-accent text-white" : "border-2 border-solid border-text-muted"}`}
                      >
                        {on ? <CheckIcon size={14} /> : null}
                      </span>
                      {avatarOf(m.id)}
                      <span className={`font-semibold ${on ? "" : "text-text-muted"}`}>{nameOf(m.id)}</span>
                      {on ? (
                        <Money cents={cents[m.id] ?? 0} currency={currency} className="font-bold" />
                      ) : (
                        <span className="text-[length:var(--text-meta)] text-text-muted">not included</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            {extraCentIds.length > 0 && total !== null ? (
              <p className="m-0 mt-1 text-[length:var(--text-meta)] text-text-muted">
                <Money cents={total} currency={currency} /> doesn&apos;t divide evenly by {form.included.length},
                so{" "}
                {extraCentIds.length === 1
                  ? `${nameOf(extraCentIds[0], true)} ${extraCentIds[0] === viewerId ? "take" : "takes"} an extra ${smallestUnit(currency)}.`
                  : `${joinNames(extraCentIds.map((id) => nameOf(id, true)))} each take an extra ${smallestUnit(currency)}.`}
              </p>
            ) : null}
          </>
        ) : mode === "exact" ? (
          <ExactBody rows={rows} values={form.exact} decimals={decimals} currency={currency} onChange={setExactText} />
        ) : mode === "percent" ? (
          <PercentBody rows={rows} values={form.percent} cents={cents} currency={currency} onChange={setPercentText} />
        ) : (
          <SharesBody
            rows={rows}
            values={form.shares}
            cents={cents}
            totalCents={total}
            decimals={decimals}
            currency={currency}
            memberOrder={memberOrder}
            viewerId={viewerId}
            nameOf={nameOf}
            onChange={setShareCount}
            onOneEach={() => {
              touch("shares");
              setForm((cur) => ({ ...cur, shares: Object.fromEntries(rowIds.map((id) => [id, 1])) }));
            }}
          />
        )}
      </div>

      {/* Status strip: hidden until there's an amount (docs/04). The live region
          is always mounted (a region that appears together with its text is
          often not announced), and while empty the negative margin cancels
          the form's gap so it takes no room. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="empty:-mt-3.5">
        {check.strip ? (
          <StatusStrip live={false} tone={check.strip.tone} message={check.strip.message} detail={stripDetail} />
        ) : null}
      </div>

      {showFill ? (
        <Button variant="soft" inPanel size={44} onClick={fillBlankRows}>
          {blankRowsLabel(format(remaining), blankIds.length)}
        </Button>
      ) : null}

      {gone || error ? (
        <p
          role="alert"
          className="m-0 rounded-tile bg-negative-soft px-3.5 py-2.5 text-[length:var(--text-meta)] font-semibold text-negative"
        >
          {gone
            ? "This expense was deleted, so your changes can't be saved. Copy anything you need, then close this."
            : error}
        </p>
      ) : null}

      {pending ? (
        <div ref={discardWrapRef}>
          <ConfirmStrip
            title={pending.title}
            body={editing ? "Your changes won't be saved." : "What you've entered won't be saved."}
            cancelLabel="Keep editing"
            confirmLabel="Discard"
            onCancel={() => answerDiscard(false)}
            onConfirm={() => answerDiscard(true)}
          />
        </div>
      ) : confirming && !gone ? (
        <ConfirmStrip
          title="Delete this expense?"
          body={deleteBody}
          cancelLabel="Cancel"
          confirmLabel="Delete expense"
          confirmBusyLabel="Deleting…"
          busy={deleting}
          onCancel={() => {
            setConfirming(false);
            setError(null);
          }}
          onConfirm={() => void remove()}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          {gone ? null : editing ? (
            <Button
              ref={deleteRef}
              size={48}
              variant="text"
              tone="negative"
              onClick={() => setConfirming(true)}
            >
              Delete
            </Button>
          ) : (
            <Button
              variant="soft"
              inPanel
              size={48}
              disabled={blocked || saving}
              onClick={() => void save(true)}
              className="flex-[1_1_150px] whitespace-nowrap"
            >
              Save and add another
            </Button>
          )}
          <Button
            ref={saveRef}
            type="submit"
            size={48}
            disabled={submitDisabled}
            kbd={isPhone || submitDisabled ? undefined : "⌘↵"}
            className="flex-[1_1_150px]"
          >
            {saving ? "Saving…" : (blockedReason ?? (cleanEdit ? "No changes yet" : editing ? "Save changes" : "Save expense"))}
          </Button>
        </div>
      )}

      {editing ? null : <CopyForAi />}
    </form>
  );
}

