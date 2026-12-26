"use client";

// Pinterest Tag events. Every call is a no-op until the visitor has accepted marketing cookies and the tag has
// loaded (components/pinterest-tag.tsx). Only amounts, quantities and the order number are sent: no names, emails,
// addresses or phone numbers. In Pinterest's naming "checkout" is a completed order, not the start of checkout.
import { readConsent } from "./consent";
import { cleanPurchaseItems, type PurchaseItem } from "./purchase-items";

type Pintrk = ((...args: unknown[]) => void) & { queue?: unknown[][]; version?: string };
declare global {
  interface Window { pintrk?: Pintrk }
}

export type PinterestParams = { value: number; currency: "EUR"; order_quantity?: number; order_id?: string; event_id?: string };

const ready = () => typeof window !== "undefined" && typeof window.pintrk === "function" && readConsent() === "granted" && !window.location.pathname.startsWith("/admin");

const euros = (value: number) => Math.round(value * 100) / 100;

function track(event: "addtocart" | "checkout", params: PinterestParams) {
  if (!ready()) return false;
  window.pintrk!("track", event, { ...params, value: euros(params.value) });
  return true;
}

export const trackPinterestAddToCart = (value: number, quantity = 1) => track("addtocart", { value, currency: "EUR", order_quantity: quantity });

const PURCHASES_KEY = "celebra-pinterest-purchases-v1";

// Sent once per order from this browser (refresh, back button), only with the server-confirmed total, and only for
// live payments, as the Meta Pixel does (lib/meta-pixel.ts). event_id lets Pinterest drop a repeat as well.
export function trackPinterestCheckoutOnce({ orderNumber, value, livePayment, items }: { orderNumber: string; value: number; livePayment: boolean; items?: PurchaseItem[] }) {
  if (livePayment !== true || !orderNumber || !Number.isFinite(value) || value <= 0 || !ready()) return false;
  let sent: string[] = [];
  try { sent = JSON.parse(window.localStorage.getItem(PURCHASES_KEY) || "[]"); } catch { sent = []; }
  if (sent.includes(orderNumber)) return false;
  const quantity = cleanPurchaseItems(items).reduce((sum, item) => sum + item.quantity, 0);
  const tracked = track("checkout", { value, currency: "EUR", ...(quantity ? { order_quantity: quantity } : {}), order_id: orderNumber, event_id: `purchase-${orderNumber}` });
  if (tracked) {
    try { window.localStorage.setItem(PURCHASES_KEY, JSON.stringify([...sent, orderNumber].slice(-50))); } catch { /* best effort */ }
  }
  return tracked;
}
