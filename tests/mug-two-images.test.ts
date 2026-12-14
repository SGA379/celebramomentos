// The two-sided mug: the customer uploads a different image for the front and for the back, each with its own
// framing. Checked with the real server pricing and order creation (only the database is stubbed): both
// image references and both framings reach the stored order, a guest can buy it, and the print shop mapping
// reads the two images as the two sides of the wrap.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  order: null as null | Record<string, any>,
  product: null as null | Record<string, any>,
}));

vi.mock("@/lib/server/prisma", () => {
  const db = {
    order: { create: async ({ data }: { data: Record<string, any> }) => { state.order = data; return { ...data, id: "o-1", number: "CM-1", payments: [{ id: "p1" }] }; } },
    product: { findFirst: async () => state.product },
    postcardTemplate: { upsert: async () => ({}), findMany: async () => [], findFirst: async () => null },
    shippingMethod: { upsert: async () => ({}), findMany: async () => [] },
    siteSetting: { findUnique: async () => ({ id: "seeded" }), findMany: async () => [] },
    cartLine: { findMany: async () => [] },
    discount: { upsert: async () => ({}) },
  };
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => work(db) } };
});

import { mapOrderItem } from "@/lib/pod/catalog";
import { createPendingOrder } from "@/lib/server/checkout";
import { resolveCartLine } from "@/lib/server/catalog";
import { cartLineSchema } from "@/lib/server/validation";
import { cartItemFromInput } from "@/lib/server/cart";
import { defaultCardCustomization, type CartItem } from "@/lib/store";

const PRODUCT_ID = "cm0000000000000000000mug1";
const VARIANT_ID = "cm0000000000000000000var1";
const FRONT = "https://res.cloudinary.com/demo/image/upload/v1/customer/front.jpg";
const BACK = "https://res.cloudinary.com/demo/image/upload/v1/customer/back.jpg";
const FRONT_CROP = { zoom: 1.6, x: 0.3, y: 0.7 };
const BACK_CROP = { zoom: 1.1, x: 0.5, y: 0.4 };

const mugLine = (overrides: Record<string, unknown> = {}, photos: (string | null)[] = [FRONT, BACK]): CartItem => ({
  id: "cart-item-mug",
  quantity: 2,
  productId: null,
  card: defaultCardCustomization(),
  product: { kind: "CATALOG", productKind: "MUG", productId: PRODUCT_ID, variantId: VARIANT_ID, options: { color: "Negro" }, photos, name: "Taza", detail: "", image: null, priceCents: 1, crop: FRONT_CROP, mugCrops: { front: FRONT_CROP, back: BACK_CROP }, ...overrides } as CartItem["product"],
});
const details = { name: "Ana López", email: "ana@example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES" as const, payment: "card" as const };

beforeEach(() => {
  state.order = null;
  state.product = { id: PRODUCT_ID, kind: "MUG", active: true, name: "Taza personalizada", basePriceCents: 1200, metadata: null, options: [], images: [], variants: [{ id: VARIANT_ID, name: "11 oz (325 mL)", priceCents: 1500, attributes: {}, active: true }] };
});

describe("a two-sided mug on the server", () => {
  it("keeps the front and the back image and the framing of each side, priced from the database", async () => {
    const resolved = await resolveCartLine(mugLine());
    expect(resolved.unitPriceCents).toBe(1500);
    expect(resolved.product?.photos).toEqual([FRONT, BACK]);
    expect(resolved.product?.mugCrops).toEqual({ front: FRONT_CROP, back: BACK_CROP });
  });

  it("refuses a mug with only one of the two images", async () => {
    await expect(resolveCartLine(mugLine({}, [FRONT, null]))).rejects.toThrow(/frontal.*trasera/);
    await expect(resolveCartLine(mugLine({}, [null, BACK]))).rejects.toThrow(/frontal.*trasera/);
    await expect(resolveCartLine(mugLine({}, [FRONT]))).rejects.toThrow(/frontal.*trasera/);
  });

  it("still accepts a mug saved before the two-sided studio (one image, no framing per side)", async () => {
    const resolved = await resolveCartLine(mugLine({ mugCrops: null }, [FRONT]));
    expect(resolved.product?.photos).toEqual([FRONT]);
  });

  it("the cart line format carries both images and both framings", () => {
    const parsed = cartLineSchema.parse({ id: "cart-item-mug", quantity: 1, productId: null, card: defaultCardCustomization(), product: mugLine().product });
    expect(cartItemFromInput(parsed).product).toMatchObject({ photos: [FRONT, BACK], mugCrops: { front: FRONT_CROP, back: BACK_CROP } });
  });
});

describe("a guest buying a two-sided mug", () => {
  it("saves both image references, both framings and the colour with the order item, for the print shop", async () => {
    const result = await createPendingOrder({ customerId: null, guestItems: [mugLine()], input: details as never, idempotencyKey: "k1", provider: "stripe" });
    expect(result.order.customerId).toBeNull();
    const [item] = (state.order!.items as { create: Record<string, any>[] }).create;
    expect(item).toMatchObject({ quantity: 2, unitPriceCents: 1500, productId: PRODUCT_ID, variantId: VARIANT_ID });
    expect(item.personalization.product).toMatchObject({ productKind: "MUG", photos: [FRONT, BACK], mugCrops: { front: FRONT_CROP, back: BACK_CROP }, options: { color: "Negro" } });
    expect(state.order!.subtotalCents).toBe(3000);
  });

  it("a guest cannot place a two-sided mug with a missing image", async () => {
    await expect(createPendingOrder({ customerId: null, guestItems: [mugLine({}, [FRONT, null])], input: details as never, idempotencyKey: "k2", provider: "stripe" })).rejects.toThrow(/frontal.*trasera/);
    expect(state.order).toBeNull();
  });
});

describe("the mug sent to the print shop", () => {
  const ctx = { kind: "MUG", provider: "PRINTFUL" as const, productName: "Taza", variantName: "11 oz (325 mL)", podSku: null, options: { color: "Negro" }, photoCount: 2, cardSize: null, cardSku: null };

  it("reads the two images as the front and the back of one wrap file, each with its own framing", () => {
    const result = mapOrderItem({ ...ctx, mugCrops: { front: FRONT_CROP, back: BACK_CROP } });
    expect(result.issues).toEqual([]);
    expect(result.units).toHaveLength(1);
    expect(result.units[0].specs).toEqual([expect.objectContaining({ kind: "mug", photoIndex: 0, backPhotoIndex: 1, width: 2700, height: 1050, crop: FRONT_CROP, backCrop: BACK_CROP })]);
  });

  it("a mug saved before the two-sided studio keeps repeating its single image", () => {
    const result = mapOrderItem({ ...ctx, photoCount: 1, mugCrops: null });
    expect(result.units[0].specs[0]).toMatchObject({ kind: "photo", photoIndex: 0, repeat: true });
  });
});
