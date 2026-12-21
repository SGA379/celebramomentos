// The position and zoom a customer gives each calendar photo must reach the print file: studio → browser cart →
// account cart → guest or registered checkout → saved order → print order. The real store, validation, pricing,
// order and planning code runs; only the database and the PDF rendering are stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CLOUD = "https://res.cloudinary.com/demo/image/upload/v1/celebramomentos/customer_upload/";
const state = vi.hoisted(() => ({
  order: null as null | Record<string, any>,
  cartLines: [] as Record<string, any>[],
  rendered: [] as Record<string, any>[],
  missing: new Set<string>(),
  size: { width: 1832, height: 4080 },
}));

vi.mock("@/lib/server/prisma", () => {
  const variant = { id: "cm0000000000000000000var1", name: "A4 (21 x 29.7 cm)", priceCents: 2299, attributes: {}, active: true };
  const db = {
    order: {
      create: async ({ data }: { data: Record<string, any> }) => { state.order = data; return { ...data, id: "o-1", number: "CM-1", payments: [{ id: "p1" }] }; },
      findUnique: async () => ({ shippingAddress: { country: "ES" } }),
    },
    product: { findFirst: async ({ where }: { where: { kind?: string } }) => ({ id: "cm0000000000000000000cal1", kind: where.kind, active: true, name: "Calendario", basePriceCents: 2299, metadata: { provider: "GELATO" }, options: [], images: [], variants: where.kind === "CALENDAR" ? [variant] : [{ ...variant, name: "11 oz (325 mL)" }] }) },
    productVariant: { findUnique: async () => variant },
    postcardTemplate: { upsert: async () => ({}), findMany: async () => [], findFirst: async () => null },
    shippingMethod: { upsert: async () => ({}), findMany: async () => [] },
    siteSetting: { findUnique: async () => ({ id: "seeded" }), findMany: async () => [] },
    cartLine: { findMany: async () => state.cartLines },
    discount: { upsert: async () => ({}) },
    asset: { findMany: async ({ where }: { where: { url: { in: string[] } } }) => where.url.in.filter((url) => url.includes("customer_upload") && !state.missing.has(url)).map((url) => ({ url, kind: "CUSTOMER_UPLOAD", mimeType: "image/jpeg", metadata: state.size })) },
  };
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => work(db) } };
});
vi.mock("@/lib/pod/print-files", async (original) => ({
  ...(await original<typeof import("@/lib/pod/print-files")>()),
  renderCalendarFile: async (input: Record<string, any>) => { state.rendered.push(input); return { url: "https://res.cloudinary.com/demo/raw/upload/v2/calendar.pdf", pages: 14, bytes: 1000, md5: "m", dpi: 300, quality: 75, maxBytes: 10_485_760 }; },
  pdfDeliverable: async () => ({ ok: true }),
}));

import { CALENDAR_PDF_VERSION } from "@/lib/pod/calendar-pdf";
import { planItem } from "@/lib/pod/fulfillment";
import type { PhotoFrame } from "@/lib/photo-frame";
import { cartItemFromInput, cartLineFingerprint, toCartItem } from "@/lib/server/cart";
import { resolveCartLine } from "@/lib/server/catalog";
import { createPendingOrder } from "@/lib/server/checkout";
import { cartLineSchema, guestCheckoutSchema } from "@/lib/server/validation";
import { defaultCardCustomization, hydrateCart, saveCartItem, setCartItemQuantity, store, type CartItem, type CatalogSelection } from "@/lib/store";

const PHOTO = { width: 1832, height: 4080 };
const MONTH_FRAME = { width: 2183, height: 1323 };
const COVER_FRAME = { width: 2183, height: 2315 };
const photos = [...Array.from({ length: 12 }, (_, month) => `${CLOUD}month-${month}.jpg`), `${CLOUD}cover.jpg`];
// A different placement for every photo, so a mix-up between months would show.
const frames: PhotoFrame[] = photos.map((_, index) => ({ fit: index % 3 === 1 ? "cover" : "contain", zoom: 1 + index / 10, x: index / 12, y: 1 - index / 12, background: index % 4 === 2 ? "plain" : "blur", photo: PHOTO, frame: index === 12 ? COVER_FRAME : MONTH_FRAME }));
const line = (overrides: Partial<CatalogSelection> = {}): CartItem => ({
  id: "cart-item-calendar", quantity: 1, productId: null, card: defaultCardCustomization(),
  product: { kind: "CATALOG", productKind: "CALENDAR", productId: "cm0000000000000000000cal1", variantId: "cm0000000000000000000var1", options: {}, photos, name: "Calendario", detail: "", image: null, priceCents: 1, photoFrames: frames, ...overrides },
});
const details = { name: "Ana López", email: "ana@example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES" as const, payment: "card" as const };
const orderedProduct = () => (state.order!.items as { create: Record<string, any>[] }).create[0].personalization.product;
const orderItem = (product: unknown) => ({ id: "item1", orderId: "o1", name: "Calendario", quantity: 1, variantId: "cm0000000000000000000var1", productId: "p1", createdAt: new Date("2026-12-14T10:00:00Z"), podProductRef: null, podArtwork: null, personalization: { product } }) as never;

beforeEach(() => { Object.assign(state, { order: null, cartLines: [], rendered: [], size: PHOTO }); state.missing.clear(); });

