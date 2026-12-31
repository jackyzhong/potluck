// The outbox: what was added on this device that the group's rows don't have yet.
//
// addEntry() is how every new expense and payment is saved. An entry goes into
// the browser's database first, so that closing Potluck at any point can't lose
// it, and is then sent. It leaves the database when
//
//   the server has it, and so does this device's copy of the group, or
//   the person takes it back.
//
// sendWaiting() works through them in order whenever there might be a
// connection. The browser can't send while Potluck is closed: Safari has no way
// to do that.

import { useSyncExternalStore } from "react";
import type { LedgerBundle } from "@/src/lib/server/ledgers";
import { isOffline, reportReached } from "./connection";
import { transact } from "./db";
import { saveGroup } from "./savedGroups";
import { readAnswer, settled, type NewEntry, type SendResult, type WaitingEntry } from "./waiting";

/** How long to wait for an answer before leaving the entry for later. */
const SEND_TIMEOUT_MS = 8000;
const RETRY_MS = 15_000;

// ---------- what the page sees ----------

const NONE: readonly WaitingEntry[] = [];
type Shown = {
  /** The server doesn't have these. Oldest first. */
  waiting: readonly WaitingEntry[];
  /** It does, but the rows on screen may not. */
  sent: readonly WaitingEntry[];
  /** Among `waiting`: the server answered, but couldn't take it. */
  delayed: ReadonlySet<string>;
};
let shown: Shown = { waiting: NONE, sent: NONE, delayed: new Set() };
const listeners = new Set<() => void>();
const sentListeners = new Set<() => void>();

function publish(next: Partial<Shown>): void {
  shown = { ...shown, ...next };
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

const without = (entries: readonly WaitingEntry[], id: string) => entries.filter((e) => e.id !== id);

/** Entries the server doesn't have, oldest first, for every group. */
export function useWaiting(): readonly WaitingEntry[] {
  return useSyncExternalStore(subscribe, () => shown.waiting, () => NONE);
}

/** Entries the server has, until confirmSent() says the group's rows do too. */
export function useSent(): readonly WaitingEntry[] {
  return useSyncExternalStore(subscribe, () => shown.sent, () => NONE);
}

const NO_IDS: ReadonlySet<string> = new Set();
export function useDelayed(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => shown.delayed, () => NO_IDS);
}

/** Hear when something was sent, in this tab or another. */
export function onSent(listener: () => void): () => void {
  sentListeners.add(listener);
  return () => sentListeners.delete(listener);
}

/** Whether this group's saved copy may be missing something that was sent. */
export const hasSent = (ledgerId: string): boolean => shown.sent.some((e) => e.ledgerId === ledgerId);

/** Forget the sent entries that `group`, asked for at `askedAt`, stands in for. */
export function confirmSent(group: LedgerBundle, askedAt: number): void {
  const done = settled(group, askedAt, shown.sent);
  if (done.length === 0) return;
  publish({ sent: shown.sent.filter((e) => !done.includes(e)) });
  // The copy first, so that there is no moment when neither has them.
  void saveGroup(group)
    .then(() => Promise.all(done.map((e) => remove(e.id))))
    .catch(() => {});
}

// ---------- the database ----------

async function readAll(): Promise<WaitingEntry[]> {
  const request = await transact("outbox", "readonly", (store) => store.getAll());
  return (request.result as WaitingEntry[]).sort((a, b) => a.queuedAt - b.queuedAt);
}

const put = (entry: WaitingEntry) => transact("outbox", "readwrite", (store) => void store.put(entry));
const remove = (id: string) => transact("outbox", "readwrite", (store) => void store.delete(id));

/** Read what is here, including from other tabs and earlier visits. Returns everything that counts. */
export async function loadWaiting(): Promise<readonly WaitingEntry[]> {
  const all = await readAll();
  const now = Date.now();
  // Another tab may have settled one that this tab's rows don't have yet, so
  // only confirmSent() takes one off this list.
  const news = all.filter((e) => e.sentAt !== undefined && !shown.sent.some((s) => s.id === e.id));
  const sent = news.length > 0 ? [...shown.sent, ...news] : shown.sent;
  publish({
    waiting: all.filter(
      (e) => e.sentAt === undefined && (e.savingUntil ?? 0) <= now && !sent.some((s) => s.id === e.id)
    ),
    sent
  });
  return [...shown.waiting, ...shown.sent];
}

/** Tells Potluck's other tabs: `entry` was sent, or (null) the list changed. */
const tabs =
  typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("potluck:outbox") : null;
if (tabs) {
  tabs.onmessage = ({ data }: MessageEvent<WaitingEntry | null>) => {
    if (data) showSent(data);
    else void sendWaiting();
  };
}

function showSent(entry: WaitingEntry): void {
  publish({ waiting: without(shown.waiting, entry.id), sent: [...without(shown.sent, entry.id), entry] });
  sentListeners.forEach((l) => l());
}

