import type { MetadataRoute } from "next";

/**
 * What a phone needs to put Potluck on the Home Screen.
 *
 * `id` stays the same wherever it is installed from, so it is always one app.
 * Changing `id` later would make installed copies a different app.
 */
export function appManifest(startUrl: string): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Potluck",
    short_name: "Potluck",
    description: "The account-less, ad-free way to track group expenses.",
    start_url: startUrl,
    scope: "/",
    display: "standalone",
    background_color: "#F7F7FA",
    theme_color: "#F7F7FA",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // The drawing fits inside the part every Android icon shape keeps.
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ]
  };
}
