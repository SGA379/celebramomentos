// Cards in a promotional pack: priced by the real catalogue code (product price + card size), the same in the quote
// and in the order, and stored like any other card so it goes to the same print shop. Only the database is a stand-in.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ order: null as null | Record<string, any>, bundles: [] as any[], templates: [] as string[], sizePrices: null as null | Record<string, number> }));

const CARD = "cm0000000000000000000crd01"; const MAG = "cm0000000000000000000mag01";
const BUNDLE = "cm00000000000000000bundle1"; const I_CARD = "cm0000000000000000000item1"; const I_MAG = "cm0000000000000000000item2";

vi.mock("@/lib/server/prisma", () => {
  const products: Record<string, any> = {
    cm0000000000000000000crd01: { id: "cm0000000000000000000crd01", name: "Tarjeta collage", kind: "POSTCARD", basePriceCents: 890, metadata: { provider: "PRODIGI", templateSlug: "template-2" }, variants: [], options: [], images: [] },
    cm0000000000000000000mag01: { id: "cm0000000000000000000mag01", name: "Imán", kind: "MAGNET", basePriceCents: 1200, metadata: { provider: "PRODIGI" }, variants: [], options: [], images: [] },
  };
  const db = {
    order: { findUnique: async () => null, create: async ({ data }: any) => { state.order = data; return { ...data, id: "o1", number: "CM-1", payments: [{ id: "p1" }] }; } },
    product: { findFirst: async ({ where }: any) => (products[where.id]?.kind === where.kind ? products[where.id] : null) },
    postcardTemplate: {
      upsert: async () => ({}),
      findFirst: async ({ where }: any) => (state.templates.includes(where.slug) ? { priceCents: 700 } : null),
      findMany: async ({ where }: any) => where.slug.in.filter((slug: string) => state.templates.includes(slug)).map((slug: string) => ({ id: `t-${slug}`, slug, name: slug })),
    },
    shippingMethod: { upsert: async () => ({}), findMany: async () => [] },
    siteSetting: { findUnique: async ({ where }: any) => (where.key === "card_size_prices" ? (state.sizePrices ? { value: JSON.stringify(state.sizePrices) } : null) : { id: "seeded" }) },
    bundle: { findMany: async ({ where }: any) => state.bundles.filter((row) => row.status === where.status && (!where.id?.in || where.id.in.includes(row.id))) },
    discount: { findUnique: async () => null },
  };
  return { prisma: { ...db, $transaction: async (work: any) => (typeof work === "function" ? work(db) : Promise.all(work)) } };
});
vi.mock("@/lib/server/auth", () => ({ getCustomerSession: async () => null }));

import { POST as quote } from "@/app/api/catalog/quote/route";
import { itemProvider } from "@/lib/server/orders";
import { createPendingOrder, parseCheckoutRequest } from "@/lib/server/checkout";
import { defaultCardCustomization } from "@/lib/store";

const ref = (itemId: string) => ({ id: BUNDLE, itemId, instance: "pack-aaaaaa", name: "Pack" });
const card = (size: "5x7" | "A5" = "5x7", extra: Record<string, unknown> = {}) => ({ id: "l-card", quantity: 1, productId: CARD, bundle: ref(I_CARD), product: null, card: { ...defaultCardCustomization(), templateId: "template-2", size, photoDataUrls: ["https://res.cloudinary.com/demo/image/upload/v1/a.jpg", null, null, null] }, ...extra });
const magnet = () => ({ id: "l-mag", quantity: 1, productId: null, bundle: ref(I_MAG), card: defaultCardCustomization(), product: { kind: "CATALOG", productKind: "MAGNET", productId: MAG, variantId: null, options: {}, photos: ["https://res.cloudinary.com/demo/image/upload/v1/b.jpg"], name: "x", detail: "", image: null, priceCents: 1 } });
const details = { name: "Ana López", email: "ana@example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES" as const, payment: "card" as const };

