import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { bundleInclude, bundleViews, checkBundleInput, parseBundleInput, revalidateBundlePages } from "@/lib/server/bundles";
import { handleApiError, jsonError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";

export const dynamic = "force-dynamic";

const auditUser = (admin: { id: string }) => (admin.id.startsWith("local") ? null : admin.id);

// Edits a pack: its details, price, dates, status (activate / switch off / archive) and its products.
export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  try {
    const existing = await prisma.bundle.findUnique({ where: { id: params.id }, select: { id: true, slug: true } });
    if (!existing) return jsonError("The pack was not found", 404);
    const input = parseBundleInput(await request.json());
    const checked = await checkBundleInput(input);
    const updated = await prisma.$transaction(async (tx) => {
      // A product (and size) that stays in the pack keeps its id: customers who already have it in their basket
      // for this pack keep the pack price. Products taken out are removed and new ones added. The address
      // (slug) stays so shared links keep working.
      const key = (item: { productId: string; variantId: string | null }) => `${item.productId}:${item.variantId ?? ""}`;
      const current = await tx.bundleItem.findMany({ where: { bundleId: existing.id }, select: { id: true, productId: true, variantId: true } });
      const idByKey = new Map(current.map((item) => [key(item), item.id]));
      const kept = checked.items.flatMap((item) => { const id = idByKey.get(key(item)); return id ? [{ id, quantity: item.quantity, sortOrder: item.sortOrder }] : []; });
      const added = checked.items.filter((item) => !idByKey.has(key(item)));
      await tx.bundleItem.deleteMany({ where: { bundleId: existing.id, id: { notIn: kept.map((item) => item.id) } } });
      for (const item of kept) await tx.bundleItem.update({ where: { id: item.id }, data: { quantity: item.quantity, sortOrder: item.sortOrder } });
      const bundle = await tx.bundle.update({
        where: { id: existing.id },
        data: { name: input.name, description: input.description || null, imageUrl: input.imageUrl || null, priceCents: input.priceCents, status: input.status, startsAt: checked.startsAt, endsAt: checked.endsAt, ...(added.length ? { items: { create: added } } : {}) },
        include: bundleInclude,
      });
      await tx.auditLog.create({ data: { adminUserId: auditUser(admin!), action: "UPDATE", entity: "Bundle", entityId: bundle.id, metadata: { name: bundle.name, status: bundle.status, priceCents: bundle.priceCents } } });
      return bundle;
    });
    revalidateBundlePages(updated.slug);
    return NextResponse.json({ bundle: (await bundleViews([updated]))[0] });
  } catch (reason) {
    return handleApiError(reason);
  }
}

// Deletes a pack. Orders already placed keep their lines (they carry the pack's name); carts that still hold
// the pack's products charge them at the normal prices.
export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  try {
    const existing = await prisma.bundle.findUnique({ where: { id: params.id }, select: { id: true, slug: true, name: true } });
    if (!existing) return jsonError("The pack was not found", 404);
    await prisma.$transaction([
      prisma.bundle.delete({ where: { id: existing.id } }),
      prisma.auditLog.create({ data: { adminUserId: auditUser(admin!), action: "DELETE", entity: "Bundle", entityId: existing.id, metadata: { name: existing.name } } }),
    ]);
    revalidateBundlePages(existing.slug);
    return NextResponse.json({ ok: true, deleted: true });
  } catch (reason) {
    return handleApiError(reason);
  }
}
