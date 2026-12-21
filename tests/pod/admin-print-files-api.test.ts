// Admin downloads of an order item's files (the customer's original photos, the print-ready PDF) and the record of
// an order placed by hand at the print shop: admins only, only the item's own files, exactly as stored, through
// short-lived signed links that never contain the API secret; every use is in the audit log.
import { createHash } from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, db, recordManual } = vi.hoisted(() => ({
  auth: { admin: { id: "admin1", email: "owner@example.org", name: "Owner" } as Record<string, string> | null },
  db: { item: null as Record<string, unknown> | null, audit: [] as Record<string, any>[] },
  recordManual: { fn: null as unknown as ReturnType<typeof vi.fn> },
}));

vi.mock("@/lib/server/auth", async () => {
  const { NextResponse } = await import("next/server");
  return { requireAdmin: async () => (auth.admin ? { error: null, admin: auth.admin } : { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), admin: null }) };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  orderItem: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (db.item?.id === where.id ? db.item : null)) },
  auditLog: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { db.audit.push(data); return data; }) },
} }));
vi.mock("@/lib/pod/fulfillment", async (original) => {
  const actual = await original<typeof import("@/lib/pod/fulfillment")>();
  recordManual.fn = vi.fn(async () => ({ ok: true, status: "SUBMITTED", kind: "order", message: "Recorded" }));
  return { ...actual, recordManualSubmission: (...args: unknown[]) => recordManual.fn(...args) };
});

import { GET as download } from "@/app/api/admin/pod/download/route";
import { cloudinaryFilePath } from "@/lib/cloudinary-file";
import { POST as podAction } from "@/app/api/admin/pod/route";

const SECRET = "test-secret-not-real-123";
const CLOUD = "https://res.cloudinary.com/demo";
const photos = Array.from({ length: 13 }, (_, index) => `${CLOUD}/image/upload/v17/celebramomentos/customer_upload/2026-12-01/photo-${index}.jpg`);
const pdf = `${CLOUD}/raw/upload/v18/celebramomentos/print_file/o1/item1-1-default-calendar-abc.pdf`;
const ITEM = "cm0000000000000000000item";

const get = (query: string) => download(new NextRequest(`https://celebra-momentos.com/api/admin/pod/download?${query}`));
const signatureOf = (params: URLSearchParams) => {
  const signed = [...params.entries()].filter(([key]) => !["api_key", "signature"].includes(key)).reduce<Record<string, string[]>>((all, [key, value]) => { const name = key.replace(/\[\]$/, ""); (all[name] ||= []).push(value); return all; }, {});
  return createHash("sha1").update(Object.keys(signed).sort().map((key) => `${key}=${signed[key].join(",")}`).join("&") + SECRET).digest("hex");
};

beforeEach(() => {
  auth.admin = { id: "admin1", email: "owner@example.org", name: "Owner" };
  db.item = { id: ITEM, orderId: "o1", order: { number: "CM-B" }, personalization: { product: { productKind: "CALENDAR", photos: [...photos.slice(0, 12), photos[12]] } }, podArtwork: [{ unit: 0, area: "default", url: pdf, source: "design", kind: "calendar" }] };
  db.audit = [];
  recordManual.fn.mockClear();
  process.env.CLOUDINARY_CLOUD_NAME = "demo";
  process.env.CLOUDINARY_API_KEY = "1234567890";
  process.env.CLOUDINARY_API_SECRET = SECRET;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T15:00:00Z"));
});
afterEach(() => { vi.useRealTimers(); delete process.env.CLOUDINARY_CLOUD_NAME; delete process.env.CLOUDINARY_API_KEY; delete process.env.CLOUDINARY_API_SECRET; });

