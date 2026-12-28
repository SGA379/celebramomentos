import type { Metadata } from "next";
import { Suspense } from "react";
import "./globals.css";
import Providers from "./providers";
import { CookieConsent } from "@/components/cookie-consent";
import { GoogleTagManager } from "@/components/google-tag-manager";
import { MetaPixel } from "@/components/meta-pixel";
import { PinterestTag } from "@/components/pinterest-tag";
import { PRODUCTION_SITE_URL } from "@/lib/server/site-url";

// The Pixel id is public (it appears in the page anyway) but is read on the server
// so it is configured with the other environment variables.
const pixelId = /^\d{8,20}$/.test(process.env.META_PIXEL_ID?.trim() || "") ? process.env.META_PIXEL_ID!.trim() : null;
// Google Tag Manager container, and the GA4 measurement id the container reports to.
// Both ids are public; they are read here so every tracking id is configured in one place.
const env = (name: string, pattern: RegExp) => { const value = process.env[name]?.trim() || ""; return pattern.test(value) ? value : null; };
const gtmId = env("GTM_CONTAINER_ID", /^GTM-[A-Z0-9]{4,10}$/);
const ga4Id = env("GA4_MEASUREMENT_ID", /^G-[A-Z0-9]{6,12}$/);
// The shop's Google Ads account (public). Loaded with GTM (components/google-tag-manager.tsx).
const googleAdsId = "AW-18621347097";
// The shop's Pinterest Tag id (public).
const pinterestTagId = "2613215820486";

export const metadata: Metadata = {
  title: "Celebra Momentos — tarjetas que llegan al corazón",
  description: "Diseña y envía tarjetas personalizadas a España y Portugal.",
  // Every page inherits what follows (none of them sets its own).
  // Pinterest: proves the shop owns this domain. Keep it: Pinterest checks it again from time to time.
  other: { "p:domain_verify": "e6fd375e4574317dcf1a8e481f48d2b4" },
  // The picture and texts shown when a page is shared (WhatsApp, Pinterest, Facebook…). The title and the
  // description are each page's own: Next.js fills them in from the page's metadata.
  // (No metadataBase: it would rewrite the canonical address of the home page without its final "/".)
  openGraph: { type: "website", siteName: "Celebra Momentos", locale: "es_ES", images: [{ url: `${PRODUCTION_SITE_URL}/images/share.jpg`, width: 1200, height: 630, alt: "Regalos personalizados con fotos de Celebra Momentos: marco, calendario, tarjeta, funda de móvil e imanes" }] },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body><Providers>{children}<CookieConsent /><Suspense fallback={null}>{pixelId && <MetaPixel pixelId={pixelId} />}<PinterestTag tagId={pinterestTagId} />{gtmId && <GoogleTagManager containerId={gtmId} measurementId={ga4Id} adsId={googleAdsId} />}</Suspense></Providers></body>
    </html>
  );
}
