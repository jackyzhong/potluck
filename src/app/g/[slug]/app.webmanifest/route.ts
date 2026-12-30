// The manifest used when Potluck is installed from a group's page.
//
// An installed iPhone app can't see what Safari stored, so its list of groups
// starts empty. This one opens the list with the group's words, and the page
// adds that group (see openedFromInstall in src/app/groups/page.tsx).

import { appManifest } from "@/src/lib/appManifest";
import { linkLetters } from "@/src/lib/groupLink";

export async function GET(_request: Request, { params }: RouteContext<"/g/[slug]/app.webmanifest">) {
  const { slug } = await params;
  if (!linkLetters(slug)) return new Response("Not found", { status: 404 });
  // The words are the group's password, so shared caches must not keep them.
  return Response.json(appManifest(`/groups?open=${encodeURIComponent(slug)}`), {
    headers: { "content-type": "application/manifest+json", "cache-control": "private, max-age=3600" }
  });
}
