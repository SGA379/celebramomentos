// The `items` of the GA4-format purchase event (lib/purchase-conversion.ts). Shared by the server, which builds
// them from the order's stored lines, and the success pages, which check them before the push. No directive:
// importable from both server routes and client components.

export type PurchaseItem = { item_id: string; item_name: string; price: number; quantity: number };

type StoredOrderLine = { productId?: string | null; templateId?: string | null; variantId?: string | null; name: string; quantity: number; unitPriceCents: number };

const cents = (value: number) => Math.round(value * 100) / 100;

// The order's lines exactly as stored when the order was placed: the unit price charged and the quantity, never
// recalculated from today's catalog. item_id is the product the line was bought from (a card's template when it
// has no product), so the same product groups together in GA4's item reports; the line name is the last resort.
export function purchaseItems(lines: StoredOrderLine[]): PurchaseItem[] {
  return lines.map((line) => ({
    item_id: line.productId || line.templateId || line.variantId || line.name,
    item_name: line.name,
    price: line.unitPriceCents / 100,
    quantity: line.quantity,
  }));
}

// Keeps only well-formed items (as received from the server's JSON response). A malformed line is dropped; it
// never stops the purchase event itself.
export function cleanPurchaseItems(value: unknown): PurchaseItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const { item_id: id, item_name: name, price, quantity } = (item || {}) as Record<string, unknown>;
    if (typeof id !== "string" || !id.trim() || typeof name !== "string" || !name.trim()) return [];
    if (typeof price !== "number" || !Number.isFinite(price) || price < 0) return [];
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1) return [];
    return [{ item_id: id, item_name: name, price: cents(price), quantity }];
  });
}
