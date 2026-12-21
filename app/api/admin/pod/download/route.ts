import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";
import { cloudinaryArchiveUrl, cloudinaryDownloadUrl, cloudinaryStoredFile } from "@/lib/server/cloudinary";
import { readArtwork } from "@/lib/pod/fulfillment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Files of one order item an admin may download: the customer's uploaded photos and the print files made or
// attached for it (calendar PDF, print artwork, card pages). Nothing else of the account can be fetched here.
function customerPhotos(item: { personalization: Prisma.JsonValue | null }) {
  const personalization = item.personalization && typeof item.personalization === "object" && !Array.isArray(item.personalization) ? (item.personalization as Record<string, Prisma.JsonValue>) : {};
  const product = personalization.product && typeof personalization.product === "object" && !Array.isArray(personalization.product) ? (personalization.product as Record<string, Prisma.JsonValue>) : {};
  return (Array.isArray(product.photos) ? product.photos : []).filter((photo): photo is string => typeof photo === "string");
}

function itemFiles(item: { personalization: Prisma.JsonValue | null; podArtwork: Prisma.JsonValue | null }) {
  const urls = new Set<string>(customerPhotos(item));
  for (const slot of readArtwork(item.podArtwork)) {
    for (const url of [slot.url, slot.original, ...(slot.references ?? []).map((page) => page.url)]) if (typeof url === "string") urls.add(url);
  }
  return urls;
}

// Downloads one file of an order item, exactly as stored (the customer's original upload, or the print-ready
// PDF), or (?all=photos) one ZIP of all the customer's uploaded photos, through a signed link that expires in
// 5 minutes. Admins only; every download is recorded.
export async function GET(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  const itemId = request.nextUrl.searchParams.get("item")?.trim() ?? "";
  const url = request.nextUrl.searchParams.get("url")?.trim() ?? "";
  const all = request.nextUrl.searchParams.get("all") === "photos";
  if (!/^c[a-z0-9]{20,40}$/.test(itemId) || (!all && (!url.startsWith("https://") || url.length > 2000))) return jsonError("Unknown file", 400);
  try {
    const item = await prisma.orderItem.findUnique({ where: { id: itemId }, select: { id: true, orderId: true, personalization: true, podArtwork: true, order: { select: { number: true } } } });
    if (!item) return jsonError("This file does not belong to this order item", 404);
    const audit = (metadata: Prisma.InputJsonValue) => prisma.auditLog.create({ data: { adminUserId: admin!.id.startsWith("local") ? null : admin!.id, action: "POD_DOWNLOAD_FILE", entity: "OrderItem", entityId: item.id, metadata } });
    let link: string;
    if (all) {
      const photos = Array.from(new Set(customerPhotos(item))).map(cloudinaryStoredFile).filter((file): file is NonNullable<typeof file> => file?.resourceType === "image");
      if (!photos.length) return jsonError("This order item has no uploaded photo stored by this shop", 404);
      await audit({ orderId: item.orderId, zip: true, publicIds: photos.map((file) => file.publicId) });
      link = cloudinaryArchiveUrl(photos.map((file) => file.publicId), `${item.order.number}-photos`);
    } else {
      if (!itemFiles(item).has(url)) return jsonError("This file does not belong to this order item", 404);
      const file = cloudinaryStoredFile(url);
      if (!file) return jsonError("Only files stored by this shop can be downloaded here", 400);
      await audit({ orderId: item.orderId, publicId: file.publicId, resourceType: file.resourceType });
      link = cloudinaryDownloadUrl(file);
    }
    const response = NextResponse.redirect(link, 302);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (reason) {
    return handleApiError(reason);
  }
}
