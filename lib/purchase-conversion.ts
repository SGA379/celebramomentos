"use client";

// The purchase conversion for Google Ads (and GA4), sent through the site's only Google loader: Google Tag
// Manager (components/google-tag-manager.tsx). No second Google tag is loaded. This pushes one GA4-format
// `purchase` event to the dataLayer, and the container turns it into the Google Ads conversion
// (AW-18543077103 / label mE9FCLzxjMMdEO_Ng4pF) and the GA4 purchase. The tags and triggers live in the GTM dashboard.
//
// The event is sent only when all of these hold:
// - the server confirmed the payment (the success pages call this only for `paid`) and it was taken with live
//   credentials: Stripe test mode and the PayPal sandbox are never conversions, even though local development
//   shares the database and the GTM container with production;
// - the visitor accepted marketing cookies and GTM is loaded, so no tag fires without consent;
// - this order was not already sent from this browser (refresh, back/forward, a second confirmation). Google Ads
//   also deduplicates by transaction_id, which covers another device or cleared storage.
// Only the order number, total, currency and the lines bought (product, name, unit price, quantity) are sent:
// no name, email, address or payment details.
import { readConsent } from "./consent";
import { cleanPurchaseItems, type PurchaseItem } from "./purchase-items";

declare global {
  interface Window { dataLayer?: unknown[] }
}

// items: the order's lines as stored (lib/purchase-items.ts). Optional: without them the event is sent as before.
export type PurchaseConversion = { orderNumber: string; value: number; currency: string; livePayment: boolean; items?: PurchaseItem[] };

const SENT_KEY = "celebra-gtm-purchases-v1";
// The id the GTM loader gives its script; it exists only once consent was given on a tracked page.
const GTM_SCRIPT_ID = "gtm-script";

const sentOrders = (): string[] => {
  try {
    const value = JSON.parse(window.localStorage.getItem(SENT_KEY) || "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
};

export function trackPurchaseConversionOnce({ orderNumber, value, currency, livePayment, items }: PurchaseConversion) {
  if (typeof window === "undefined" || livePayment !== true) return false;
  const code = (currency || "").trim().toUpperCase();
  if (!orderNumber || !/^[A-Z]{3}$/.test(code) || !Number.isFinite(value) || value <= 0) return false;
  if (readConsent() !== "granted" || !Array.isArray(window.dataLayer) || !document.getElementById(GTM_SCRIPT_ID)) return false;
  const sent = sentOrders();
  if (sent.includes(orderNumber)) return false;
  // Recorded before the push: a second call while this one runs cannot send the order again.
  try { window.localStorage.setItem(SENT_KEY, JSON.stringify([...sent, orderNumber].slice(-50))); } catch { /* storage blocked: Google Ads still deduplicates by transaction_id */ }
  // Google's recommendation: clear the previous ecommerce object so no field of an earlier event carries over.
  window.dataLayer.push({ ecommerce: null });
  // value stays the amount charged (subtotal + shipping − discount); the items' prices are the stored unit prices.
  const lines = cleanPurchaseItems(items);
  window.dataLayer.push({ event: "purchase", ecommerce: { transaction_id: orderNumber, value: Math.round(value * 100) / 100, currency: code, ...(lines.length ? { items: lines } : {}) } });
  return true;
}
