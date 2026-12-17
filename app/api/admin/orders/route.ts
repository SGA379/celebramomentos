import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonError } from "@/lib/server/http";
import { itemCustomization, itemProvider, serializeOrder } from "@/lib/server/orders";
import { prisma } from "@/lib/server/prisma";
import { cancelFulfillment, readArtwork, syncStaleFulfillments } from "@/lib/pod/fulfillment";
import { podProviderLabel } from "@/lib/products";

export const dynamic = "force-dynamic";

// Orders with their payment and print statuses. Print statuses not read from the print shop for a few
// minutes are refreshed first, so the page shows the latest without any button.
// `?view=archived` lists the archived orders instead of the active ones (the default).
// The savings of the promotional packs in an order: each pack counted once, whatever number of lines it has.
function packSavings(items: { bundle: { id: string; instance: string; savingsCents: number } | null }[]) {
  const groups = new Map<string, number>();
  for (const item of items) if (item.bundle) groups.set(`${item.bundle.id}:${item.bundle.instance}`, item.bundle.savingsCents);
  return Array.from(groups.values()).reduce((sum, cents) => sum + cents, 0);
}

export async function GET(request: NextRequest) {
  const { error } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  const archived = request.nextUrl.searchParams.get("view") === "archived";
  try {
    const [active, archivedCount] = await Promise.all([prisma.order.count({ where: { archivedAt: null } }), prisma.order.count({ where: { archivedAt: { not: null } } })]);
    const orders = await prisma.order.findMany({
      where: archived ? { archivedAt: { not: null } } : { archivedAt: null },
      include: { items: true, customer: true, payments: { orderBy: { createdAt: "desc" }, take: 1, select: { provider: true, status: true } }, _count: { select: { fulfillments: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    await syncStaleFulfillments({ orderIds: orders.filter((order) => order._count.fulfillments).map((order) => order.id) });
    const fulfillments = await prisma.podFulfillment.findMany({ where: { orderId: { in: orders.map((order) => order.id) } }, select: { orderId: true, provider: true, mode: true, status: true, providerStatus: true, carrier: true, trackingNumber: true, trackingUrl: true, lastSyncedAt: true, tracking: true, deliveredAt: true } });
    return NextResponse.json({
      counts: { active, archived: archivedCount },
      orders: orders.map(({ _count: _ignored, ...order }) => {
        const prints = fulfillments.filter((item) => item.orderId === order.id);
        // Every item with what the customer designed and the print files made for its print shop.
        const items = order.items.map((item) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPriceCents / 100,
          provider: itemProvider(item),
          productRef: item.podProductRef,
          ...itemCustomization(item.personalization),
          printFiles: readArtwork(item.podArtwork).flatMap((slot) => (slot.url ? [{ url: slot.url, area: slot.area, unit: slot.unit, kind: slot.kind ?? null, source: slot.source }] : [])),
        }));
        const billing = order.billingAddress && typeof order.billingAddress === "object" && !Array.isArray(order.billingAddress) ? order.billingAddress as Record<string, unknown> : null;
        return {
          // With its print orders: the stage, every parcel's tracking and the delivery estimate.
          ...serializeOrder({ ...order, fulfillments: prints }),
          archivedAt: order.archivedAt ? order.archivedAt.toISOString() : null,
          payment: order.payments[0] ? { provider: order.payments[0].provider, status: order.payments[0].status } : null,
          fulfillments: prints.map(({ orderId: _orderId, tracking: _tracking, ...item }) => item),
          // discount = pack savings + the discount code's; packSavings is the first part (each pack counted once).
          totals: { subtotal: order.subtotalCents / 100, shipping: order.shippingCents / 100, discount: order.discountCents / 100, packSavings: packSavings(items) / 100, total: order.totalCents / 100, currency: order.currency },
          // The customer account the order belongs to (guest checkouts have none). Never the password hash.
          customer: order.customer ? { name: order.customer.name, email: order.customer.email, phone: order.customer.phone } : null,
          billingAddress: billing,
          items,
          // The print shops of the order: its print orders, else where its items will be sent.
          providers: Array.from(new Set([...prints.map((item) => item.provider), ...items.map((item) => item.provider)].filter((value): value is NonNullable<typeof value> => Boolean(value)))),
        };
      }),
    });
  } catch (reason) {
    return handleApiError(reason);
  }
}

// Archives (`?id=…&action=archive`) or restores (`&action=restore`) an order. Archiving only moves it out of the
// active Orders list: only `archivedAt` is written (`updatedAt` is passed back unchanged, so it stays as it was too). Payments, print
// orders, statuses and every other detail are left exactly as they are, and webhooks, the scheduled print checks
// and the customer's account keep working on it. Order statuses are set only by the payment and print-shop
// integrations; they cannot be edited here.
export async function PATCH(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  const id = request.nextUrl.searchParams.get("id");
  const action = request.nextUrl.searchParams.get("action");
  if (action !== "archive" && action !== "restore") {
    return NextResponse.json({ error: "Order statuses are updated automatically by the payment and print-shop integrations and cannot be changed by hand." }, { status: 405, headers: { Allow: "GET, PATCH, DELETE" } });
  }
  if (!id) return jsonError("Order id is required");
  try {
    const order = await prisma.order.findUnique({ where: { id }, select: { id: true, number: true, archivedAt: true, updatedAt: true } });
    if (!order) return jsonError("This order no longer exists", 404);
    // Already in the wanted state (e.g. a second click): nothing to change.
    if ((action === "archive") === Boolean(order.archivedAt)) return NextResponse.json({ ok: true, archivedAt: order.archivedAt?.toISOString() ?? null, unchanged: true });
    const archivedAt = action === "archive" ? new Date() : null;
    await prisma.$transaction([
      prisma.order.update({ where: { id }, data: { archivedAt, updatedAt: order.updatedAt }, select: { id: true } }),
      prisma.auditLog.create({ data: { adminUserId: admin!.id.startsWith("local") ? null : admin!.id, action: action === "archive" ? "ARCHIVE" : "RESTORE", entity: "Order", entityId: id, metadata: { number: order.number } } }),
    ]);
    return NextResponse.json({ ok: true, archivedAt: archivedAt?.toISOString() ?? null });
  } catch (reason) {
    return handleApiError(reason);
  }
}

// Deleting removes the order and what belongs only to it (items, payments, print orders, discount
// usages: onDelete Cascade in the schema). Customers, products and uploaded files are kept.
export async function DELETE(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER"]);
  if (error) return error;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Order id is required");
  try {
    // Print orders already sent are cancelled at their print shop first, so a deleted order is never produced.
    // If one cannot be cancelled (already in production), nothing is deleted unless the admin insists (force=1).
    const force = request.nextUrl.searchParams.get("force") === "1";
    const sent = await prisma.podFulfillment.findMany({ where: { orderId: id, status: { in: ["SUBMITTING", "SUBMITTED", "IN_PRODUCTION"] } }, select: { id: true, provider: true } });
    const failures: string[] = [];
    for (const fulfillment of sent) {
      const result = await cancelFulfillment(fulfillment.id);
      if (!result.ok) failures.push(`${podProviderLabel(fulfillment.provider)}: ${result.message || "not cancelled"}`);
    }
    if (failures.length && !force) return NextResponse.json({ error: `Not deleted. This print order could not be cancelled — ${failures.join(" · ")}`, cancelFailed: true }, { status: 409 });
    await prisma.order.delete({ where: { id } });
    await prisma.auditLog.create({ data: { adminUserId: admin!.id.startsWith("local") ? null : admin!.id, action: "DELETE", entity: "Order", entityId: id } });
    return NextResponse.json({ ok: true });
  } catch (reason) {
    return handleApiError(reason);
  }
}