describe("placement in the cart", () => {
  it("stays with the line in the browser: added, quantity changed, and after a page reload", () => {
    store.dispatch(saveCartItem(line()));
    store.dispatch(setCartItemQuantity({ id: "cart-item-calendar", quantity: 3 }));
    const saved = JSON.parse(JSON.stringify(store.getState().cart));
    store.dispatch(hydrateCart(saved));
    const item = store.getState().cart.items.find((entry) => entry.id === "cart-item-calendar")!;
    expect(item.quantity).toBe(3);
    expect(item.product?.photoFrames).toEqual(frames);
  });

  it("is accepted by the account cart and comes back unchanged on another device", async () => {
    const item = cartItemFromInput(cartLineSchema.parse(line()));
    expect(item.product?.photoFrames).toEqual(frames);
    const resolved = await resolveCartLine(item);
    const stored = { id: "line-1", quantity: 1, productId: resolved.productId, payload: JSON.parse(JSON.stringify({ ...item, product: resolved.product })) };
    expect(toCartItem(stored).product?.photoFrames).toEqual(frames);
    // Two calendars with the same photos placed differently are two lines, not one with quantity 2.
    const moved = line({ photoFrames: frames.map((frame, index) => (index === 0 ? { ...frame, x: 0.9 } : frame)) });
    expect(cartLineFingerprint(moved, await resolveCartLine(moved))).not.toBe(cartLineFingerprint(item, resolved));
  });

  it("refuses values no studio can produce", () => {
    for (const bad of [{ zoom: 0.2 }, { zoom: Number.POSITIVE_INFINITY }, { x: 1.5 }, { y: -1 }, { fit: "stretch" }, { background: "sepia" }, { photo: { width: -5, height: 5 } }]) {
      expect(cartLineSchema.safeParse(line({ photoFrames: [{ ...frames[0], ...bad } as PhotoFrame] })).success, JSON.stringify(bad)).toBe(false);
    }
    expect(cartLineSchema.safeParse(line({ photoFrames: Array(14).fill(frames[0]) })).success).toBe(false);
  });

  it("changes nothing for other products and for calendars saved before it existed", async () => {
    const older = line({ photoFrames: undefined });
    expect((await resolveCartLine(older)).product).not.toHaveProperty("photoFrames");
    const magnet = line({ productKind: "WALL_ART", photos: [photos[0]], photoFrames: frames });
    expect((await resolveCartLine(magnet).catch(() => null))?.product ?? {}).not.toHaveProperty("photoFrames");
  });
});

describe("placement in the order", () => {
  it("is saved with a guest's order", async () => {
    const input = guestCheckoutSchema.parse({ ...details, items: [line()] });
    await createPendingOrder({ customerId: null, guestItems: input.items.map(cartItemFromInput), input: input as never, idempotencyKey: "k1", provider: "stripe" });
    expect(orderedProduct().photos).toEqual(photos);
    expect(orderedProduct().photoFrames).toEqual(frames);
  });

  it("is saved with a registered customer's order", async () => {
    state.cartLines = [{ id: "line-1", quantity: 1, productId: "cm0000000000000000000cal1", payload: JSON.parse(JSON.stringify(line())) }];
    await createPendingOrder({ customerId: "c1", input: details as never, idempotencyKey: "k2", provider: "paypal" });
    expect(orderedProduct().photoFrames).toEqual(frames);
  });
});

describe("placement in the print order", () => {
  const plan = (product: Partial<CatalogSelection> = {}, previous: never[] = []) => planItem(orderItem(line(product).product), previous);

  it("gives the PDF each month's and the cover's own placement, and makes it again when one changes", async () => {
    const first = await plan();
    expect(first.issues.filter((issue) => issue.severity !== "info")).toEqual([]);
    expect(state.rendered[0]).toMatchObject({ photos: photos.slice(0, 12), cover: photos[12], sizes: { [photos[0]]: PHOTO, [photos[12]]: PHOTO } });
    expect(state.rendered[0].placements).toEqual(frames);
    await plan({}, first.artwork as never[]);
    expect(state.rendered).toHaveLength(1);
    await plan({ photoFrames: frames.map((frame, index) => (index === 5 ? { ...frame, y: 0.01 } : frame)) }, first.artwork as never[]);
    expect(state.rendered).toHaveLength(2);
    // Changing only the background around a photo is a different calendar too.
    await plan({ photoFrames: frames.map((frame, index) => (index === 3 ? { ...frame, background: "plain" as const } : frame)) }, first.artwork as never[]);
    expect(state.rendered).toHaveLength(3);
    expect(state.rendered[2].placements[3]).toMatchObject({ background: "plain" });
  });

  it("gives placements saved before the background could be chosen the blurred background", async () => {
    const older = frames.map(({ background: _background, ...frame }) => frame);
    await plan({ photoFrames: older });
    expect(state.rendered[0].placements.map((placement: { background: string }) => placement.background)).toEqual(Array(13).fill("blur"));
  });

  it("shows photos whole for an order placed before they could be positioned", async () => {
    const result = await plan({ photoFrames: undefined });
    expect(state.rendered[0].placements).toEqual(Array(13).fill(null));
    expect(result.artwork[0].signature).not.toContain("frames:");
    expect(result.artwork[0].signature).toContain(`pdf:v${CALENDAR_PDF_VERSION}`);
    expect(result.issues.filter((issue) => issue.severity !== "info")).toEqual([]);
  });

  it("holds a calendar with a month whose photo is lost instead of printing an empty page", async () => {
    state.missing.add(photos[6]);
    const { issues } = await plan();
    expect(issues).toContainEqual(expect.objectContaining({ code: "calendar_months_without_photo", severity: "warning", message: expect.stringContaining("Julio") }));
  });

  it("holds a calendar whose photo is not the shape the customer's preview had", async () => {
    state.size = { width: 4080, height: 1832 };
    const { issues } = await plan();
    expect(issues).toContainEqual(expect.objectContaining({ code: "calendar_preview_differs", severity: "warning", message: expect.stringContaining("cover, Enero") }));
  });
});
