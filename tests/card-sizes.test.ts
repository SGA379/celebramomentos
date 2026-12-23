// Card sizes: Small (8,90 €) and A5 (9,90 €). Priced and stored by the real cart/checkout code
// (only the database is a stand-in), carried to the print shop as each size's own Prodigi SKU.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ order: null as null | Record<string, any>, sizePrices: null as null | Record<string, number> }));

vi.mock("@/lib/server/prisma", () => {
  const db = {
    order: { findUnique: async () => null, create: async ({ data }: any) => { state.order = data; return { ...data, id: "o1", number: "CM-1", payments: [{ id: "p1" }] }; } },
    // A Card product from admin → Products (8,90 €), attached to the cart line by productId.
    product: { findFirst: async ({ where }: any) => (where.id === "cm0000000000000000000crd01" && where.kind === "POSTCARD" ? { basePriceCents: 890, name: "Tarjeta collage" } : null) },
    // The Collage template as seeded from lib/data.ts: 8,90 €.
    postcardTemplate: {
      upsert: async () => ({}),
      findFirst: async ({ where }: any) => (where.slug === "template-2" ? { priceCents: 890 } : null),
      findMany: async ({ where }: any) => where.slug.in.map((slug: string) => ({ id: `t-${slug}`, slug, name: slug })),
    },
    shippingMethod: { upsert: async () => ({}), findMany: async () => [] },
    siteSetting: { findUnique: async ({ where }: any) => (where.key === "card_size_prices" ? (state.sizePrices ? { value: JSON.stringify(state.sizePrices) } : null) : { id: "seeded" }) },
    bundle: { findMany: async () => [] },
    discount: { findUnique: async () => null },
  };
  return { prisma: { ...db, $transaction: async (work: any) => (typeof work === "function" ? work(db) : Promise.all(work)) } };
});
vi.mock("@/lib/server/auth", () => ({ getCustomerSession: async () => null }));

import { POST as quote } from "@/app/api/catalog/quote/route";
import { CARD_SIZES, DEFAULT_CARD_SIZE, DEFAULT_CARD_SIZE_PRICES, cardSizeText } from "@/lib/data";
import { getCartItemUnitTotal } from "@/lib/cart";
import { mapOrderItem } from "@/lib/pod/catalog";
import { createPendingOrder, parseCheckoutRequest } from "@/lib/server/checkout";
import { parseCardSizePrices } from "@/lib/server/settings";
import { defaultCardCustomization, saveCartItem, removeCartItem, setSize, store } from "@/lib/store";

