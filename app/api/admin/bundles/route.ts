import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { bundleInclude, bundleViews, checkBundleInput, parseBundleInput, revalidateBundlePages, uniqueBundleSlug } from "@/lib/server/bundles";
import { handleApiError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";

export const dynamic = "force-dynamic";

// Every pack (any status), newest first, with what its products cost and the saving.
export async function GET() {
  const { error } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  try {
    const rows = await prisma.bundle.findMany({ include: bundleInclude, orderBy: { createdAt: "desc" } });
    return NextResponse.json({ bundles: await bundleViews(rows) });
  } catch (reason) {
    return handleApiError(reason);
  }
}

export async function POST(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  try {
    const input = parseBundleInput(await request.json());
    const checked = await checkBundleInput(input);
    const slug = await uniqueBundleSlug(input.name);
    const created = await prisma.$transaction(async (tx) => {
      const bundle = await tx.bundle.create({
        data: { slug, name: input.name, description: input.description || null, imageUrl: input.imageUrl || null, priceCents: input.priceCents, status: input.status, startsAt: checked.startsAt, endsAt: checked.endsAt, items: { create: checked.items } },
        include: bundleInclude,
      });
      await tx.auditLog.create({ data: { adminUserId: admin!.id.startsWith("local") ? null : admin!.id, action: "CREATE", entity: "Bundle", entityId: bundle.id, metadata: { name: bundle.name, status: bundle.status, priceCents: bundle.priceCents } } });
      return bundle;
    });
    revalidateBundlePages(created.slug);
    return NextResponse.json({ bundle: (await bundleViews([created]))[0] }, { status: 201 });
  } catch (reason) {
    return handleApiError(reason);
  }
}
