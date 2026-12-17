// Rules confirmed by the client (2026-11-29): a percentage discount applies to the total price, products plus
// shipping, rounded to the nearest cent. Checked from the calculation to what Stripe and PayPal are asked to
// charge, on orders that pay shipping. The real checkout and payment routes; database and gateways stubbed.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ percentage: 10, unitCents: 3299, shippingCents: 500, coupon: null as null | Record<string, any>, session: null as null | Record<string, any>, paypal: null as null | Record<string, any>, order: null as null | Record<string, any> }));

vi.mock("@/lib/server/prisma", () => {
  const db = {
    discount: { findUnique: async () => ({ id: "d1", code: "WELCOME", percentage: state.percentage, amountCents: null, minOrderCents: null, maxUses: null, usedCount: 0, active: true, expiresAt: null }) },
    discountUsage: { count: async () => 0 },
    order: { findUnique: async () => null, create: async ({ data }: { data: Record<string, any> }) => { state.order = data; return { ...data, id: "o1", number: "CM-1", payments: [{ id: "p1" }] }; } },
    payment: { update: async () => ({}) },
    cartLine: { findMany: async () => [{ id: "l1", quantity: 1 }] },
    postcardTemplate: { findMany: async () => [] },
  };
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => work(db) } };
});
vi.mock("@/lib/server/cart", () => ({ toCartItem: () => ({ id: "l1", quantity: 1, card: { delivery: "standard", size: "5x7", templateId: "t" } }) }));
vi.mock("@/lib/server/catalog", () => ({
  ensureCatalog: async () => undefined,
  resolveCartLine: async () => ({ unitPriceCents: state.unitCents, productId: null, product: null, productName: "Póster", templateSlug: null, cardSizeSku: null }),
  deliveryCents: async () => state.shippingCents,
}));
// Signed in as customer c1, as before; who may act on an order (canAccessOrder) is the real rule.
vi.mock("@/lib/server/auth", async (original) => ({ ...(await original<typeof import("@/lib/server/auth")>()), getCheckoutBuyer: async () => ({ customer: { id: "c1" }, guest: null }) }));
vi.mock("@/lib/server/stripe-customer", () => ({ stripeCustomerFor: async () => "cus_1" }));
vi.mock("@/lib/server/stripe", () => ({ assertStripeConfigured: () => undefined, stripe: {
  coupons: { create: async (data: Record<string, any>) => { state.coupon = data; return { id: "co_1" }; }, del: async () => ({}) },
  checkout: { sessions: { create: async (data: Record<string, any>) => { state.session = data; return { id: "cs_1", url: "https://stripe.test/pay" }; } } },
} }));

import { discountAmountCents } from "@/lib/discount-amount";
import { POST as stripeCheckout } from "@/app/api/checkout/session/route";
import { POST as paypalCheckout } from "@/app/api/checkout/paypal/order/route";

const details = { name: "Ana", email: "ana@example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES", discountCode: "welcome" };
const request = (payment: "card" | "paypal") => new NextRequest("http://localhost/api/checkout", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "key-1" }, body: JSON.stringify({ ...details, payment }) });
const cents = (value: string) => Math.round(Number(value) * 100);

beforeEach(() => {
  Object.assign(process.env, { PAYPAL_CLIENT_ID: "test-client", PAYPAL_CLIENT_SECRET: "test-secret", PAYPAL_MODE: "sandbox" });
  state.coupon = state.session = state.paypal = state.order = null;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (String(url).includes("/oauth2/token")) return Response.json({ access_token: "t", expires_in: 3600 });
    state.paypal = JSON.parse(String(init.body));
    return Response.json({ id: "PP1", status: "CREATED", links: [{ rel: "payer-action", href: "https://paypal.test/approve" }] });
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.PAYPAL_CLIENT_ID; delete process.env.PAYPAL_CLIENT_SECRET; delete process.env.PAYPAL_MODE; });

describe("percentage discounts: products plus shipping, to the nearest cent", () => {
  it("matches exact integer arithmetic for every percentage and every total up to €500", () => {
    const wrong: string[] = [];
    for (let percentage = 1; percentage <= 100; percentage += 1) for (let total = 1; total <= 50_000; total += 1) {
      const shipping = total > 500 ? 500 : 0;
      const off = discountAmountCents({ percentage, amountCents: null }, total - shipping, shipping);
      if (off !== Math.floor((total * percentage + 50) / 100)) wrong.push(`${percentage}% of ${total}: ${off}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it.each([
    // name, percentage, products, shipping, discount
    ["above half a cent rounds up", 10, 3299, 500, 380], // 379.9
    ["exactly half a cent rounds up", 10, 2005, 500, 251], // 250.5
    ["below half a cent rounds down", 10, 1999, 503, 250], // 250.2
    ["a discount larger than the products alone", 90, 1999, 500, 2249], // 2249.1
  ])("%s: Stripe and PayPal are asked for the same total", async (_name, percentage, unitCents, shippingCents, off) => {
    Object.assign(state, { percentage, unitCents, shippingCents });
    const total = unitCents + shippingCents - off;

    expect((await stripeCheckout(request("card"))).status).toBe(200);
    expect(state.order).toMatchObject({ subtotalCents: unitCents, shippingCents, discountCents: off, totalCents: total });
    // Shipping is a line item, so Stripe's amount-off coupon covers it as well.
    const items = state.session!.line_items as { price_data: { unit_amount: number }; quantity: number }[];
    expect(items.map((item) => item.price_data.unit_amount)).toEqual([unitCents, shippingCents]);
    expect(state.session).not.toHaveProperty("shipping_options");
    expect(state.coupon).toMatchObject({ amount_off: off, currency: "eur" });
    expect(items.reduce((sum, item) => sum + item.price_data.unit_amount * item.quantity, 0) - state.coupon!.amount_off).toBe(total);

    expect((await paypalCheckout(request("paypal"))).status).toBe(200);
    const amount = state.paypal!.purchase_units[0].amount;
    expect(cents(amount.value)).toBe(total);
    expect(cents(amount.breakdown.discount.value)).toBe(off);
    expect(cents(amount.breakdown.item_total.value) + cents(amount.breakdown.shipping.value) - cents(amount.breakdown.discount.value)).toBe(total);
  });
});
