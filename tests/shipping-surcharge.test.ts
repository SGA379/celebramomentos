// The islands' extra delivery charge (lib/shipping-surcharge.ts): once per print shop shipment, never per
// product. The rules on their own, then the real checkout routes (Stripe, PayPal, the checkout page quote)
// with the database and gateways stubbed, to check the charge is the same in the quote, the payment and
// the stored order, and is never added twice.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ISLAND_SURCHARGE_CENTS, islandRegion, shippingSurcharges, surchargeTotalCents } from "@/lib/shipping-surcharge";

const state = vi.hoisted(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  return {
    existing: null as null | Record<string, any>,
    order: null as null | Record<string, any>,
    created: 0,
    baseShipping: 0,
    session: null as null | Record<string, any>,
    paypalBodies: [] as Record<string, any>[],
  };
});

vi.mock("@/lib/server/prisma", () => {
  const db = {
    order: {
      findUnique: async () => state.existing,
      create: async ({ data }: { data: Record<string, any> }) => { state.created += 1; state.order = data; return { ...data, id: "o-new", number: "CM-9", payments: [{ id: "p1" }] }; },
    },
    payment: { update: async () => ({}) },
    cartLine: { findMany: async () => [] },
    postcardTemplate: { findMany: async () => [] },
  };
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => work(db) } };
});
// Each cart line is priced by the server at 1500 and goes to the print shop its id names (a card line, or a
// catalog product of that shop), whatever the browser sent.
const KIND: Record<string, string> = { GELATO: "CALENDAR", PRINTEERS: "PHONE_CASE", PRINTFUL: "MUG", PRODIGI: "MAGNET" };
vi.mock("@/lib/server/catalog", () => ({
  ensureCatalog: async () => undefined,
  resolveCartLine: async (item: { id: string }) => {
    const shop = item.id.split("-")[0].toUpperCase();
    if (shop === "CARD") return { unitPriceCents: 1500, productId: null, product: null, productName: "Tarjeta", templateSlug: null, cardSizeSku: "GLOBAL-CARD" };
    return { unitPriceCents: 1500, productId: `prod-${item.id}`, templateSlug: null, productPriceCents: null, productName: null, cardSizeSku: null,
      product: { kind: "CATALOG", productKind: KIND[shop], productId: `prod-${item.id}`, variantId: null, options: {}, photos: [], name: `Producto ${item.id}`, detail: "A4", image: null, priceCents: 1500, provider: shop } };
  },
  deliveryCents: async () => state.baseShipping,
}));
vi.mock("@/lib/server/auth", async (original) => ({ ...(await original<typeof import("@/lib/server/auth")>()), getCheckoutBuyer: async () => ({ customer: null, guest: { id: "guest-1", orderIds: ["o-new"] } }), getCustomerSession: async () => null }));
vi.mock("@/lib/server/stripe-customer", () => ({ stripeCustomerFor: async () => "cus_1" }));
vi.mock("@/lib/server/stripe", () => ({ assertStripeConfigured: () => undefined, stripe: {
  coupons: { create: async () => ({ id: "co_1" }), del: async () => ({}) },
  checkout: { sessions: { create: async (data: Record<string, any>) => { state.session = data; return { id: "cs_1", url: "https://stripe.test/pay" }; }, retrieve: async () => ({ url: "https://stripe.test/pay" }) } },
} }));

import { POST as stripeCheckout } from "@/app/api/checkout/session/route";
import { POST as paypalCheckout } from "@/app/api/checkout/paypal/order/route";
import { POST as quote } from "@/app/api/catalog/quote/route";
import { defaultCardCustomization } from "@/lib/store";

const card = { ...defaultCardCustomization(), templateId: "template-3", size: "5x7" };
const line = (id: string, quantity = 1) => ({ id, quantity, productId: null, productPriceCents: 1500, productName: "x", card });
const details = { name: "Ana López", email: "ana@example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Las Palmas" };
const CANARIAS = { country: "ES", postalCode: "35001" };
const TENERIFE = { country: "ES", postalCode: "38001" };
const MADEIRA = { country: "PT", postalCode: "9000-018" };
const AZORES = { country: "PT", postalCode: "9500-150" };
const MADRID = { country: "ES", postalCode: "28013" };
const LISBOA = { country: "PT", postalCode: "1100-148" };
const checkout = (route: (request: NextRequest) => Promise<Response>, lines: ReturnType<typeof line>[], to: Record<string, string>, key = "key-1") =>
  route(new NextRequest("http://localhost/api/checkout", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ ...details, ...to, items: lines, payment: route === stripeCheckout ? "card" : "paypal" }) }));