// As the browser sends it: through the real guest checkout validation.
const buy = async (items: unknown[]) => {
  const request = parseCheckoutRequest({ ...details, items }, { customer: null });
  const result = await createPendingOrder({ ...request, idempotencyKey: "k", provider: "stripe" });
  return { result, lines: (state.order!.items as { create: Record<string, any>[] }).create };
};
const ask = async (items: unknown[]) => (await quote(new Request("http://localhost/api/catalog/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) }))).json();

// A collage card (8,90) + a magnet (12,00) = 20,90, sold for 17,90.
beforeEach(() => Object.assign(state, {
  order: null, templates: ["template-2", "template-3"], sizePrices: null,
  bundles: [{
    id: BUNDLE, slug: "pack", name: "Tarjeta + imán", description: null, imageUrl: null, priceCents: 1790, status: "ACTIVE", startsAt: null, endsAt: null, createdAt: new Date("2026-12-01"), updatedAt: new Date(),
    items: [
      { id: I_CARD, bundleId: BUNDLE, productId: CARD, variantId: null, quantity: 1, sortOrder: 0, variant: null, product: { id: CARD, name: "Tarjeta collage", kind: "POSTCARD", active: true, basePriceCents: 890, metadata: { templateSlug: "template-2" }, images: [], variants: [] } },
      { id: I_MAG, bundleId: BUNDLE, productId: MAG, variantId: null, quantity: 1, sortOrder: 1, variant: null, product: { id: MAG, name: "Imán", kind: "MAGNET", active: true, basePriceCents: 1200, metadata: null, images: [], variants: [] } },
    ],
  }],
}));

describe("a card in a pack", () => {
  it("a guest pays the pack price, and the quote says the same as the order", async () => {
    const quoted = await ask([card(), magnet()]);
    expect(quoted.bundles[0]).toMatchObject({ complete: true, regularCents: 2090, bundleCents: 1790, savingsCents: 300 });
    const { result } = await buy([card(), magnet()]);
    expect(state.order).toMatchObject({ subtotalCents: 2090, discountCents: 300, customerId: null });
    expect(result.bundleSavingsCents).toBe(quoted.bundleSavingsCents);
  });

  it("the card is stored as a card: its design, its size's print product, its print shop, and the pack it came from", async () => {
    const { lines } = await buy([card(), magnet()]);
    expect(lines[0]).toMatchObject({ productId: CARD, templateId: "t-template-2", unitPriceCents: 890, name: expect.stringMatching(/^Pack «Tarjeta \+ imán» · Tarjeta collage/) });
    expect(lines[0].personalization).toMatchObject({ templateSlug: "template-2", cardSize: "5x7", provider: "PRODIGI", sku: "CLASSIC-GRE-FEDR-7X5-BLA", bundle: { id: BUNDLE, itemId: I_CARD, instance: "pack-aaaaaa", savingsCents: 300 } });
    expect(lines[0].personalization.card.photoDataUrls[0]).toContain("/a.jpg");
    expect(itemProvider({ personalization: lines[0].personalization })).toBe("PRODIGI");
    expect(lines[1].personalization.bundle).toMatchObject({ itemId: I_MAG });
  });

  it("a dearer card size is paid on top of the pack price, so the saving stays the promised one", async () => {
    state.sizePrices = { "5x7": 0, A5: 200 };
    const quoted = await ask([card("A5"), magnet()]);
    expect(quoted.bundles[0]).toMatchObject({ complete: true, regularCents: 2290, bundleCents: 1990, savingsCents: 300 });
    await buy([card("A5"), magnet()]);
    expect(state.order).toMatchObject({ subtotalCents: 2290, discountCents: 300 });
  });

  it("another card than the pack's, or one whose template is switched off, gets no pack price", async () => {
    // A card started from a template, without the pack's card product.
    expect((await ask([card("5x7", { productId: null }), magnet()])).bundles[0]).toMatchObject({ complete: false, issue: "mismatch", savingsCents: 0 });
    state.templates = ["template-3"];
    const off = await ask([card(), magnet()]);
    expect(off.bundleSavingsCents).toBe(0);
    expect(off.lines[0].error).toBeTruthy();
  });
});
