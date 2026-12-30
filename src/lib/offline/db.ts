// The browser database that holds what works without a connection.
//
// IndexedDB rather than localStorage: a group can be larger than localStorage
// allows, and the service worker can't read localStorage.
//
// Every function here rejects when storage is blocked or full. Callers treat
// that as "nothing is saved": the page still works online.

const DB_NAME = "potluck";
const DB_VERSION = 2;

export type StoreName = "groups" | "outbox";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1) {
        // src/offline/service-worker.js reads this store and index too.
        db.createObjectStore("groups", { keyPath: "id" }).createIndex("letters", "letters");
      }
      if (event.oldVersion < 2) db.createObjectStore("outbox", { keyPath: "id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      // A newer version of the app in another tab needs to upgrade.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      db.onclose = () => {
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = null; // so that the next call tries again
    throw error;
  });
  return opening;
}

/** Run one transaction. Resolves with what `work` returned once it has all been written. */
export async function transact<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => T
): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const result = work(tx.objectStore(store));
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("The browser refused to save that."));
  });
}
