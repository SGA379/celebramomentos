// An admin corrects the photo of a phone case order that was not produced (as order CM-1798202291991-39028575 of 25
// December 2026: a 230 × 216 px photo at the highest zoom, cancelled by the print shop). The corrected photo is placed
// like in the studio, the print file is made at the exact size, and the resent order carries it. The customer's order
// is never changed. The database, the storage and the print shop are replaced; nothing real is sent.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CLOUD = "https://res.cloudinary.com/celebra/image/upload/";
const ORIGINAL = `${CLOUD}v1/celebramomentos/customer_upload/original.jpg`;
const CORRECTED = `${CLOUD}v1/celebramomentos/other/corrected.jpg`;

const { db, adapter } = vi.hoisted(() => {
  type Row = Record<string, any>;
  const state = { item: {} as Row, fulfillment: {} as Row, order: {} as Row, assets: [] as Row[], uploads: [] as Row[], itemUpdates: [] as string[][] };
  const prisma = {
    productVariant: { findUnique: async () => null },
    order: { findUnique: async () => ({ ...state.order, fulfillments: [state.fulfillment] }), update: async () => ({}) },
    orderItem: {
      findUniqueOrThrow: async () => state.item,
      findMany: async () => [state.item],
      update: async ({ data }: Row) => { state.itemUpdates.push(Object.keys(data)); return Object.assign(state.item, JSON.parse(JSON.stringify(data))); },
    },
    podFulfillment: {
      findUnique: async () => ({ ...state.fulfillment, items: [state.item], order: state.order }),
      findUniqueOrThrow: async () => ({ ...state.fulfillment, items: [state.item] }),
      update: async ({ data }: Row) => Object.assign(state.fulfillment, data, data.attempts?.increment ? { attempts: 1 } : {}),
      updateMany: async ({ data }: Row) => { Object.assign(state.fulfillment, data, data.attempts?.increment ? { attempts: 1 } : {}); return { count: 1 }; },
    },
    asset: {
      findMany: async ({ where }: Row) => state.assets.filter((asset) => where.url.in.includes(asset.url)),
      upsert: async ({ create }: Row) => { state.assets.push(create); return create; },
    },
  };
  const podAdapter = { configurationProblem: () => null, submit: vi.fn(async (order: Row) => ({ status: "SUBMITTED", providerOrderId: "Order_new", providerStatus: "created", raw: order })), findByReference: async () => null, fetchStatus: async () => ({ status: "CANCELLED", providerOrderId: "Order_old", providerStatus: "cancelled" }), cancel: vi.fn() };
  return { db: { state, prisma }, adapter: podAdapter };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: db.prisma }));
vi.mock("@/lib/pod/providers", () => ({ podAdapter: () => adapter }));
vi.mock("@/lib/server/cloudinary", () => ({
  cloudinaryObjectKey: (id: string) => `cloudinary:${id}`,
  uploadRemoteImageToCloudinary: async (input: { url: string; publicId: string }) => { db.state.uploads.push(input); return { secureUrl: `${CLOUD}v2/print/${input.publicId}.jpg`, publicId: input.publicId, width: 791, height: 1772, bytes: 1, format: "jpg", version: 2 }; },
}));

import { attachPrintFile, artworkProblems, planItem, placePrintPhoto, readArtwork, resendFulfillment, resetPrintFile } from "@/lib/pod/fulfillment";
import { DEFAULT_PLACEMENT } from "@/lib/photo-frame";

const slotOf = () => readArtwork(db.state.item.podArtwork)[0];
const place = (changes: Record<string, unknown> = {}) => placePrintPhoto("item1", { unit: 0, area: "default", photo: CORRECTED, placement: DEFAULT_PLACEMENT, ...changes } as Parameters<typeof placePrintPhoto>[1]);
let ordered = "";

beforeEach(async () => {
  adapter.submit.mockClear();
  const state = db.state;
  state.uploads = []; state.itemUpdates = [];
  state.assets = [{ url: ORIGINAL, kind: "CUSTOMER_UPLOAD", mimeType: "image/jpeg", metadata: { width: 230, height: 216 } }, { url: CORRECTED, kind: "OTHER", mimeType: "image/jpeg", metadata: { width: 720, height: 1280 } }];
  state.order = { id: "o1", number: "CM-1", status: "PROCESSING", email: "a@example.org", shippingAddress: { recipient: "Ana", address: "Calle 1", city: "Madrid", postalCode: "28001", country: "ES" }, payments: [{ status: "SUCCEEDED", raw: { environment: "test" } }] };
  state.fulfillment = { id: "f1", orderId: "o1", provider: "PRINTEERS", mode: "draft", status: "FAILED", reference: "CM-1-PRT", providerOrderId: "Order_old", providerStatus: "cancelled", attempts: 1, tracking: null, shippedAt: null, shippingMethod: "standard" };
  state.item = { id: "item1", orderId: "o1", podFulfillmentId: "f1", podProvider: "PRINTEERS", podProductRef: "Product_p30", name: "Funda · Huawei P30 Lite", quantity: 1, variantId: null, createdAt: new Date(), podIssues: [], personalization: { product: { kind: "CATALOG", productKind: "PHONE_CASE", provider: "PRINTEERS", name: "Funda", photos: [ORIGINAL], options: {}, qualityAccepted: true, printeers: { productReference: "Product_p30", printMm: { width: 67, height: 150 }, crop: { zoom: 4, x: 0.508, y: 0.5 } } } } };
  state.item.podArtwork = JSON.parse(JSON.stringify((await planItem(state.item as never, [])).artwork));
  ordered = JSON.stringify(state.item.personalization);
  state.uploads = [];
});

