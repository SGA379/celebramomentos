// Both card sizes go through the same automatic print-file planning, each with its own Prodigi SKU,
// page size and print area (the Small case is also covered in card-plan.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const CLOUD = "https://res.cloudinary.com/celebra/image/upload/";
const pageUrl = (side: string) => `${CLOUD}v1/celebramomentos/customer_upload/${side}.jpg`;
const state = vi.hoisted(() => ({ page: { width: 1530, height: 2160 }, area: { width: 6120, height: 2160 }, uploads: [] as { url: string }[] }));

vi.mock("@/lib/server/prisma", () => ({ prisma: {
  productVariant: { findUnique: async () => null },
  asset: {
    findMany: async ({ where }: { where: { url: { in: string[] } } }) => where.url.in.filter((url) => url.includes("customer_upload")).map((url) => ({ url, kind: "CUSTOMER_UPLOAD", mimeType: "image/jpeg", metadata: { ...state.page } })),
    upsert: async () => ({}),
  },
} }));
vi.mock("@/lib/server/cloudinary", () => ({
  cloudinaryObjectKey: (id: string) => `cloudinary:${id}`,
  uploadRemoteImageToCloudinary: async ({ url, publicId }: { url: string; publicId: string }) => {
    state.uploads.push({ url });
    return { secureUrl: `${CLOUD}v2/celebramomentos/print_file/o1/${publicId}.jpg`, publicId: `celebramomentos/print_file/o1/${publicId}`, ...state.area, bytes: 4_000_000, format: "jpg", version: 2 };
  },
}));

import { planItem } from "@/lib/pod/fulfillment";

const sides = ["front", "inside-left", "inside-right", "back"];
const item = (size: string, sku: string, page: { width: number; height: number }) => ({
  id: "item1", orderId: "o1", name: `Collage · ${size}`, quantity: 1, variantId: null, productId: null, templateId: null, unitPriceCents: 890, createdAt: new Date(),
  podFulfillmentId: null, podProvider: null, podProductRef: null, podArtwork: null, podIssues: null,
  personalization: { templateSlug: "template-2", cardSize: size, provider: "PRODIGI", sku, card: { size, design: { panels: sides.map((side) => ({ side, url: pageUrl(side), ...page })) } } },
}) as never;

beforeEach(() => { state.uploads = []; });

describe.each([
  ["5x7", "CLASSIC-GRE-FEDR-7X5-BLA", { width: 1530, height: 2160 }, { width: 6120, height: 2160 }],
  ["A5", "CLASSIC-GRE-FEDR-A5-BLA", { width: 1772, height: 2526 }, { width: 7086, height: 2526 }],
])("card size %s", (size, sku, page, area) => {
  it(`is planned for Prodigi as ${sku} with one ${area.width} × ${area.height} px print file and nothing for an admin to fix`, async () => {
    Object.assign(state, { page, area });
    const plan = await planItem(item(size, sku, page), []);
    expect(plan.provider).toBe("PRODIGI");
    expect(plan.productRef).toBe(sku);
    expect(plan.issues).toEqual([]);
    expect(plan.artwork).toHaveLength(1);
    expect(plan.artwork[0]).toMatchObject({ kind: "pages", width: area.width, height: area.height, verified: area });
    expect(state.uploads[0].url).toContain(`w_${area.width},h_${area.height}`);
  });

  it("blocks sending when the stored file has the other size's dimensions", async () => {
    Object.assign(state, { page, area: size === "A5" ? { width: 6120, height: 2160 } : { width: 7086, height: 2526 } });
    const plan = await planItem(item(size, sku, page), []);
    expect(plan.issues).toEqual([expect.objectContaining({ severity: "blocker", code: "print_file_invalid" })]);
  });
});
