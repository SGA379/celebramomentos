import { createHash, randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, getCustomerSession, getGuestSession } from "@/lib/server/auth";
import { countAttempt, tooManyAttempts } from "@/lib/server/attempt-limit";
import { handleApiError, jsonError } from "@/lib/server/http";
import { cloudinaryFolder, cloudinaryObjectKey, uploadImageToCloudinary } from "@/lib/server/cloudinary";
import { prisma } from "@/lib/server/prisma";
import { uploadSchema } from "@/lib/server/validation";
import { sniffUploadType } from "@/lib/upload-rules";

export const runtime = "nodejs";
// Cloudinary is retried with backoff (lib/server/cloudinary.ts); leave room for it.
export const maxDuration = 60;

// Files sent through this route (customer photos, card pages) must fit the hosting request limit.
// Admin files of any allowed size go straight to Cloudinary instead (/api/uploads/presign + /complete).
const uploadIdSchema = z.string().uuid().optional();

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") || "CUSTOMER_UPLOAD");
    if (!(file instanceof File)) return jsonError("An image file is required");
    const uploadId = uploadIdSchema.safeParse(form.get("uploadId") ?? undefined);
    if (!uploadId.success) return jsonError("The upload id is not valid", 400);

    const parsed = uploadSchema.safeParse({ fileName: file.name, mimeType: file.type, sizeBytes: file.size, kind });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      if (field === "sizeBytes") return jsonError(file.size ? "This file is larger than 10 MB" : "This file is empty", file.size ? 413 : 400);
      if (field === "mimeType") return jsonError("Choose a JPG, PNG or WebP image", 415);
      return jsonError("This file cannot be uploaded", 400);
    }
    const input = parsed.data;

    const admin = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
    const customer = await getCustomerSession();
    // A guest checkout (lib/server/auth.ts) uploads the photos of the order it is paying for, and nothing else.
    const guest = customer || !admin.error ? null : await getGuestSession();
    if ((input.kind === "PRODUCT_IMAGE" || input.kind === "TEMPLATE_IMAGE" || input.kind === "BANNER" || input.kind === "PRINT_FILE") && admin.error) return admin.error;
    if (input.mimeType === "application/pdf" && input.kind !== "PRINT_FILE") return jsonError("PDF files are only accepted as print files", 400);
    if (admin.error && !customer && !(guest && input.kind === "CUSTOMER_UPLOAD")) return jsonError("Your session has expired. Sign in again to upload photos.", 401);

    const body = Buffer.from(await file.arrayBuffer());
    // The bytes must really be the declared type, so a renamed or damaged file gets a clear answer.
    if (sniffUploadType(body) !== input.mimeType) return jsonError("This file is not a valid JPG, PNG or WebP image", 415);

    // A retried request (same uploadId from the same person) maps to the same file: it is not uploaded twice.
    // The id is hashed with the uploader so nobody can target another person's file.
    const owner = admin.admin?.id ? `admin:${admin.admin.id}` : customer ? `customer:${customer.id}` : `guest:${guest!.id}`;
    const publicId = uploadId.data ? createHash("sha256").update(`${owner}:${uploadId.data}`).digest("hex").slice(0, 32) : randomUUID();
    const objectKey = cloudinaryObjectKey(`${cloudinaryFolder(input.kind)}/${publicId}`);
    if (uploadId.data) {
      const existing = await prisma.asset.findUnique({ where: { objectKey } });
      if (existing) return NextResponse.json({ asset: existing, reused: true });
    }

    if (owner.startsWith("guest:") && (await countAttempt("guest-upload", request)).blocked) return tooManyAttempts("Too many photos were uploaded from this connection. Wait a few minutes and try again.");
    const uploaded = await uploadImageToCloudinary({ body, fileName: input.fileName, mimeType: input.mimeType, kind: input.kind, publicId });
    const data = { objectKey: cloudinaryObjectKey(uploaded.publicId), bucket: "cloudinary", url: uploaded.secureUrl, kind: input.kind, mimeType: input.mimeType, sizeBytes: uploaded.bytes, originalName: input.fileName, metadata: { provider: "cloudinary", publicId: uploaded.publicId, version: uploaded.version, assetId: uploaded.assetId, width: uploaded.width, height: uploaded.height } };
    // Upsert: two copies of the same retried request can finish together.
    const asset = await prisma.asset.upsert({ where: { objectKey: data.objectKey }, update: {}, create: data });
    return NextResponse.json({ asset }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
