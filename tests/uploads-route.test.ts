// Server uploads: Cloudinary retries (lib/server/cloudinary.ts) and /api/uploads checks, idempotency and errors.
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { store, fake } = vi.hoisted(() => {
  type Row = Record<string, any>;
  const store = { assets: [] as Row[], admin: null as Row | null, customer: null as Row | null, guest: null as Row | null, cloudinary: [] as Row[], answers: [] as (() => Response)[] };
  const fake: Row = {
    asset: {
      findUnique: async ({ where }: Row) => store.assets.find((row) => row.objectKey === where.objectKey) ?? null,
      upsert: async ({ where, create }: Row) => { const found = store.assets.find((row) => row.objectKey === where.objectKey); if (found) return found; const row = { id: `asset${store.assets.length + 1}`, ...create }; store.assets.push(row); return row; },
    },
  };
  return { store, fake };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: fake }));
vi.mock("@/lib/server/auth", () => ({
  requireAdmin: async () => (store.admin ? { error: null, admin: store.admin } : { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), admin: null }),
  getCustomerSession: async () => store.customer,
  getGuestSession: async () => store.guest,
}));

import { POST } from "@/app/api/uploads/route";
import { CloudinaryUploadError, uploadImageToCloudinary } from "@/lib/server/cloudinary";

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4];
const ok = (publicId = "f/p") => () => new Response(JSON.stringify({ public_id: publicId, secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${publicId}.jpg`, bytes: 8, version: 1 }), { status: 200 });
const status = (code: number, message = "error") => () => new Response(JSON.stringify({ error: { message } }), { status: code });

function form(fields: { bytes?: number[]; type?: string; name?: string; kind?: string; uploadId?: string }) {
  const body = new FormData();
  body.append("file", new File([new Uint8Array(fields.bytes ?? JPEG)], fields.name ?? "photo.jpg", { type: fields.type ?? "image/jpeg" }));
  body.append("kind", fields.kind ?? "CUSTOMER_UPLOAD");
  if (fields.uploadId) body.append("uploadId", fields.uploadId);
  return body;
}
const send = async (body: FormData) => {
  const response = await POST(new NextRequest("http://localhost/api/uploads", { method: "POST", body }));
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = "demo"; process.env.CLOUDINARY_API_KEY = "key"; process.env.CLOUDINARY_API_SECRET = "secret";
  store.assets = []; store.admin = null; store.customer = { id: "cust1" }; store.guest = null; store.cloudinary = []; store.answers = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const sent = init.body as FormData;
    store.cloudinary.push({ url, publicId: sent.get("public_id"), overwrite: sent.get("overwrite") });
    const next = store.answers.shift();
    if (!next) throw new Error("no answer");
    return next();
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Cloudinary image upload", () => {
  const input = { body: Buffer.from(JPEG), fileName: "a.jpg", mimeType: "image/jpeg", kind: "CUSTOMER_UPLOAD", publicId: "fixed" };
  const instant = { wait: async () => undefined };

  it("retries a timeout, a network error and a 5xx with the same public id and overwrite", async () => {
    let tries = 0;
    const fetchImpl = (async () => {
      tries += 1;
      if (tries === 1) throw Object.assign(new Error("aborted"), { name: "TimeoutError" });
      if (tries === 2) throw new TypeError("fetch failed");
      if (tries === 3) return status(503)();
      return ok("f/fixed")();
    }) as typeof fetch;
    const result = await uploadImageToCloudinary(input, { ...instant, attempts: 4, fetchImpl });
    expect(result.publicId).toBe("f/fixed");
    expect(tries).toBe(4);
  });

  it("does not retry a file Cloudinary refuses", async () => {
    let tries = 0;
    const fetchImpl = (async () => { tries += 1; return status(400, "Invalid image file")(); }) as typeof fetch;
    const failure = await uploadImageToCloudinary(input, { ...instant, fetchImpl }).catch((reason) => reason);
    expect(failure).toBeInstanceOf(CloudinaryUploadError);
    expect(failure.retryable).toBe(false);
    expect(tries).toBe(1);
  });
});

describe("/api/uploads", () => {
  it("stores a customer photo", async () => {
    store.answers = [ok()];
    const result = await send(form({}));
    expect(result.status).toBe(201);
    expect(store.assets).toHaveLength(1);
    expect(store.cloudinary[0].overwrite).toBe("true");
  });

  it("refuses a file whose bytes are not the declared image type, an empty file and a PDF photo", async () => {
    expect(await send(form({ bytes: [0x3c, 0x68, 0x74, 0x6d] }))).toMatchObject({ status: 415, body: { error: "This file is not a valid JPG, PNG or WebP image" } });
    expect((await send(form({ bytes: [] }))).body.error).toBe("This file is empty");
    expect((await send(form({ type: "image/heic", name: "a.heic" }))).status).toBe(415);
    expect((await send(form({ bytes: [0x25, 0x50, 0x44, 0x46, 0x2d], type: "application/pdf", name: "a.pdf" }))).status).toBe(400);
    expect(store.cloudinary).toHaveLength(0);
  });

  it("needs a signed-in customer or the admin", async () => {
    store.customer = null;
    expect((await send(form({}))).status).toBe(401);
    expect((await send(form({ kind: "PRODUCT_IMAGE" }))).status).toBe(401);
    // An upload kind meant for nobody in particular used to crash (500) without a session: now a clean 401.
    expect((await send(form({ kind: "OTHER" }))).status).toBe(401);
    expect(store.cloudinary).toHaveLength(0);
  });

  it("a guest checkout uploads its order photos, and nothing else", async () => {
    store.customer = null; store.guest = { id: "guest-1", orderIds: [] };
    store.answers = [ok("customer-uploads/g1")];
    expect((await send(form({}))).status).toBe(201);
    expect((await send(form({ kind: "OTHER" }))).status).toBe(401);
    expect((await send(form({ kind: "PRODUCT_IMAGE" }))).status).toBe(401);
    expect((await send(form({ kind: "BANNER" }))).status).toBe(401);
    expect(store.cloudinary).toHaveLength(1);
  });

  it("the same upload id from a guest and from a customer never lands on the same file", async () => {
    const uploadId = "0b9b6c3e-8c1e-4c5e-9a55-9f3a3b1d2c4e";
    store.answers = [ok("customer-uploads/a"), ok("customer-uploads/b")];
    store.customer = null; store.guest = { id: "guest-1", orderIds: [] };
    const asGuest = await send(form({ uploadId }));
    store.customer = { id: "cust1" }; store.guest = null;
    const asCustomer = await send(form({ uploadId }));
    expect(asGuest.status).toBe(201); expect(asCustomer.status).toBe(201);
    expect(asCustomer.body.reused).toBeUndefined();
    expect(store.cloudinary).toHaveLength(2);
  });

  it("a retried request with the same upload id returns the same asset without uploading again", async () => {
    const uploadId = "0b9b6c3e-8c1e-4c5e-9a55-9f3a3b1d2c4e";
    store.answers = [ok("x")];
    // Cloudinary echoes the public id it was given.
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { const id = (init.body as FormData).get("public_id"); const folder = (init.body as FormData).get("folder"); store.cloudinary.push({ publicId: id }); return ok(`${folder}/${id}`)(); });
    const first = await send(form({ uploadId }));
    const second = await send(form({ uploadId }));
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.reused).toBe(true);
    expect(second.body.asset.id).toBe(first.body.asset.id);
    expect(store.cloudinary).toHaveLength(1);
    // The id is bound to the uploader: another customer with the same id gets a different file.
    store.customer = { id: "cust2" };
    const other = await send(form({ uploadId }));
    expect(other.status).toBe(201);
    expect(store.cloudinary[1].publicId).not.toBe(store.cloudinary[0].publicId);
  });

  it("answers a Cloudinary outage with a clear, retryable 503", async () => {
    store.answers = [status(503), status(503), status(503)];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void) => { callback(); return 0 as unknown as NodeJS.Timeout; }) as typeof setTimeout);
    const result = await send(form({}));
    expect(result).toMatchObject({ status: 503, body: { retryable: true, error: "The image service did not respond. Please try again." } });
    expect(store.cloudinary).toHaveLength(3);
    expect(store.assets).toHaveLength(0);
  });

  it("rejects an invalid upload id", async () => {
    expect((await send(form({ uploadId: "../../other" }))).status).toBe(400);
  });
});
