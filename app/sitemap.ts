import type { MetadataRoute } from "next";
import { PRODUCTION_SITE_URL } from "@/lib/server/site-url";

// Served at /sitemap.xml. Only indexable public pages are listed here; cart, account,
// and customization pages are intentionally excluded. The production host is always used.
const PUBLIC_PAGES = [
  { path: "/", changeFrequency: "weekly", priority: 1.0 },
  { path: "/templates", changeFrequency: "weekly", priority: 0.9 },
  { path: "/calendars", changeFrequency: "weekly", priority: 0.8 },
  { path: "/mugs", changeFrequency: "weekly", priority: 0.8 },
  { path: "/magnets", changeFrequency: "weekly", priority: 0.8 },
  { path: "/phone-cases", changeFrequency: "weekly", priority: 0.8 },
  { path: "/wall-art", changeFrequency: "weekly", priority: 0.8 },
  { path: "/contact", changeFrequency: "monthly", priority: 0.6 },
  { path: "/privacy", changeFrequency: "yearly", priority: 0.3 },
  { path: "/cookies", changeFrequency: "yearly", priority: 0.3 },
  { path: "/terms", changeFrequency: "yearly", priority: 0.3 },
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.map(({ path, changeFrequency, priority }) => ({
    url: `${PRODUCTION_SITE_URL}${path === "/" ? "/" : path}`,
    changeFrequency,
    priority,
  }));
}