type Size = "5x7" | "A5";
const line = (size: Size, id = "l1", quantity = 1) => ({ id, quantity, productId: null, bundle: null, product: null, card: { ...defaultCardCustomization(), templateId: "template-2", size, photoDataUrls: ["https://res.cloudinary.com/demo/image/upload/v1/a.jpg", null, null, null] } });
const details = { name: "Ana López", email: "ana@example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES" as const, payment: "card" as const };
const buy = async (items: unknown[]) => {
  const request = parseCheckoutRequest({ ...details, items }, { customer: null });
  await createPendingOrder({ ...request, idempotencyKey: "k", provider: "stripe" });
  return (state.order!.items as { create: Record<string, any>[] }).create;
};
const ask = async (items: unknown[]) => (await quote(new Request("http://localhost/api/catalog/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) }))).json();

beforeEach(() => Object.assign(state, { order: null, sizePrices: null }));

describe("the two card sizes", () => {
  it("are Small and A5, Small first and selected by default", () => {
    expect(CARD_SIZES.map((size) => size.label)).toEqual(["Small", "A5"]);
    expect(DEFAULT_CARD_SIZE).toBe("5x7");
    expect(cardSizeText("5x7")).toContain("Small");
    expect(cardSizeText("A5")).toBe("A5 · 14,8 × 21 cm");
  });

  it("cost 8,90 € and 9,90 € with the template's 8,90 € and the default size prices", () => {
    expect(DEFAULT_CARD_SIZE_PRICES).toEqual({ "5x7": 0, A5: 100 });
    expect(getCartItemUnitTotal(line("5x7") as any, 8.9, DEFAULT_CARD_SIZE_PRICES)).toBeCloseTo(8.9, 2);
    expect(getCartItemUnitTotal(line("A5") as any, 8.9, DEFAULT_CARD_SIZE_PRICES)).toBeCloseTo(9.9, 2);
  });

  it("can still be re-priced from admin → Settings", () => {
    expect(parseCardSizePrices(JSON.stringify({ "5x7": 0, A5: 150 }))).toEqual({ "5x7": 0, A5: 150 });
    expect(parseCardSizePrices(JSON.stringify({ A4: 100 }))).toBeNull();
  });
});

describe("what admin → Settings stores", () => {
  const withSizePrices = async (stored: Record<string, number> | null) => { state.sizePrices = stored; return (await ask([line("A5")])).lines[0].unitPriceCents; };

  it("nothing stored: A5 is 9,90 €. Anything stored is the admin's choice and wins, including 0 — so an old 0 / 0 row would show A5 at 8,90 € until A5 is set to 1,00 in Settings", async () => {
    expect(await withSizePrices(null)).toBe(990);
    expect(await withSizePrices({ "5x7": 0, A5: 100 })).toBe(990);
    expect(await withSizePrices({ "5x7": 0, A5: 0 })).toBe(890);
    expect(await withSizePrices({ "5x7": 0, A5: 250 })).toBe(1140);
  });

  it("a row that only names Small keeps the A5 default", async () => {
    expect(await withSizePrices({ "5x7": 0 })).toBe(990);
  });
});

describe("a card attached to an admin Card product", () => {
  const productLine = (size: Size) => ({ ...line(size), productId: "cm0000000000000000000crd01" });
  it("is priced as the product's price plus the size, and stores the size's SKU", async () => {
    expect((await ask([productLine("5x7")])).lines[0].unitPriceCents).toBe(890);
    expect((await ask([productLine("A5")])).lines[0].unitPriceCents).toBe(990);
    const [item] = await buy([productLine("A5")]);
    expect(state.order).toMatchObject({ subtotalCents: 990 });
    expect(item.personalization).toMatchObject({ cardSize: "A5", sku: "CLASSIC-GRE-FEDR-A5-BLA" });
  });
});

describe("cart", () => {
  it("keeps the chosen size on the line; editing and removing lines works", () => {
    const small = line("5x7", "cart-small");
    const a5 = line("A5", "cart-a5");
    store.dispatch(saveCartItem({ id: "cart-small", card: small.card }));
    store.dispatch(saveCartItem({ id: "cart-a5", card: a5.card }));
    let items = store.getState().cart.items;
    expect(items.find((item) => item.id === "cart-small")!.card.size).toBe("5x7");
    expect(items.find((item) => item.id === "cart-a5")!.card.size).toBe("A5");
    // Editing a line to the other size replaces it in place.
    store.dispatch(saveCartItem({ id: "cart-small", card: { ...small.card, size: "A5" } }));
    expect(store.getState().cart.items.find((item) => item.id === "cart-small")!.card.size).toBe("A5");
    store.dispatch(removeCartItem("cart-a5"));
    items = store.getState().cart.items;
    expect(items.map((item) => item.id)).toEqual(["cart-small"]);
    store.dispatch(removeCartItem("cart-small"));
  });

  it("falls back to Small for a size that no longer exists, and the picker's action sets either size", () => {
    store.dispatch(saveCartItem({ id: "old", card: { ...line("5x7").card, size: "A4" as any } }));
    expect(store.getState().cart.items.find((item) => item.id === "old")!.card.size).toBe("5x7");
    store.dispatch(removeCartItem("old"));
    store.dispatch(setSize("A5"));
    expect(store.getState().cart.card.size).toBe("A5");
    store.dispatch(setSize("5x7"));
    expect(store.getState().cart.card.size).toBe("5x7");
  });
});

describe("quote, checkout and the stored order", () => {
  it("Small: 8,90 € in the quote, the order total, the line and the print product", async () => {
    const quoted = await ask([line("5x7")]);
    expect(quoted.lines[0].unitPriceCents).toBe(890);
    const [item] = await buy([line("5x7")]);
    expect(state.order).toMatchObject({ subtotalCents: 890 });
    expect(item).toMatchObject({ unitPriceCents: 890, name: expect.stringContaining("Small") });
    expect(item.personalization).toMatchObject({ cardSize: "5x7", provider: "PRODIGI", sku: "CLASSIC-GRE-FEDR-7X5-BLA" });
  });

  it("A5: 9,90 € in the quote, the order total, the line and the print product", async () => {
    const quoted = await ask([line("A5")]);
    expect(quoted.lines[0].unitPriceCents).toBe(990);
    const [item] = await buy([line("A5")]);
    expect(state.order).toMatchObject({ subtotalCents: 990 });
    expect(item).toMatchObject({ unitPriceCents: 990, name: expect.stringContaining("A5") });
    expect(item.personalization).toMatchObject({ cardSize: "A5", provider: "PRODIGI", sku: "CLASSIC-GRE-FEDR-A5-BLA" });
  });

  it("one of each is charged once each (no duplicated surcharge), quantities multiply the right price", async () => {
    await buy([line("5x7", "a", 2), line("A5", "b", 3)]);
    expect(state.order).toMatchObject({ subtotalCents: 2 * 890 + 3 * 990 });
  });

  it("a size the server does not know is refused rather than priced", async () => {
    const quoted = await ask([line("A4" as Size)]);
    expect(quoted.lines?.[0]?.error ?? quoted.error).toBeTruthy();
  });

  it("the stored order's size and SKU reach the print shop mapping as that size's own print file", async () => {
    for (const [size, sku, width] of [["5x7", "CLASSIC-GRE-FEDR-7X5-BLA", 6120], ["A5", "CLASSIC-GRE-FEDR-A5-BLA", 7086]] as const) {
      const [item] = await buy([line(size)]);
      const { cardSize, sku: stored } = item.personalization;
      const mapped = mapOrderItem({ kind: "POSTCARD", provider: "PRODIGI", productName: item.name, variantName: null, podSku: null, options: {}, photoCount: 1, cardSize, cardSku: stored });
      expect(mapped.issues).toEqual([]);
      expect(mapped.units[0].productRef).toBe(sku);
      expect(mapped.units[0].specs[0]).toMatchObject({ kind: "pages", width });
    }
  });
});
