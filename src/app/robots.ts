import type { MetadataRoute } from "next";
import { productionOrigins } from "@/lib/hosts";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/account/", "/workspace", "/preview/", "/api/"],
    },
    sitemap: `${productionOrigins.app}/sitemap.xml`,
  };
}