const quoteFor = async (lines: ReturnType<typeof line>[], destination: Record<string, string> | null) =>
  (await quote(new Request("http://localhost/api/catalog/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: lines, destination }) }))).json();
const stripeLines = () => (state.session?.line_items as { price_data: { product_data: { name: string }; unit_amount: number }; quantity: number }[]).map((item) => [item.price_data.product_data.name, item.price_data.unit_amount * item.quantity]);

beforeEach(() => {
  Object.assign(process.env, { PAYPAL_CLIENT_ID: "test-client", PAYPAL_CLIENT_SECRET: "test-secret", PAYPAL_MODE: "sandbox" });
  Object.assign(state, { existing: null, order: null, created: 0, baseShipping: 0, session: null, paypalBodies: [] });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).includes("/oauth2/token")) return Response.json({ access_token: "t", expires_in: 3600 });
    if (init?.body) state.paypalBodies.push(JSON.parse(String(init.body)));
    return Response.json({ id: "PP1", status: "CREATED", links: [{ rel: "payer-action", href: "https://paypal.test/approve" }] });
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.PAYPAL_CLIENT_ID; delete process.env.PAYPAL_CLIENT_SECRET; delete process.env.PAYPAL_MODE; });

describe("island of a delivery address", () => {
  it.each([
    ["ES", "35001", "CANARY_ISLANDS"], ["ES", "35 600", "CANARY_ISLANDS"], ["ES", "38001", "CANARY_ISLANDS"], ["ES", "38760", "CANARY_ISLANDS"],
    ["PT", "9000-018", "MADEIRA"], ["PT", "9400-160", "MADEIRA"], ["PT", "9499", "MADEIRA"],
    ["PT", "9500-150", "AZORES"], ["PT", "9700 011", "AZORES"], ["PT", "9980-024", "AZORES"],
  ])("%s %s is %s", (country, postalCode, region) => expect(islandRegion(country, postalCode)).toBe(region));

  it.each([
    ["ES", "28013"], ["ES", "07001"], ["ES", "51001"], ["ES", "52001"], ["ES", "03500"], ["PT", "1100-148"], ["PT", "4000-322"], ["PT", "8900-123"],
    // An island postal code under the other country, or no postal code, is not an island.
    ["PT", "35001"], ["ES", "9000-018"], ["ES", ""], ["PT", null], ["FR", "97400"],
  ])("%s %s is not an island", (country, postalCode) => expect(islandRegion(country, postalCode)).toBeNull());
});

describe("extra charges of an order", () => {
  it("has the client's rates", () => {
    expect(ISLAND_SURCHARGE_CENTS).toEqual({ GELATO: { CANARY_ISLANDS: 1200, AZORES: 1000, MADEIRA: 1000 }, PRINTEERS: { CANARY_ISLANDS: 500 } });
  });

  it.each([
    ["GELATO", CANARIAS, 1200], ["GELATO", TENERIFE, 1200], ["GELATO", AZORES, 1000], ["GELATO", MADEIRA, 1000], ["PRINTEERS", CANARIAS, 500], ["PRINTEERS", TENERIFE, 500],
  ])("%s to %j: %i cents", (provider, to, cents) => {
    expect(shippingSurcharges([provider], to)).toEqual([expect.objectContaining({ provider, amountCents: cents })]);
  });

  it.each([
    ["PRINTEERS", AZORES], ["PRINTEERS", MADEIRA], ["PRODIGI", CANARIAS], ["PRINTFUL", CANARIAS], ["PRODIGI", AZORES], ["PRINTFUL", MADEIRA],
    ["GELATO", MADRID], ["GELATO", LISBOA], ["PRINTEERS", MADRID], [null, CANARIAS], ["UNKNOWN", CANARIAS],
  ])("nothing for %s to %j", (provider, to) => expect(shippingSurcharges([provider], to)).toEqual([]));

  it("charges a shop once, however many lines go to it", () => {
    const charges = shippingSurcharges(["GELATO", "GELATO", "GELATO"], CANARIAS);
    expect(charges).toHaveLength(1);
    expect(surchargeTotalCents(charges)).toBe(1200);
  });

  it("charges each shop's shipment on its own and skips the shops without a charge", () => {
    const charges = shippingSurcharges(["PRINTEERS", "PRODIGI", "GELATO", "PRINTEERS", "PRINTFUL", "GELATO"], CANARIAS);
    expect(charges.map((charge) => [charge.provider, charge.amountCents])).toEqual([["PRINTEERS", 500], ["GELATO", 1200]]);
    expect(surchargeTotalCents(charges)).toBe(1700);
    // Customers see the island and the shipment, never the print shop.
    expect(charges.map((charge) => charge.label)).toEqual(["Suplemento envío a Canarias (envío 1)", "Suplemento envío a Canarias (envío 2)"]);
    expect(shippingSurcharges(["GELATO"], AZORES)[0].label).toBe("Suplemento envío a Azores");
  });
});

describe("checkout with the extra charge", () => {
  it("several Gelato products in one shipment pay the charge once (Stripe)", async () => {
    state.baseShipping = 500;
    const response = await checkout(stripeCheckout, [line("gelato-1", 3), line("gelato-2"), line("gelato-3", 2)], CANARIAS);
    expect(response.status).toBe(200);
    expect(state.order).toMatchObject({ subtotalCents: 6 * 1500, shippingCents: 500 + 1200, totalCents: 6 * 1500 + 1700 });
    expect(stripeLines().slice(-2)).toEqual([["Entrega normal", 500], ["Suplemento envío a Canarias", 1200]]);
    // What Stripe charges is what the order stores.
    expect(stripeLines().reduce((sum, [, cents]) => sum + Number(cents), 0)).toBe(state.order!.totalCents);
  });

  it("several Printeers products in one shipment pay the charge once", async () => {
    await checkout(stripeCheckout, [line("printeers-1", 2), line("printeers-2")], TENERIFE);
    expect(state.order).toMatchObject({ shippingCents: 500, totalCents: 3 * 1500 + 500 });
    expect(stripeLines().filter(([name]) => String(name).startsWith("Suplemento"))).toEqual([["Suplemento envío a Canarias", 500]]);
  });

  it("products of different shops travel separately and each eligible shipment pays its own charge", async () => {
    await checkout(stripeCheckout, [line("gelato-1"), line("printeers-1"), line("gelato-2"), line("prodigi-1"), line("card-1"), line("printful-1")], CANARIAS);
    expect(state.order!.shippingCents).toBe(1200 + 500);
    expect(stripeLines().filter(([name]) => String(name).startsWith("Suplemento"))).toEqual([["Suplemento envío a Canarias (envío 1)", 1200], ["Suplemento envío a Canarias (envío 2)", 500]]);
  });

  it.each([[AZORES, 1000], [MADEIRA, 1000]])("Gelato to %j pays %i, Printeers nothing (PayPal)", async (to, cents) => {
    const response = await checkout(paypalCheckout, [line("gelato-1", 2), line("printeers-1")], to);
    expect(response.status).toBe(200);
    expect(state.order).toMatchObject({ subtotalCents: 4500, shippingCents: cents, totalCents: 4500 + cents });
    const amount = state.paypalBodies.at(-1)!.purchase_units[0].amount;
    expect(amount.breakdown.shipping.value).toBe((cents / 100).toFixed(2));
    expect(amount.value).toBe(((4500 + cents) / 100).toFixed(2));
  });

  it("the charge applies even when delivery is free, and other destinations keep their delivery as before", async () => {
    await checkout(stripeCheckout, [line("gelato-1")], MADEIRA);
    expect(state.order!.shippingCents).toBe(1000);
    expect(stripeLines().map(([name]) => name)).toEqual(["Producto gelato-1 · A4", "Suplemento envío a Madeira"]);
    for (const to of [MADRID, LISBOA]) {
      state.baseShipping = 500;
      await checkout(stripeCheckout, [line("gelato-1"), line("printeers-1")], to, `key-${to.postalCode}`);
      expect(state.order!.shippingCents).toBe(500);
      expect(stripeLines().map(([name]) => name)).toEqual(["Producto gelato-1 · A4", "Producto printeers-1 · A4", "Entrega normal"]);
    }
  });

  it("shops without a charge add nothing, even to the islands", async () => {
    await checkout(stripeCheckout, [line("prodigi-1"), line("printful-1"), line("card-1")], CANARIAS);
    expect(state.order!.shippingCents).toBe(0);
    await checkout(paypalCheckout, [line("printeers-1")], AZORES, "key-2");
    expect(state.order!.shippingCents).toBe(0);
  });

  it("a retried checkout returns the order already made, without charging again", async () => {
    await checkout(stripeCheckout, [line("gelato-1"), line("gelato-2")], CANARIAS, "same-key");
    expect(state.created).toBe(1);
    state.existing = { ...state.order, id: "o-new", number: "CM-9", payments: [{ id: "p1", stripeCheckoutId: "cs_1" }] };
    const retried = await checkout(stripeCheckout, [line("gelato-1"), line("gelato-2")], CANARIAS, "same-key");
    expect(retried.status).toBe(200);
    expect(state.created).toBe(1);
    expect(state.existing.shippingCents).toBe(1200);
  });
});

describe("checkout page quote", () => {
  it("shows the same charges the order will have, without the print shops' names", async () => {
    const body = await quoteFor([line("gelato-1", 2), line("printeers-1"), line("gelato-2"), line("prodigi-1")], CANARIAS);
    expect(body.surcharges).toEqual([
      { region: "CANARY_ISLANDS", amountCents: 1200, label: "Suplemento envío a Canarias (envío 1)" },
      { region: "CANARY_ISLANDS", amountCents: 500, label: "Suplemento envío a Canarias (envío 2)" },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/GELATO|PRINTEERS|PRODIGI/);
  });

  it("has no charge without an island address", async () => {
    expect((await quoteFor([line("gelato-1")], null)).surcharges).toEqual([]);
    expect((await quoteFor([line("gelato-1")], MADRID)).surcharges).toEqual([]);
    expect((await quoteFor([line("printeers-1")], MADEIRA)).surcharges).toEqual([]);
  });
});
