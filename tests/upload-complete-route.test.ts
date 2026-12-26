// Files an admin uploads go straight to Cloudinary and are recorded here (app/api/uploads/complete/route.ts). Their
// size must be kept: a print file of unknown size is never sent to a print shop (lib/pod/fulfillment.ts).
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { state } = vi.hoisted(() => ({ state: { admin: true, saved: [] as Record<string, any>[] } }));
vi.mock("@/lib/server/prisma", () => ({ prisma: { asset: { upsert: async ({ create }: Record<string, any>) => { state.saved.push(create); return { id: "a1", ...create }; } } } }));
vi.mock("@/lib/server/auth", () => ({ requireAdmin: async () => (state.admin ? { error: null, admin: { id: "admin" } } : { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), admin: null }) }));

import { POST } from "@/app/api/uploads/complete/route";

const publicId = "celebramomentos/customer_upload/2026-12-26/photo";
const secureUrl = `https://res.cloudinary.com/demo/image/upload/v7/${publicId}.jpg`;
const signature = createHash("sha1").update(`public_id=${publicId}&version=7secret`).digest("hex");
const send = async (fields: Record<string, unknown> = {}) => {
  const response = await POST(new NextRequest("http://localhost/api/uploads/complete", { method: "POST", body: JSON.stringify({ publicId, secureUrl, version: 7, signature, fileName: "photo.jpg", mimeType: "image/jpeg", sizeBytes: 1000, kind: "CUSTOMER_UPLOAD", ...fields }) }));
  return { status: response.status, body: await response.json() };
};
let asked: string[] = [];
let answer: () => Response;

beforeEach(() => {
  vi.stubEnv("CLOUDINARY_CLOUD_NAME", "demo"); vi.stubEnv("CLOUDINARY_API_KEY", "key"); vi.stubEnv("CLOUDINARY_API_SECRET", "secret");
  state.admin = true; state.saved = []; asked = [];
  answer = () => Response.json({ input: { width: 720, height: 1280 } });
  vi.stubGlobal("fetch", async (url: string) => { asked.push(url); return answer(); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("/api/uploads/complete", () => {
  it("records the size of the photo with the file", async () => {
    expect((await send()).status).toBe(200);
    expect(asked).toEqual([secureUrl.replace("/image/upload/", "/image/upload/fl_getinfo/")]);
    expect(state.saved[0].metadata).toMatchObject({ publicId, version: 7, width: 720, height: 1280 });
  });

  it("still records the file when its size cannot be read, without inventing one", async () => {
    answer = () => new Response("", { status: 502 });
    expect((await send()).status).toBe(200);
    expect(state.saved[0].metadata).not.toHaveProperty("width");
  });

  it("records nothing for a file Cloudinary did not sign, or without an admin", async () => {
    expect((await send({ signature: "0".repeat(40) })).status).toBe(400);
    state.admin = false;
    expect((await send()).status).toBe(401);
    expect(state.saved).toEqual([]);
    expect(asked).toEqual([]);
  });
});
