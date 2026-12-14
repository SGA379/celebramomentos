// Buying a promotional pack: the server prices it (never the browser), the saving is taken off the order, each
// product stays its own order line for its own print shop, delivery is charged once, and Stripe, PayPal and the
// stored order all show the same amounts. Guests and signed-in customers alike. The database, the catalogue
// prices and the payment gateways are stubbed; everything else is the real code.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  return {
    order: null as null | Record<string, any>,
    created: 0,
    existing: null as null | Record<string, any>,
    bundles: [] as any[],
    cartLines: [] as any[],
    customer: null as null | { id: string },
    session: null as null | Record<string, any>,
    coupon: null as null | Record<string, any>,
    paypalBodies: [] as Record<string, any>[],
    discount: null as null | Record<string, any>,
    discountChecks: [] as any[],
  };
});

vi.mock("@/lib/server/prisma", () => {
  const db = {
    order: {
      findUnique: async () => state.existing,
      create: async ({ data }: { data: Record<string, any> }) => { state.created += 1; state.order = data; return { ...data, id: "o-new", number: "CM-9", payments: [{ id: "p1" }] }; },
    },
    payment: { update: async () => ({}) },
    cartLine: { findMany: async () => state.cartLines },
    postcardTemplate: { findMany: async () => [] },
    bundle: { findMany: async ({ where }: any) => state.bundles.filter((row) => (!where.status || row.status === where.status) && (!where.id?.in || where.id.in.includes(row.id))) },
    discount: { findUnique: async () => state.discount },
    discountUsage: { count: async () => 0 },
  };
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => work(db) } };
});

// What the shop charges for each product and size, whatever the browser claims.
const MUG = "cm0000000000000000000mug01"; const MUG_V = "cm00000000000000000mugvar01"; const MUG_V2 = "cm00000000000000000mugvar02";
const ART = "cm0000000000000000000art01"; const ART_V = "cm00000000000000000artvar01";
const MAG = "cm0000000000000000000mag01";
const BUNDLE = "cm00000000000000000bundle1";
const I_MUG = "cm0000000000000000000item1"; const I_ART = "cm0000000000000000000item2"; const I_MAG = "cm0000000000000000000item3";
const PRICE: Record<string, number> = { [`${MUG}:${MUG_V}`]: 1500, [`${MUG}:${MUG_V2}`]: 1800, [`${ART}:${ART_V}`]: 2500, [`${MAG}:`]: 800 };
const SHOP: Record<string, string> = { MUG: "PRINTFUL", WALL_ART: "GELATO", MAGNET: "PRODIGI" };

vi.mock("@/lib/server/catalog", async () => {
  const { CatalogError } = await import("@/lib/server/errors");
  return {
    ensureCatalog: async () => undefined,
    resolveCartLine: async (item: { product: Record<string, any> }) => {
      const selection = item.product;
      const price = PRICE[`${selection.productId}:${selection.variantId ?? ""}`];
      if (price === undefined) throw new CatalogError("Este producto ya no está disponible.");
      return { unitPriceCents: price, productId: selection.productId, templateSlug: null, product: { ...selection, priceCents: price, provider: SHOP[selection.productKind] }, productPriceCents: null, productName: null, cardSizeSku: null };
    },
    // Free delivery from 30 €, otherwise 5 €.
    deliveryCents: async (_method: string, merchandiseCents: number) => (merchandiseCents >= 3000 ? 0 : 500),
  };
});
vi.mock("@/lib/server/auth", async (original) => ({
  ...(await original<typeof import("@/lib/server/auth")>()),
  getCheckoutBuyer: async () => ({ customer: state.customer, guest: state.customer ? null : { id: "guest-1", orderIds: ["o-new"] } }),
  getCustomerSession: async () => state.customer,
}));
vi.mock("@/lib/server/stripe-customer", () => ({ stripeCustomerFor: async () => "cus_1" }));
vi.mock("@/lib/server/stripe", () => ({ assertStripeConfigured: () => undefined, stripe: {
  coupons: { create: async (data: Record<string, any>) => { state.coupon = data; return { id: "co_1" }; }, del: async () => ({}) },
  checkout: { sessions: { create: async (data: Record<string, any>) => { state.session = data; return { id: "cs_1", url: "https://stripe.test/pay" }; }, retrieve: async () => ({ url: "https://stripe.test/pay" }) } },
} }));

