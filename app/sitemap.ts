import type { MetadataRoute } from "next";
import { PRODUCTION_SITE_URL } from "@/lib/server/site-url";

// Served at /sitemap.xml. Lists the public pages search engines should index: the home page,
// the product pages and the information pages. Always the www production host, so a preview
// deployment never advertises its own URLs.
const PUBLIC_PATHS = [
  "/",
  "/templates",
  "/calendars",
  "/mugs",
  "/magnets",
  "/phone-cases",
  "/wall-art",
  "/contact",
  "/privacy",
  "/cookies",
  "/terms",
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({ url: path === "/" ? `${PRODUCTION_SITE_URL}/` : `${PRODUCTION_SITE_URL}${path}` }));
}
