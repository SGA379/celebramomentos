import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";

export const dynamic = "force-dynamic";

// Orders paid with test money (Stripe test mode, PayPal sandbox) while the shop was being built are in the same
// database. They are not sales: the live site leaves them out of its totals (they were 30 of its first 39 paid
// orders). Other environments count everything, since all they have is test orders.
const TEST_PAYMENT: Prisma.PaymentWhereInput = { OR: [{ stripeCheckoutId: { startsWith: "cs_test_" } }, { raw: { path: ["environment"], equals: "test" } }] };

export async function GET() {
  const { error } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  const sales: Prisma.OrderWhereInput = process.env.VERCEL_ENV === "production" ? { NOT: { payments: { some: TEST_PAYMENT } } } : {};
  try {
    const [orders, customers, products, revenue] = await Promise.all([
      prisma.order.count({ where: sales }),
      prisma.customer.count(),
      prisma.product.count({ where: { active: true } }),
      prisma.order.aggregate({ _sum: { totalCents: true }, where: { ...sales, status: { in: ["PAID", "PROCESSING", "SHIPPED", "DELIVERED"] } } }),
    ]);
    const recent = await prisma.order.findMany({ where: sales, include: { items: true }, orderBy: { createdAt: "desc" }, take: 5 });
    return NextResponse.json({
      orders,
      customers,
      products,
      revenueCents: revenue._sum.totalCents || 0,
      recent: recent.map((order) => ({ id: order.number, dbId: order.id, email: order.email, amount: order.totalCents / 100, status: order.status })),
    });
  } catch (reason) {
    return handleApiError(reason);
  }
}