import { POST as stripeCheckout } from "@/app/api/checkout/session/route";
import { POST as paypalCheckout } from "@/app/api/checkout/paypal/order/route";
import { POST as quote } from "@/app/api/catalog/quote/route";
import { createPendingOrder } from "@/lib/server/checkout";
import { itemProvider } from "@/lib/server/orders";
import { defaultCardCustomization } from "@/lib/store";

const FRONT = "https://res.cloudinary.com/demo/image/upload/v1/front.jpg";
const BACK = "https://res.cloudinary.com/demo/image/upload/v1/back.jpg";
const PHOTO = "https://res.cloudinary.com/demo/image/upload/v1/photo.jpg";
const crop = { zoom: 1, x: 0.5, y: 0.5 };
const ref = (itemId: string, instance = "pack-aaaaaa") => ({ id: BUNDLE, itemId, instance, name: "Special Gift Bundle" });
const catalogLine = (id: string, productKind: string, productId: string, variantId: string | null, quantity: number, bundle: ReturnType<typeof ref> | null, photos: string[] = [PHOTO], extra: Record<string, unknown> = {}) => ({
  id, quantity, productId: null, ...(bundle ? { bundle } : {}), card: defaultCardCustomization(),
  // The browser claims a price of 1 cent: the server ignores it.
  product: { kind: "CATALOG", productKind, productId, variantId, options: productKind === "MUG" ? { color: "Negro" } : {}, photos, name: id, detail: "", image: null, priceCents: 1, ...extra },
});
const mug = (instance?: string, bundle = true) => catalogLine("l-mug" + (instance || ""), "MUG", MUG, MUG_V, 1, bundle ? ref(I_MUG, instance) : null, [FRONT, BACK], { mugCrops: { front: crop, back: crop } });
const art = (instance?: string, bundle = true) => catalogLine("l-art" + (instance || ""), "WALL_ART", ART, ART_V, 1, bundle ? ref(I_ART, instance) : null);
const magnets = (instance?: string, quantity = 2, bundle = true) => catalogLine("l-mag" + (instance || ""), "MAGNET", MAG, null, quantity, bundle ? ref(I_MAG, instance) : null);
const fullPack = (instance?: string) => [mug(instance), art(instance), magnets(instance)];

const details = { name: "Ana López", email: "ana@example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES" as const, payment: "card" as const };

// Special Gift Bundle: 1 mug (15,00) + 1 wall art (25,00) + 2 magnets (8,00) = 56,00, sold for 45,00.
const bundleRow = (overrides: Record<string, unknown> = {}) => ({
  id: BUNDLE, slug: "special-gift-bundle", name: "Special Gift Bundle", description: null, imageUrl: null, priceCents: 4500, status: "ACTIVE", startsAt: null, endsAt: null, createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date(),
  items: [
    { id: I_MUG, bundleId: BUNDLE, productId: MUG, variantId: MUG_V, quantity: 1, sortOrder: 0, product: { id: MUG, name: "Taza", kind: "MUG", active: true, basePriceCents: 1999, images: [], variants: [{ id: MUG_V }, { id: MUG_V2 }] }, variant: { id: MUG_V, name: "11 oz", priceCents: 1500, active: true } },
    { id: I_ART, bundleId: BUNDLE, productId: ART, variantId: ART_V, quantity: 1, sortOrder: 1, product: { id: ART, name: "Arte de pared", kind: "WALL_ART", active: true, basePriceCents: 0, images: [], variants: [{ id: ART_V }] }, variant: { id: ART_V, name: "20 x 25 cm", priceCents: 2500, active: true } },
    { id: I_MAG, bundleId: BUNDLE, productId: MAG, variantId: null, quantity: 2, sortOrder: 2, product: { id: MAG, name: "Imanes", kind: "MAGNET", active: true, basePriceCents: 800, images: [], variants: [] }, variant: null },
  ],
  ...overrides,
});

