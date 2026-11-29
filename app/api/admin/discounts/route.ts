import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { seedDiscountCodes } from "@/lib/server/catalog";
import { handleApiError, jsonError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";
import { discountSchema, discountUpdateSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

// The usage count tells the admin page whether deleting removes the code or archives it.
const withUsage = { _count: { select: { usages: true } } } satisfies Prisma.DiscountInclude;

const audit = (db: Prisma.TransactionClient | typeof prisma, adminId: string, action: string, entityId: string, code: string) =>
  db.auditLog.create({ data: { adminUserId: adminId.startsWith("local") ? null : adminId, action, entity: "Discount", entityId, metadata: { code } } });

// Validation problems are answered with the sentence to show beside the form.
function failure(reason: unknown) {
  if (reason instanceof ZodError) return jsonError(reason.issues[0]?.message || "Check the form and try again", 400);
  if (reason instanceof Prisma.PrismaClientKnownRequestError) {
    if (reason.code === "P2002") return jsonError("A discount code with this name already exists", 409);
    if (reason.code === "P2034") return jsonError("The code changed while saving (a customer may be using it). Try again", 409);
  }
  if (reason instanceof SyntaxError) return jsonError("The request is not valid", 400);
  return handleApiError(reason);
}

// Code names are unique, including the ones kept for past orders after being deleted.
async function nameTaken(code: string, exceptId?: string) {
  const other = await prisma.discount.findUnique({ where: { code }, select: { id: true, archivedAt: true } });
  if (!other || other.id === exceptId) return null;
  return jsonError(other.archivedAt ? `${code} is a deleted code that past orders still use. Restore it from “Deleted codes”, or choose another name` : `A discount code named ${code} already exists`, 409);
}

export async function GET() {
  const { error } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  try { return NextResponse.json({ discounts: await prisma.discount.findMany({ orderBy: { createdAt: "desc" }, include: withUsage }) }); }
  catch (reason) { return failure(reason); }
}

export async function POST(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  try {
    const input = discountSchema.parse(await request.json());
    const code = input.code.toUpperCase();
    const taken = await nameTaken(code);
    if (taken) return taken;
    const discount = await prisma.discount.create({ data: { ...input, code, percentage: input.percentage || null, amountCents: input.amountCents || null, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }, include: withUsage });
    await audit(prisma, admin!.id, "CREATE", discount.id, code);
    return NextResponse.json({ discount }, { status: 201 });
  } catch (reason) { return failure(reason); }
}

// Edits a code. Only the fields sent are changed. Orders already placed keep the amount they were given.
// `?action=restore` brings a deleted code back (disabled until it is enabled).
export async function PATCH(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Discount id is required");
  try {
    const current = await prisma.discount.findUnique({ where: { id }, select: { id: true, code: true, percentage: true, amountCents: true, archivedAt: true } });
    if (!current) return jsonError("This discount code no longer exists", 404);
    if (request.nextUrl.searchParams.get("action") === "restore") {
      if (!current.archivedAt) return jsonError("This code is not deleted", 409);
      const discount = await prisma.discount.update({ where: { id }, data: { archivedAt: null, active: false }, include: withUsage });
      await audit(prisma, admin!.id, "RESTORE", id, current.code);
      return NextResponse.json({ discount });
    }
    if (current.archivedAt) return jsonError("This code was deleted. Restore it before changing it", 409);
    const input = discountUpdateSchema.parse(await request.json());
    // Choosing one kind of discount clears the other, so a code is never both a percentage and an amount.
    const percentage = input.percentage ? input.percentage : input.amountCents ? null : input.percentage;
    const amountCents = input.amountCents ? input.amountCents : input.percentage ? null : input.amountCents;
    if (input.percentage !== undefined || input.amountCents !== undefined) {
      const next = { percentage: percentage !== undefined ? percentage : current.percentage, amountCents: amountCents !== undefined ? amountCents : current.amountCents };
      if (Boolean(next.percentage) === Boolean(next.amountCents)) return jsonError("Choose a percentage or a fixed amount", 400);
    }
    const code = input.code?.toUpperCase();
    if (code && code !== current.code) {
      const taken = await nameTaken(code, id);
      if (taken) return taken;
      // A starter code that is renamed must not be created again (lib/server/catalog.ts).
      await seedDiscountCodes();
    }
    const discount = await prisma.discount.update({
      where: { id },
      data: { ...input, code, percentage, amountCents, ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt ? new Date(input.expiresAt) : null } : {}) },
      include: withUsage,
    });
    await audit(prisma, admin!.id, "UPDATE", id, discount.code);
    return NextResponse.json({ discount });
  } catch (reason) { return failure(reason); }
}

// Deletes a code. One that no order ever used is removed. One that orders used is archived instead (disabled
// and moved to “Deleted codes”), so those orders keep their discount record.
export async function DELETE(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Discount id is required");
  try {
    // A starter code that is deleted must not be created again (lib/server/catalog.ts).
    await seedDiscountCodes();
    // Serializable: a checkout using the code at the same moment cannot lose its usage record.
    const outcome = await prisma.$transaction(async (tx) => {
      const current = await tx.discount.findUnique({ where: { id }, select: { id: true, code: true, usedCount: true, archivedAt: true, ...withUsage } });
      if (!current) return null;
      if (current.archivedAt) return { result: "archived" as const, code: current.code };
      const used = current.usedCount > 0 || current._count.usages > 0;
      if (used) await tx.discount.update({ where: { id }, data: { active: false, archivedAt: new Date() }, select: { id: true } });
      else await tx.discount.delete({ where: { id }, select: { id: true } });
      await audit(tx, admin!.id, used ? "ARCHIVE" : "DELETE", id, current.code);
      return { result: used ? "archived" as const : "deleted" as const, code: current.code };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!outcome) return jsonError("This discount code no longer exists", 404);
    return NextResponse.json({ ok: true, ...outcome });
  } catch (reason) { return failure(reason); }
}
