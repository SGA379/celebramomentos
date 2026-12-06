// Browser uploads (lib/upload-client.ts): validation, retries of temporary failures with the same upload id,
// no retry of permanent failures, no duplicate upload of the same file, and admin files sent straight to Cloudinary.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UploadError, uploadDataUrl, uploadFile } from "@/lib/upload-client";

type Call = { url: string; form?: FormData; json?: unknown };
let calls: Call[] = [];
let answers: (() => Response | Promise<Response>)[] = [];

const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const asset = (id = "a1") => json(201, { asset: { id, url: `https://res.cloudinary.com/demo/image/upload/${id}.jpg` } });
const jpeg = (bytes = 2048, name = "photo.jpg") => new File([new Uint8Array([0xff, 0xd8, 0xff, ...new Array(bytes - 3).fill(1)])], name, { type: "image/jpeg" });
const fast = { retryDelaysMs: [0, 0, 0] };

beforeEach(() => {
  calls = [];
  answers = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("data:")) return new Response(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], { type: "image/jpeg" }));
    calls.push({ url, form: init?.body instanceof FormData ? init.body : undefined, json: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request to ${url}`);
    return next();
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("customer photos through /api/uploads", () => {
  it("uploads and returns the stored asset", async () => {
    answers = [asset()];
    const result = await uploadFile(jpeg(), { kind: "CUSTOMER_UPLOAD", ...fast });
    expect(result.url).toContain("a1.jpg");
    expect(calls).toHaveLength(1);
    expect(calls[0].form?.get("kind")).toBe("CUSTOMER_UPLOAD");
  });

  it("retries a temporary failure with the same upload id, then succeeds", async () => {
    const statuses: number[] = [];
    answers = [json(503, { error: "busy" }), () => { throw new TypeError("Failed to fetch"); }, asset()];
    const result = await uploadFile(jpeg(), { kind: "CUSTOMER_UPLOAD", ...fast, onStatus: (status) => statuses.push(status.attempt) });
    expect(result.id).toBe("a1");
    expect(calls).toHaveLength(3);
    const ids = calls.map((call) => call.form?.get("uploadId"));
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(statuses).toEqual([1, 2, 3]);
  });

  it("does not retry a permanent failure and explains a hosting error that is not JSON", async () => {
    answers = [() => new Response("Request Entity Too Large", { status: 413, headers: { "Content-Type": "text/plain" } })];
    await expect(uploadFile(jpeg(), { kind: "CUSTOMER_UPLOAD", ...fast })).rejects.toThrow("This file is too large to upload");
    expect(calls).toHaveLength(1);
    answers = [json(401, { error: "Unauthorized" })];
    await expect(uploadFile(jpeg(), { kind: "CUSTOMER_UPLOAD", ...fast })).rejects.toThrow("Your session has expired");
    expect(calls).toHaveLength(2);
  });

  it("gives up after 3 tries with a clear message", async () => {
    answers = [json(502, {}), json(502, {}), json(502, {})];
    const failure = await uploadFile(jpeg(), { kind: "CUSTOMER_UPLOAD", ...fast }).catch((reason) => reason);
    expect(failure).toBeInstanceOf(UploadError);
    expect(failure.message).toMatch(/after 3 tries/);
    expect(calls).toHaveLength(3);
  });

  it("rejects wrong types, empty and oversized files before sending anything", async () => {
    await expect(uploadFile(new File(["x"], "a.heic", { type: "image/heic" }), { kind: "CUSTOMER_UPLOAD" })).rejects.toThrow("HEIC files cannot be uploaded");
    await expect(uploadFile(new File([], "a.jpg", { type: "image/jpeg" }), { kind: "CUSTOMER_UPLOAD" })).rejects.toThrow("This file is empty");
    await expect(uploadFile(jpeg(5 * 1024 * 1024), { kind: "CUSTOMER_UPLOAD" })).rejects.toThrow("The maximum is 4 MB");
    await expect(uploadFile(new File(["%PDF-"], "a.pdf", { type: "application/pdf" }), { kind: "PRODUCT_IMAGE" })).rejects.toThrow("Choose a JPG, PNG or WebP file");
    expect(calls).toHaveLength(0);
  });
});

describe("no duplicate uploads", () => {
  it("uploads the same file once, even when asked twice at the same time", async () => {
    answers = [asset()];
    const file = jpeg();
    const [first, second] = await Promise.all([uploadFile(file, { kind: "CUSTOMER_UPLOAD", ...fast }), uploadFile(file, { kind: "CUSTOMER_UPLOAD", ...fast })]);
    expect(first).toEqual(second);
    expect(calls).toHaveLength(1);
  });

  it("forgets a failure, so the same file can be retried at once", async () => {
    const file = jpeg();
    answers = [json(400, { error: "bad" })];
    await expect(uploadFile(file, { kind: "CUSTOMER_UPLOAD", ...fast })).rejects.toThrow("bad");
    answers = [asset("a2")];
    expect((await uploadFile(file, { kind: "CUSTOMER_UPLOAD", ...fast })).id).toBe("a2");
  });

  it("reuses a photo already uploaded from the same data URL (e.g. a second checkout attempt)", async () => {
    answers = [asset("p1")];
    const photo = "data:image/jpeg;base64,/9j/AQID";
    expect(await uploadDataUrl(photo, "photo-0.jpg")).toContain("p1.jpg");
    expect(await uploadDataUrl(photo, "photo-0.jpg")).toContain("p1.jpg");
    expect(calls.filter((call) => call.url === "/api/uploads")).toHaveLength(1);
    expect(await uploadDataUrl("https://already/stored.jpg", "x.jpg")).toBe("https://already/stored.jpg");
  });
});

describe("admin files straight to Cloudinary", () => {
  const signed = json(200, { uploadUrl: "https://api.cloudinary.com/v1_1/demo/image/upload", uploadParams: { api_key: "k", timestamp: 1, folder: "f", public_id: "pid", signature: "sig" } });
  const stored = json(200, { public_id: "f/pid", secure_url: "https://res.cloudinary.com/demo/image/upload/v1/f/pid.jpg", version: 1, signature: "resp" });

  it("signs, sends to Cloudinary, records — a 9 MB image never goes through our server", async () => {
    answers = [signed, json(500, { error: { message: "busy" } }), stored, asset("big")];
    const result = await uploadFile(jpeg(9 * 1024 * 1024, "banner.jpg"), { kind: "BANNER", ...fast });
    expect(result.id).toBe("big");
    expect(calls.map((call) => call.url)).toEqual(["/api/uploads/presign", "https://api.cloudinary.com/v1_1/demo/image/upload", "https://api.cloudinary.com/v1_1/demo/image/upload", "/api/uploads/complete"]);
    // The retry reuses the signature and public id: Cloudinary replaces the same file instead of storing a second one.
    expect(calls[1].form?.get("public_id")).toBe("pid");
    expect(calls[2].form?.get("public_id")).toBe("pid");
    expect(calls[3].json).toMatchObject({ publicId: "f/pid", version: 1, signature: "resp", kind: "BANNER", fileName: "banner.jpg" });
  });

  it("shows Cloudinary's reason when it refuses a file, without retrying", async () => {
    answers = [signed, json(400, { error: { message: "Invalid image file" } })];
    await expect(uploadFile(jpeg(), { kind: "PRODUCT_IMAGE", ...fast })).rejects.toThrow("The image was refused: Invalid image file");
    expect(calls).toHaveLength(2);
  });

  it("accepts PDF print files", async () => {
    answers = [signed, stored, asset("pdf")];
    expect((await uploadFile(new File(["%PDF-1.7"], "print.pdf", { type: "application/pdf" }), { kind: "PRINT_FILE", ...fast })).id).toBe("pdf");
  });
});
