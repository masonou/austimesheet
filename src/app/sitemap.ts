import type { MetadataRoute } from "next";
import { productionOrigins } from "@/lib/hosts";

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${productionOrigins.app}/` }];
}