async function markSent(entry: WaitingEntry, baseCents: number | null): Promise<void> {
  // The server's rate, in place of the estimate.
  const done: WaitingEntry = { ...(entry.kind === "expense" ? { ...entry, baseCents } : entry), sentAt: Date.now() };
  // Not being able to note it down only means it is sent once more, which is harmless.
  await put(done).catch(() => {});
  showSent(done);
  tabs?.postMessage(done);
}

// ---------- sending ----------

async function send(entry: NewEntry): Promise<SendResult> {
  const { kind, id, ledgerId, input } = entry;
  let result: SendResult;
  try {
    const response = await fetch(`/api/v1/groups/${ledgerId}/${kind}s`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, id }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
    });
    result = readAnswer(response.status, await response.json().catch(() => null), response.headers.get("retry-after"));
  } catch {
    result = { kind: "unreachable" };
  }
  reportReached(result.kind !== "unreachable");
  return result;
}

/** One at a time across every tab, so that nothing is sent, changed and deleted at once. */
function alone<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks ? (navigator.locks.request("potluck:outbox", work) as Promise<T>) : work();
}

let timer: number | undefined;
function sendAgainIn(ms: number): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void sendWaiting(), ms);
}

let running: Promise<void> | null = null;

/** Send everything that is waiting, oldest first. */
export function sendWaiting(): Promise<void> {
  running ??= sendEach()
    .catch(() => {}) // storage is blocked, so nothing was ever kept
    .finally(() => {
      running = null;
    });
  return running;
}

async function sendEach(): Promise<void> {
  const tried = new Set<string>();
  const delayed = new Set<string>();
  let wait = Infinity;
  // One at a time, so that taking an entry back only ever waits for one of them.
  while (await alone(sendNext));
  publish({ delayed });
  if (wait < Infinity) sendAgainIn(wait);

  /** False when there is nothing more to send for now. */
  async function sendNext(): Promise<boolean> {
    // Read again each time round: entries are added and deleted while this waits.
    await loadWaiting();
    const entry = shown.waiting.find((e) => e.problem === null && !tried.has(e.id));
    if (!entry) {
      for (const { savingUntil, sentAt } of await readAll()) {
        const left = (savingUntil ?? 0) - Date.now();
        if (sentAt === undefined && left > 0) wait = Math.min(wait, left);
      }
      return false;
    }
    tried.add(entry.id);
    const result = await send(entry);
    switch (result.kind) {
      case "sent":
        await markSent(entry, result.baseCents);
        return true;
      case "refused":
        await put({ ...entry, problem: result.error });
        tabs?.postMessage(null);
        return true;
      case "later":
        // Its trouble may be its own, such as an exchange rate. Try the others.
        delayed.add(entry.id);
        wait = Math.min(wait, result.seconds * 1000);
        return !result.all;
      case "unreachable":
        wait = RETRY_MS;
        return false;
    }
  }
}

export type AddResult =
  /** `waiting`: it is only on this device so far. */
  | { ok: true; waiting: boolean; baseCents: number | null }
  | { ok: false; error: string };

const CANT_SAVE = "Couldn't save that. Check your connection and try again.";

/** Save a new expense or payment. If it can't be sent now, it is kept here and sent later. */
export async function addEntry(added: NewEntry): Promise<AddResult> {
  const entry: WaitingEntry = { ...added, queuedAt: Date.now(), problem: null };
  if (!isOffline()) {
    // `savingUntil` hides it from the list while the form is still busy with it.
    const savingUntil = entry.queuedAt + SEND_TIMEOUT_MS + 2000;
    await put({ ...entry, savingUntil }).catch(() => {}); // it can still be sent
    tabs?.postMessage(null);
    const result = await send(entry);
    if (result.kind === "sent") {
      await markSent(entry, result.baseCents);
      return { ok: true, waiting: false, baseCents: result.baseCents };
    }
    if (result.kind !== "unreachable") {
      // Something the person can act on: leave it in the form.
      await remove(entry.id).catch(() => {});
      return { ok: false, error: result.error };
    }
  }
  try {
    await put(entry);
    publish({ waiting: [...without(shown.waiting, entry.id), entry] });
  } catch {
    return { ok: false, error: CANT_SAVE };
  }
  tabs?.postMessage(null);
  // This is now the only copy. Ask the browser not to clear it to save space.
  void navigator.storage?.persist?.().catch(() => {});
  sendAgainIn(RETRY_MS);
  return { ok: true, waiting: true, baseCents: entry.kind === "expense" ? entry.baseCents : null };
}

/** Take an entry back. False when it was sent before it could be. */
export function discardWaiting(id: string): Promise<boolean> {
  return alone(async () => {
    await loadWaiting();
    if (!shown.waiting.some((e) => e.id === id)) return false;
    await remove(id);
    publish({ waiting: without(shown.waiting, id) });
    tabs?.postMessage(null);
    return true;
  });
}

/** Send a refused entry again, for example after putting a removed member back. */
export async function retryWaiting(id: string): Promise<void> {
  await alone(async () => {
    await loadWaiting();
    const entry = shown.waiting.find((e) => e.id === id);
    if (!entry) return;
    await put({ ...entry, problem: null });
    await loadWaiting();
  });
  await running; // it may have looked before this one was ready
  await sendWaiting();
}