const buy = (items: unknown[], extra: Record<string, unknown> = {}, key = "key-1") => createPendingOrder({ customerId: null, guestItems: items as never, input: { ...details, ...extra } as never, idempotencyKey: key, provider: "stripe" });
const orderItems = () => (state.order!.items as { create: Record<string, any>[] }).create;
const request = (route: (request: NextRequest) => Promise<Response>, items: unknown[], extra: Record<string, unknown> = {}, key = "key-1") =>
  route(new NextRequest("http://localhost/api/checkout", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ ...details, payment: route === stripeCheckout ? "card" : "paypal", ...extra, items }) }));
const stripeTotal = () => (state.session!.line_items as any[]).reduce((sum, item) => sum + item.price_data.unit_amount * item.quantity, 0) - (state.coupon?.amount_off ?? 0);

beforeEach(() => {
  Object.assign(process.env, { PAYPAL_CLIENT_ID: "test-client", PAYPAL_CLIENT_SECRET: "test-secret", PAYPAL_MODE: "sandbox" });
  Object.assign(state, { order: null, created: 0, existing: null, bundles: [bundleRow()], cartLines: [], customer: null, session: null, coupon: null, paypalBodies: [], discount: null, discountChecks: [] });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).includes("/oauth2/token")) return Response.json({ access_token: "t", expires_in: 3600 });
    if (init?.body) state.paypalBodies.push(JSON.parse(String(init.body)));
    return Response.json({ id: "PP1", status: "CREATED", links: [{ rel: "payer-action", href: "https://paypal.test/approve" }] });
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.PAYPAL_CLIENT_ID; delete process.env.PAYPAL_CLIENT_SECRET; delete process.env.PAYPAL_MODE; });

describe("a guest buys a complete pack", () => {
  it("pays the pack price: the saving is taken off the order, each product keeps its own normal price", async () => {
    const result = await buy(fullPack());
    expect(result.order.customerId).toBeNull();
    expect(state.order).toMatchObject({ subtotalCents: 5600, discountCents: 1100, shippingCents: 0, totalCents: 4500 });
    expect(orderItems().map((item) => [item.quantity, item.unitPriceCents])).toEqual([[1, 1500], [1, 2500], [2, 800]]);
    expect(result).toMatchObject({ bundleSavingsCents: 1100, bundleNames: ["Special Gift Bundle"], discountCents: 1100, totalCents: 4500 });
  });

  it("every product is its own order line for its own print shop, with its variant and customization; nothing is one 'bundle' product", async () => {
    await buy(fullPack());
    const items = orderItems();
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.productId)).toEqual([MUG, ART, MAG]);
    expect(items.map((item) => item.variantId)).toEqual([MUG_V, ART_V, undefined]);
    expect(items.map((item) => itemProvider({ personalization: item.personalization }))).toEqual(["PRINTFUL", "GELATO", "PRODIGI"]);
    // The customer's work travels with the line: the mug keeps both of its images and framings.
    expect(items[0].personalization.product).toMatchObject({ photos: [FRONT, BACK], mugCrops: { front: crop, back: crop }, options: { color: "Negro" } });
    // Three shops, so three separate print orders (the fulfilment groups lines by print shop).
    expect(new Set(items.map((item) => itemProvider({ personalization: item.personalization }))).size).toBe(3);
  });

  it("names every line with its pack and keeps the pack's details for the admin", async () => {
    await buy(fullPack());
    for (const item of orderItems()) {
      expect(item.name).toMatch(/^Pack «Special Gift Bundle» · /);
      expect(item.personalization.bundle).toMatchObject({ id: BUNDLE, name: "Special Gift Bundle", instance: "pack-aaaaaa", savingsCents: 1100 });
    }
    expect(orderItems().map((item) => item.personalization.bundle.itemId)).toEqual([I_MUG, I_ART, I_MAG]);
  });

  it("ignores the prices and the pack the browser claims", async () => {
    // The lines claim 1 cent each and a pack name; only the database decides.
    await buy(fullPack().map((line) => ({ ...line, productPriceCents: 1, productName: "Gratis", bundle: line.bundle && { ...line.bundle, name: "Everything free" } })));
    expect(state.order).toMatchObject({ subtotalCents: 5600, totalCents: 4500 });
    expect(orderItems()[0].name).toContain("Special Gift Bundle");
    expect(JSON.stringify(orderItems())).not.toContain("Everything free");
  });

  it("two copies of the pack get the saving twice", async () => {
    await buy([...fullPack("pack-aaaaaa"), ...fullPack("pack-bbbbbb")]);
    expect(state.order).toMatchObject({ subtotalCents: 11200, discountCents: 2200, totalCents: 9000 });
    expect(Array.from(new Set(orderItems().map((item) => item.personalization.bundle.instance)))).toEqual(["pack-aaaaaa", "pack-bbbbbb"]);
  });

  it("works in the same basket as other products", async () => {
    await buy([...fullPack(), magnets("solo", 1, false)]);
    expect(state.order).toMatchObject({ subtotalCents: 6400, discountCents: 1100, totalCents: 5300 });
    expect(orderItems().filter((item) => item.personalization.bundle)).toHaveLength(3);
    expect(orderItems().at(-1)!.name).not.toContain("Pack");
  });
});