describe("a phone case photo corrected by an admin", () => {
  it("becomes the print file at the exact size, and leaves the customer's order as it was", async () => {
    const before = slotOf().url;
    await place();
    expect(db.state.uploads).toHaveLength(1);
    expect(db.state.uploads[0].url).toContain("celebramomentos:other:corrected/");
    expect(slotOf()).toMatchObject({ source: "admin", width: 791, height: 1772, verified: { width: 791, height: 1772 }, original: ORIGINAL, adjusted: { photo: CORRECTED, placement: DEFAULT_PLACEMENT } });
    expect(slotOf().url).not.toBe(before);
    expect(artworkProblems(readArtwork(db.state.item.podArtwork))).toEqual([]);
    expect(JSON.stringify(db.state.item.personalization)).toBe(ordered);
    expect(db.state.itemUpdates.flat()).not.toContain("personalization");
    // Saving it sends nothing.
    expect(adapter.submit).not.toHaveBeenCalled();
  });

  it("is what the resent order carries, once", async () => {
    await place();
    const corrected = slotOf().url;
    expect(await resendFulfillment("f1")).toMatchObject({ ok: true, status: "SUBMITTED" });
    expect(adapter.submit).toHaveBeenCalledTimes(1);
    expect(adapter.submit.mock.calls[0][0]).toMatchObject({ reference: "CM-1-PRT-R2", lines: [{ productRef: "Product_p30", quantity: 1, files: [{ area: "default", url: corrected, source: "admin" }] }] });
    // Already sent: the photo can no longer change.
    await expect(place()).rejects.toThrow(/already sent/);
  });

  it("can be undone: the customer's own design is printed again", async () => {
    await place();
    await resetPrintFile("item1", { unit: 0, area: "default" });
    expect(slotOf()).toMatchObject({ source: "design", original: ORIGINAL });
    expect(slotOf().adjusted).toBeUndefined();
  });

  it("refuses photos that are not in this shop, other products, and orders of the other environment", async () => {
    await expect(place({ photo: "https://example.com/a.jpg" })).rejects.toThrow(/uploaded to this shop/);
    await expect(place({ photo: `${CLOUD}v1/unknown.jpg` })).rejects.toThrow(/uploaded to this shop/);
    await expect(place({ area: "back" })).rejects.toThrow(/phone case/);
    db.state.item.podProvider = "PRINTFUL";
    await expect(place()).rejects.toThrow(/phone case/);
    db.state.item.podProvider = "PRINTEERS";
    db.state.fulfillment.mode = "live";
    await expect(place()).rejects.toThrow(/live print order/);
    expect(db.state.uploads).toHaveLength(0);
  });
});

describe("a print file attached by an admin", () => {
  it("is measured when its upload was recorded without a size (it could never be sent before)", async () => {
    const file = `${CLOUD}v1/celebramomentos/print_file/by-hand.jpg`;
    db.state.assets.push({ url: file, kind: "PRINT_FILE", mimeType: "image/jpeg", metadata: { provider: "cloudinary" } });
    const answer = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ input: { width: 791, height: 1772 } })));
    await attachPrintFile("item1", { unit: 0, area: "default", url: file });
    expect(slotOf()).toMatchObject({ source: "admin", url: file, verified: { width: 791, height: 1772 } });
    expect(artworkProblems(readArtwork(db.state.item.podArtwork))).toEqual([]);
    expect(db.state.item.podIssues).toEqual([]);
    // A file of another size is still refused.
    answer.mockImplementation(async () => new Response(JSON.stringify({ input: { width: 720, height: 1280 } })));
    await attachPrintFile("item1", { unit: 0, area: "default", url: file });
    expect(db.state.item.podIssues).toEqual([expect.objectContaining({ code: "print_file_invalid", severity: "blocker" })]);
    answer.mockRestore();
  });
});
