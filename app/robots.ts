import type { MetadataRoute } from "next";
import { PRODUCTION_SITE_URL } from "@/lib/server/site-url";

// Served at /robots.txt. The shop is open to crawlers; the admin area and the API are not pages
// for search results. Points crawlers to the sitemap (app/sitemap.ts).
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/cart", "/account", "/admin", "/api/"] },
    sitemap: `${PRODUCTION_SITE_URL}/sitemap.xml`,
  };
}