describe("only a complete pack gets its price", () => {
  const noSaving = () => expect(state.order).toMatchObject({ discountCents: 0 });

  it("a pack with a product still missing is charged at the normal prices", async () => {
    await buy([mug(), magnets()]);
    expect(state.order).toMatchObject({ subtotalCents: 3100, discountCents: 0, totalCents: 3100 });
    expect(orderItems().every((item) => !item.personalization.bundle && !item.name.startsWith("Pack"))).toBe(true);
  });

  it("different quantities, another size or another product than the pack defines get no saving", async () => {
    await buy([mug(), art(), magnets("pack-aaaaaa", 1)]); noSaving();
    await buy([{ ...mug(), product: { ...mug().product, variantId: MUG_V2 } }, art(), magnets()], {}, "k2"); noSaving();
    await buy([mug(), art(), magnets(), magnets("pack-aaaaaa", 1)].map((line, index) => (index === 3 ? { ...line, id: "extra" } : line)), {}, "k3"); noSaving();
  });

  it("a pack that is switched off, expired or removed is charged at the normal prices", async () => {
    for (const [index, row] of [bundleRow({ status: "DRAFT" }), bundleRow({ status: "ARCHIVED" }), bundleRow({ endsAt: new Date("2026-01-01T00:00:00Z") }), bundleRow({ startsAt: new Date("2099-01-01T00:00:00Z") })].entries()) {
      state.bundles = [row];
      await buy(fullPack(), {}, `off-${index}`);
      expect(state.order).toMatchObject({ subtotalCents: 5600, discountCents: 0, totalCents: 5600 });
    }
    state.bundles = [];
    await buy(fullPack(), {}, "gone");
    expect(state.order).toMatchObject({ discountCents: 0, totalCents: 5600 });
  });

  it("a pack whose product was switched off is not honoured", async () => {
    state.bundles = [bundleRow({ items: bundleRow().items.map((item) => (item.id === I_MAG ? { ...item, product: { ...item.product, active: false } } : item)) })];
    await buy(fullPack());
    noSaving();
  });

  it("a product that is no longer sold stops the checkout, pack or not", async () => {
    await expect(buy([{ ...mug(), product: { ...mug().product, variantId: "cm00000000000000000gonevar1" } }, art(), magnets()])).rejects.toThrow(/ya no está disponible/);
    expect(state.order).toBeNull();
  });
});

