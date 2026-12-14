"use client";

import { useEffect, useMemo, useState } from "react";
import { islandRegion, type IslandRegion } from "./shipping-surcharge";
import type { CartItem } from "./store";

export type CartQuoteLine = { id: string; unitPriceCents?: number; name?: string; detail?: string; error?: string };
// The server's verdict on a discount code. `discountCents` is what the server will take off.
// A promotional pack found in the cart: the saving the server gives (only when every product of it is there).
export type BundleQuote = { id: string; name: string; instance: string; complete: boolean; issue: "unavailable" | "missing" | "mismatch" | null; regularCents: number; bundleCents: number; savingsCents: number; lineIds: string[] };
// An islands' extra delivery charge the server will add (one per print shop shipment).
export type SurchargeQuote = { region: IslandRegion; amountCents: number; label: string };
export type DiscountQuote = { code: string; valid: true; discountCents: number; percentage: number | null; amountCents: number | null } | { code: string; valid: false; reason: string; message: string };

// Photos and long texts do not affect the price; they are replaced with
// placeholders so the quote request stays small.
function quotePayload(item: CartItem) {
  return {
    ...item,
    product: item.product ? { ...item.product, photos: item.product.photos.map((photo) => (photo ? "photo" : null)), image: null, preview: null } : null,
    card: { ...item.card, photoDataUrl: null, photoDataUrls: [], emojiElements: [] },
  };
}

// Asks the server whether a code can be used on this cart. Resolves with the verdict; rejects only
// when the server cannot be reached (the code is then not applied).
export async function checkDiscountCode(items: CartItem[], code: string): Promise<DiscountQuote> {
  const response = await fetch("/api/catalog/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: items.map(quotePayload), discountCode: code }), cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.discount) throw new Error(body.error || "No hemos podido comprobar el código. Inténtalo de nuevo.");
  return body.discount as DiscountQuote;
}

// Current server prices and availability for the cart lines (admin price
// changes, removed sizes, deleted or hidden products) and, when a code is applied,
// the server's verdict on it (it can stop being valid: expired, used up, cart changed).
// With `destination` (the checkout's delivery address), the islands' extra delivery charges too. Only an
// island address is sent, and the quote is asked again only when the island changes, not on every keystroke.
export function useCartQuote(items: CartItem[], discountCode = "", destination?: { country?: string | null; postalCode?: string | null }) {
  const code = discountCode.trim();
  const region = destination ? islandRegion(destination.country, destination.postalCode) : null;
  const key = useMemo(() => JSON.stringify({ items: items.map(quotePayload), code, region }), [items, code, region]);
  const [quote, setQuote] = useState<{ key: string; lines: Record<string, CartQuoteLine>; discount: DiscountQuote | null; surcharges: SurchargeQuote[]; bundles: BundleQuote[]; bundleSavingsCents: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!items.length) return;
    let active = true;
    setFailed(false);
    const sentDestination = region && destination ? { country: destination.country, postalCode: String(destination.postalCode || "").slice(0, 20) } : null;
    fetch("/api/catalog/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: items.map(quotePayload), discountCode: code || null, destination: sentDestination }), cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Unable to check prices");
        if (active) setQuote({ key, lines: Object.fromEntries((body.lines as CartQuoteLine[]).map((line) => [line.id, line])), discount: (body.discount as DiscountQuote | undefined) ?? null, surcharges: Array.isArray(body.surcharges) ? (body.surcharges as SurchargeQuote[]) : [], bundles: Array.isArray(body.bundles) ? (body.bundles as BundleQuote[]) : [], bundleSavingsCents: Number(body.bundleSavingsCents) || 0 });
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  // `key` captures every price-relevant field of `items`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = quote?.key === key ? quote.lines : null;
  return { lines: current, discount: quote?.key === key ? quote.discount : null, surcharges: quote?.key === key ? quote.surcharges : [], bundles: quote?.key === key ? quote.bundles : [], bundleSavingsCents: quote?.key === key ? quote.bundleSavingsCents : 0, loading: Boolean(items.length) && !current && !failed, failed };
}
