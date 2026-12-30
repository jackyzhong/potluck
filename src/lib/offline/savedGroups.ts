// Copies of the groups opened on this device, kept so that they can be read
// without a connection. A copy is the rows the server sent, not the page: the
// balances are worked out from them, as they are online.

import type { LedgerBundle } from "@/src/lib/server/ledgers";
import { transact } from "./db";

export type SavedGroup = {
  id: string;
  /** The letters of the group's link, which is how a typed address finds it. */
  letters: string;
  /** When the server last said this is how the group is. */
  savedAt: number;
  bundle: LedgerBundle;
};

/** What an address says about which group it opens. */
export type GroupKey = { letters: string } | { id: string };

export async function saveGroup(bundle: LedgerBundle): Promise<void> {
  const { id, slug, revision } = bundle.ledger;
  await transact("groups", "readwrite", (store) => {
    const existing = store.get(id);
    existing.onsuccess = () => {
      const saved = existing.result as SavedGroup | undefined;
      // Two tabs can finish in either order. Never go back to an older copy.
      if (saved && saved.bundle.ledger.revision > revision) return;
      store.put({ id, letters: slug.replace(/[^a-z]/g, ""), savedAt: Date.now(), bundle } satisfies SavedGroup);
    };
  });
}

export async function findSavedGroup(key: GroupKey): Promise<SavedGroup | null> {
  const request = await transact("groups", "readonly", (store) =>
    "id" in key ? store.get(key.id) : store.index("letters").get(key.letters)
  );
  return (request.result as SavedGroup | undefined) ?? null;
}

/** The saved copies among `ids`, in that order. */
export async function savedGroups(ids: readonly string[]): Promise<SavedGroup[]> {
  const requests = await transact("groups", "readonly", (store) => ids.map((id) => store.get(id)));
  return requests.map((r) => r.result as SavedGroup | undefined).filter((g) => g !== undefined);
}

/** Delete every copy except those in `keepIds`. */
export async function keepOnlyGroups(keepIds: Iterable<string>): Promise<void> {
  const keep = new Set(keepIds);
  await transact("groups", "readwrite", (store) => {
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      for (const id of keys.result) if (!keep.has(String(id))) store.delete(id);
    };
  });
}

/** Ask the server for the whole group. Null when there is no such group; throws when it can't say. */
export async function fetchGroup(id: string): Promise<LedgerBundle | null> {
  const response = await fetch(`/api/v1/groups/${id}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Loading the group failed with ${response.status}.`);
  return (await response.json()) as LedgerBundle;
}