describe("delivery, island charges and discount codes with a pack", () => {
  it("delivery follows what is paid for the products: a pack that brings the total under the free-delivery amount pays delivery", async () => {
    // Products on their own: 56,00 (free delivery from 30,00). The pack costs 29,00.
    state.bundles = [bundleRow({ priceCents: 2900 })];
    await buy(fullPack());
    expect(state.order).toMatchObject({ subtotalCents: 5600, discountCents: 2700, shippingCents: 500, totalCents: 5600 - 2700 + 500 });
  });

  it("delivery is charged once for the whole order, not once per product or per print shop", async () => {
    state.bundles = [bundleRow({ priceCents: 2900 })];
    await buy(fullPack());
    expect(state.order!.shippingCents).toBe(500);
  });

  it("an island address pays the print shop's charge once per shipment: one for Gelato, none for the shops without one", async () => {
    await buy(fullPack(), { postalCode: "35001", city: "Las Palmas" });
    // Gelato to the Canary Islands: 12,00. Printful and Prodigi: nothing. Delivery is free at the pack price.
    expect(state.order).toMatchObject({ shippingCents: 1200, discountCents: 1100, totalCents: 5600 + 1200 - 1100 });
  });

  it("a discount code comes on top of the pack saving, and is worked out on what is paid for the products", async () => {
    state.discount = { id: "d1", code: "HOLA10", active: true, percentage: 10, amountCents: null, expiresAt: null, minOrderCents: null, maxUses: null, usedCount: 0 };
    await buy(fullPack(), { discountCode: "hola10" });
    // 10 % of (45,00 for the products + 0 delivery) = 4,50, besides the pack's 11,00.
    expect(state.order).toMatchObject({ subtotalCents: 5600, discountCents: 1100 + 450, totalCents: 5600 - 1550 });
    expect(state.order!.discountUsages).toEqual({ create: { discountId: "d1" } });
  });

  it("a pack on its own, without a code, creates no discount usage", async () => {
    await buy(fullPack());
    expect(state.order!.discountUsages).toBeUndefined();
  });
});

describe("a signed-in customer buys a pack", () => {
  it("uses the lines of their account cart, including the pack they belong to", async () => {
    state.customer = { id: "c1" };
    state.cartLines = fullPack().map((line, index) => ({ id: `cl${index}`, quantity: line.quantity, productId: null, customerId: "c1", payload: { product: line.product, productId: null, card: line.card, bundle: line.bundle }, createdAt: new Date(index) }));
    const result = await createPendingOrder({ customerId: "c1", input: { ...details } as never, idempotencyKey: "k-reg", provider: "stripe" });
    expect(result.order.customerId).toBe("c1");
    expect(state.order).toMatchObject({ subtotalCents: 5600, discountCents: 1100, totalCents: 4500, cartLineIds: ["cl0", "cl1", "cl2"] });
    expect(orderItems()[0].personalization.bundle).toMatchObject({ id: BUNDLE, savingsCents: 1100 });
  });
});

describe("payments show the same amounts as the order", () => {
  it("Stripe: each product at its normal price and the pack saving as the discount, adding up to the order total", async () => {
    const response = await request(stripeCheckout, fullPack());
    expect(response.status).toBe(200);
    expect(state.session!.line_items.map((item: any) => [item.price_data.unit_amount, item.quantity])).toEqual([[1500, 1], [2500, 1], [800, 2]]);
    expect(state.coupon).toMatchObject({ amount_off: 1100, currency: "eur", name: "Pack", max_redemptions: 1 });
    expect(state.session!.discounts).toEqual([{ coupon: "co_1" }]);
    expect(stripeTotal()).toBe(state.order!.totalCents);
    expect(state.session!.line_items[0].price_data.product_data.name).toMatch(/^Pack «Special Gift Bundle» · /);
  });

  it("Stripe with a discount code too: one coupon for both, named after both", async () => {
    state.discount = { id: "d1", code: "HOLA10", active: true, percentage: 10, amountCents: null, expiresAt: null, minOrderCents: null, maxUses: null, usedCount: 0 };
    await request(stripeCheckout, fullPack(), { discountCode: "HOLA10" });
    expect(state.coupon).toMatchObject({ amount_off: 1550, name: "Pack + Descuento HOLA10", metadata: { code: "HOLA10" } });
    expect(stripeTotal()).toBe(state.order!.totalCents);
  });

  it("Stripe without a pack is as it always was (no 'Pack' coupon)", async () => {
    await request(stripeCheckout, [mug(undefined, false), magnets(undefined, 2, false)]);
    expect(state.coupon).toBeNull();
    expect(state.session!.discounts).toBeUndefined();
    expect(stripeTotal()).toBe(state.order!.totalCents);
  });

  it("PayPal: the items, the discount and the total add up", async () => {
    const response = await request(paypalCheckout, fullPack());
    expect(response.status).toBe(200);
    const amount = state.paypalBodies.at(-1)!.purchase_units[0].amount;
    expect(amount).toMatchObject({ value: "45.00", breakdown: { item_total: { value: "56.00" }, discount: { value: "11.00" }, shipping: { value: "0.00" } } });
  });

  it("a retried payment attempt returns the order already made, so the pack is not charged twice", async () => {
    await request(stripeCheckout, fullPack(), {}, "same-key");
    expect(state.created).toBe(1);
    state.existing = { ...state.order, id: "o-new", number: "CM-9", payments: [{ id: "p1", stripeCheckoutId: "cs_1" }] };
    const retried = await request(stripeCheckout, fullPack(), {}, "same-key");
    expect(retried.status).toBe(200);
    expect(state.created).toBe(1);
  });
});

