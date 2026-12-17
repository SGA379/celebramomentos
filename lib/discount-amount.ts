// The one calculation of what a discount code takes off, in cents. Pure, so the server (which alone decides
// what is charged: lib/server/discounts.ts) and the admin preview use the same arithmetic.
export type DiscountValue = { percentage: number | null; amountCents: number | null };

// A percentage code takes that share of products + delivery, rounded to the nearest cent (half a cent rounds
// up); a fixed code takes exactly its amount, from products only (as the shop has always done). Never more
// than what is being paid.
export function discountAmountCents(discount: DiscountValue, subtotalCents: number, shippingCents: number) {
  const payable = subtotalCents + shippingCents;
  const raw = discount.percentage ? Math.round((payable * discount.percentage) / 100) : Math.min(discount.amountCents || 0, subtotalCents);
  return Math.max(0, Math.min(raw, payable));
}