describe("downloading an order item's files", () => {
  it("is refused to anyone who is not signed in as an admin", async () => {
    auth.admin = null;
    const response = await get(`item=${ITEM}&url=${encodeURIComponent(photos[0])}`);
    expect(response.status).toBe(401);
    expect(db.audit).toEqual([]);
  });

  it("gives the customer's original photo exactly as uploaded, through a signed link that expires", async () => {
    const response = await get(`item=${ITEM}&url=${encodeURIComponent(photos[3])}`);
    expect(response.status).toBe(302);
    const link = new URL(response.headers.get("location")!);
    expect(`${link.origin}${link.pathname}`).toBe("https://api.cloudinary.com/v1_1/demo/image/download");
    expect(Object.fromEntries(link.searchParams)).toMatchObject({ public_id: "celebramomentos/customer_upload/2026-12-01/photo-3", format: "jpg", type: "upload", attachment: "true", api_key: "1234567890", timestamp: "1797865200", expires_at: String(1797865200 + 300) });
    expect(link.searchParams.get("signature")).toBe(signatureOf(link.searchParams));
    expect(response.headers.get("location")).not.toContain(SECRET);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(db.audit).toEqual([expect.objectContaining({ adminUserId: "admin1", action: "POD_DOWNLOAD_FILE", entity: "OrderItem", entityId: ITEM, metadata: { orderId: "o1", publicId: "celebramomentos/customer_upload/2026-12-01/photo-3", resourceType: "image" } })]);
  });

  it("gives the print-ready PDF as stored", async () => {
    const response = await get(`item=${ITEM}&url=${encodeURIComponent(pdf)}`);
    const link = new URL(response.headers.get("location")!);
    expect(link.pathname).toBe("/v1_1/demo/raw/download");
    expect(link.searchParams.get("public_id")).toBe("celebramomentos/print_file/o1/item1-1-default-calendar-abc.pdf");
    expect(link.searchParams.has("format")).toBe(false);
    expect(link.searchParams.get("signature")).toBe(signatureOf(link.searchParams));
  });

  it("gives all the customer's photos as one ZIP", async () => {
    const response = await get(`item=${ITEM}&all=photos`);
    const link = new URL(response.headers.get("location")!);
    expect(link.pathname).toBe("/v1_1/demo/image/generate_archive");
    expect(link.searchParams.getAll("public_ids[]")).toEqual(photos.map((url) => url.replace(`${CLOUD}/image/upload/v17/`, "").replace(/\.jpg$/, "")));
    expect(Object.fromEntries(link.searchParams)).toMatchObject({ mode: "download", target_format: "zip", target_public_id: "CM-B-photos", flatten_folders: "true" });
    expect(link.searchParams.get("signature")).toBe(signatureOf(link.searchParams));
    expect(db.audit[0].metadata).toMatchObject({ zip: true });
  });

  it("refuses any file that is not this item's own, a copy made by a transformation, or another account's", async () => {
    const other = `${CLOUD}/image/upload/v17/celebramomentos/customer_upload/2026-12-01/someone-else.jpg`;
    expect((await get(`item=${ITEM}&url=${encodeURIComponent(other)}`)).status).toBe(404);
    expect((await get(`item=cm0000000000000000000none&url=${encodeURIComponent(photos[0])}`)).status).toBe(404);
    expect((await get(`item=../../x&url=${encodeURIComponent(photos[0])}`)).status).toBe(400);
    const derived = `${CLOUD}/image/upload/c_scale,w_100/v17/celebramomentos/customer_upload/2026-12-01/photo-0.jpg`;
    const foreign = "https://res.cloudinary.com/another/image/upload/v1/photo.jpg";
    db.item = { ...db.item!, podArtwork: [{ unit: 0, area: "default", url: derived, source: "design" }, { unit: 1, area: "default", url: foreign, source: "admin" }] };
    expect((await get(`item=${ITEM}&url=${encodeURIComponent(derived)}`)).status).toBe(400);
    expect((await get(`item=${ITEM}&url=${encodeURIComponent(foreign)}`)).status).toBe(400);
    expect(db.audit).toEqual([]);
  });

  it("is offered on the admin page exactly for the files it serves (one shared rule)", async () => {
    const mugFile = `${CLOUD}/image/upload/c_fill,g_center,w_2700,h_1100,q_100/v17/celebramomentos/customer_upload/2026-12-01/photo-1.jpg`;
    db.item = { ...db.item!, podArtwork: [...(db.item!.podArtwork as unknown[]), { unit: 1, area: "default", url: mugFile, source: "design" }] };
    for (const url of [photos[0], photos[12], pdf, mugFile]) {
      const offered = Boolean(cloudinaryFilePath(url));
      expect((await get(`item=${ITEM}&url=${encodeURIComponent(url)}`)).status, url).toBe(offered ? 302 : 400);
    }
    expect(cloudinaryFilePath(mugFile)).toBeNull();
  });
});

describe("recording an order placed by hand from the admin page", () => {
  const post = (body: Record<string, unknown>) => podAction(new NextRequest("https://celebra-momentos.com/api/admin/pod", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
  const id = "cm0000000000000000000ful1";

  it("passes the shop's order id, the date and the admin who recorded it, and keeps them in the audit log", async () => {
    const response = await post({ action: "record_manual", id, providerOrderId: " 8f2b1c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d ", submittedAt: "2026-12-21", note: "Reprint" });
    expect(response.status).toBe(200);
    expect(recordManual.fn).toHaveBeenCalledWith(id, { providerOrderId: "8f2b1c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d", submittedAt: new Date("2026-12-21T12:00:00Z"), dateOnly: true, note: "Reprint" }, { id: "admin1", email: "owner@example.org", name: "Owner" });
    expect(db.audit.at(-1)).toMatchObject({ adminUserId: "admin1", action: "POD_RECORD_MANUAL", entity: "PodFulfillment", entityId: id, metadata: { action: "record_manual", providerOrderId: "8f2b1c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d", submittedAt: "2026-12-21", note: "Reprint", adminEmail: "owner@example.org", result: { ok: true, kind: "order" } } });
  });

  it("is refused to anyone who is not signed in as an admin, and refuses a malformed date", async () => {
    auth.admin = null;
    expect((await post({ action: "record_manual", id, providerOrderId: "8f2b1c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d", submittedAt: "2026-12-21" })).status).toBe(401);
    auth.admin = { id: "admin1", email: "owner@example.org", name: "Owner" };
    expect((await post({ action: "record_manual", id, providerOrderId: "8f2b1c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d", submittedAt: "21/12/2026" })).status).toBe(400);
    expect(recordManual.fn).not.toHaveBeenCalled();
  });
});