describe("the cart and checkout pages ask the server for the saving", () => {
  const ask = async (items: unknown[], extra: Record<string, unknown> = {}) => (await quote(new Request("http://localhost/api/catalog/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items, ...extra }) }))).json();

  it("reports the complete pack with its saving, and the lines at their normal prices", async () => {
    const body = await ask(fullPack());
    expect(body.bundleSavingsCents).toBe(1100);
    expect(body.bundles).toEqual([expect.objectContaining({ id: BUNDLE, name: "Special Gift Bundle", instance: "pack-aaaaaa", complete: true, issue: null, regularCents: 5600, bundleCents: 4500, savingsCents: 1100, lineIds: ["l-mug", "l-art", "l-mag"] })]);
    expect(body.lines.map((line: any) => line.unitPriceCents)).toEqual([1500, 2500, 800]);
  });

  it("tells the customer what is missing from an unfinished pack", async () => {
    const body = await ask([mug(), art()]);
    expect(body.bundleSavingsCents).toBe(0);
    expect(body.bundles[0]).toMatchObject({ complete: false, issue: "missing", savingsCents: 0 });
  });

  it("says when a pack is no longer available", async () => {
    state.bundles = [];
    const body = await ask(fullPack());
    expect(body.bundles[0]).toMatchObject({ complete: false, issue: "unavailable" });
    expect(body.bundleSavingsCents).toBe(0);
  });

  it("checks a discount code against the same amount the order will use", async () => {
    state.discount = { id: "d1", code: "HOLA10", active: true, percentage: 10, amountCents: null, expiresAt: null, minOrderCents: null, maxUses: null, usedCount: 0 };
    const body = await ask(fullPack(), { discountCode: "HOLA10" });
    expect(body.discount).toMatchObject({ valid: true, discountCents: 450 });
    expect(body.bundleSavingsCents).toBe(1100);
    // The checkout then charges exactly this on top of the pack saving.
    await buy(fullPack(), { discountCode: "HOLA10" });
    expect(state.order!.discountCents).toBe(1100 + body.discount.discountCents);
  });

  it("includes the islands' charge in the same answer, and never names a print shop", async () => {
    const body = await ask(fullPack(), { destination: { country: "ES", postalCode: "35001" } });
    expect(body.surcharges).toEqual([{ region: "CANARY_ISLANDS", amountCents: 1200, label: "Suplemento envío a Canarias" }]);
    expect(JSON.stringify(body)).not.toMatch(/GELATO|PRINTFUL|PRODIGI|PRINTEERS/);
  });

  it("without a pack the answer has no saving", async () => {
    const body = await ask([mug(undefined, false)]);
    expect(body).toMatchObject({ bundles: [], bundleSavingsCents: 0 });
  });
});
