// The service worker: a script the browser runs between Potluck and the network,
// even when there is no network. Served at /sw.js by src/app/sw.js/route.ts,
// which gives each build its own CACHE name.
//
// It keeps two pages and the files they need, and hands them out only when the
// network fails or is too slow:
//
//   /offline   draws any group from the copy saved in the browser
//   /groups    the list of groups
//
// It never stores a group itself (src/lib/offline/savedGroups.ts does), never
// answers with an old page while the network works, and doesn't touch saves.

const CACHE = "potluck-__VERSION__";
const PAGES = ["/offline", "/groups"];
/** Named by both pages. Safari won't start a page while one of these hangs. */
const PAGE_EXTRAS = ["/manifest.webmanifest", "/favicon.ico", "/apple-icon.png"];
/** How long a page may take before a saved copy is shown instead. */
const PATIENCE_MS = 3000;

self.addEventListener("install", (event) => {
  // If any file can't be fetched this fails as a whole, and the version that is
  // already installed, if any, carries on.
  event.waitUntil(download().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith("potluck-") && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || PAGE_EXTRAS.includes(url.pathname)) {
    // Static files are named after their contents, so a saved one is never old.
    // The extras are fetched again with every build.
    event.respondWith(saved(url.pathname).then((hit) => hit ?? fetch(request)));
  } else if (request.mode === "navigate") {
    event.respondWith(openPage(request, url.pathname));
  } else if (request.headers.get("rsc") === "1" && groupIn(url.pathname)) {
    // Next.js fetching a group for a link that was tapped. When this fails it
    // loads the address as a page instead, which openPage() answers. A group
    // that is already open never gets here: it loads its rows as JSON, so being
    // slow can't cost anybody what they are typing.
    event.respondWith(orGiveUp(fetch(request), url.pathname));
  }
});

async function openPage(request, pathname) {
  try {
    return await orGiveUp(fetch(request), pathname);
  } catch {
    return (await saved(pathname === "/groups" ? "/groups" : "/offline")) ?? Response.error();
  }
}

/** `response`, or a failure if it takes too long and there is a saved copy to show instead. */
function orGiveUp(response, pathname) {
  return new Promise((resolve, reject) => {
    response.then(resolve, reject);
    setTimeout(async () => {
      if (await haveCopyOf(pathname)) reject(new Error("The network is too slow."));
    }, PATIENCE_MS);
  });
}

async function saved(path) {
  const cache = await caches.open(CACHE);
  return cache.match(path, { ignoreSearch: true, ignoreVary: true });
}

async function download() {
  const cache = await caches.open(CACHE);
  const files = new Set(PAGE_EXTRAS);
  for (const page of PAGES) {
    const response = await fetch(page, { cache: "reload" });
    if (!response.ok || response.redirected) throw new Error(`${page} answered ${response.status}`);
    // The page names every script, stylesheet and font it uses.
    const html = await response.clone().text();
    for (const [path] of html.matchAll(/\/_next\/static\/[\w./~%@()[\]-]+\.\w+/g)) files.add(path);
    await cache.put(page, response);
  }
  await cache.addAll(files);
}

// ---------- which group an address opens ----------

/** Same rules as linkLetters() in src/lib/groupLink.ts, but it only has to find saved groups. */
function groupIn(pathname) {
  const [, kind, name, more] = pathname.split("/");
  if (!name || more) return null;
  if (kind === "ledger") return { id: name.toLowerCase() };
  if (kind !== "g") return null;
  try {
    return { letters: decodeURIComponent(name).toLowerCase().replace(/[^a-z]/g, "") };
  } catch {
    return null;
  }
}

async function haveCopyOf(pathname) {
  if (pathname === "/groups") return true;
  const group = groupIn(pathname);
  if (!group) return false;
  try {
    return await isSaved(group);
  } catch {
    return false;
  }
}

function isSaved(group) {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open("potluck");
    // It doesn't exist yet. Leave creating it to the page, which knows its layout.
    opening.onupgradeneeded = () => opening.transaction.abort();
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const store = db.transaction("groups").objectStore("groups");
      const counting = group.id ? store.count(group.id) : store.index("letters").count(group.letters);
      counting.onsuccess = () => resolve(counting.result > 0);
      counting.onerror = () => reject(counting.error);
      db.close();
    };
  });
}
