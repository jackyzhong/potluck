import type { MetadataRoute } from "next";
import { appManifest } from "@/src/lib/appManifest";

export default function manifest(): MetadataRoute.Manifest {
  return appManifest("/groups");
}
