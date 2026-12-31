// Serves the service worker at /sw.js. It has to live at the top of the site to
// look after every page, and its contents have to change with every build, which
// is what tells browsers to fetch the new files.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Made once, while building.
export const dynamic = "force-static";

/**
 * The way out if offline support ever goes wrong. Build with OFFLINE_OFF=1 and
 * every browser drops its saved files and goes back to plain web pages the next
 * time it opens Potluck. Saved groups stay in the browser's database.
 */
const OFF = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.map((name) => caches.delete(name))))
      .then(() => self.registration.unregister())
  );
});
`;

export async function GET() {
  const source =
    process.env.OFFLINE_OFF === "1"
      ? OFF
      : (await readFile(join(process.cwd(), "src/offline/service-worker.js"), "utf8")).replace(
          '"potluck-__VERSION__"',
          `"potluck-${Date.now()}"`
        );
  return new Response(source, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" }
  });
}
