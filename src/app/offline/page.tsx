import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "@/src/app/g/[slug]/loading";
import { SavedGroupPage } from "@/src/components/offline/SavedGroupPage";

export const metadata: Metadata = { title: "Potluck", robots: { index: false, follow: false } };

/** Saved by the service worker and shown in place of a group's page when that can't be loaded. */
export default function OfflinePage() {
  return (
    <Suspense fallback={<Loading />}>
      <SavedGroupPage loading={<Loading />} />
    </Suspense>
  );
}
