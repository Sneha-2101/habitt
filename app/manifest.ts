import type { MetadataRoute } from "next";
import { getBusinessProfile } from "@/lib/site/business";
import { FALLBACK_STORE_NAME } from "@/lib/store-identity";

export const dynamic = "force-dynamic";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const profile = await getBusinessProfile().catch(() => null);
  const name = profile?.displayName || FALLBACK_STORE_NAME;
  const description = profile?.tagline || "";

  return {
    name,
    short_name: name,
    description,
    start_url: "/",
    display: "standalone",
    background_color: "#F6F4F1",
    theme_color: "#111111",
    icons: [
      {
        src: "/logo.png",
        sizes: "192x192",
        type: "image/png",
      },
    ],
  };
}
