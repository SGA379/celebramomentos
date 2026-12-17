import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { getGuestSession, setGuestCookie } from "@/lib/server/auth";
import { handleApiError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";

export const dynamic = "force-dynamic";

// Guest checkout (lib/server/auth.ts): starts a guest session for a visitor who chose to buy without an
// account, or renews the one this browser already has (keeping its orders). The session only allows uploading
// the order's photos and paying for, and confirming, this browser's own orders.
export async function POST() {
  try {
    const existing = await getGuestSession();
    const response = NextResponse.json({ guest: true });
    await setGuestCookie(response, existing || { id: randomUUID(), orderIds: [] });
    return response;
  } catch (reason) {
    return handleApiError(reason);
  }
}

// The status of this guest session's own orders, so the cart can drop lines that were paid for even when the
// guest never reached the success page (components/checkout-reconciler.tsx). Nothing else about the orders.
export async function GET() {
  try {
    const guest = await getGuestSession();
    if (!guest) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const orders = guest.orderIds.length
      ? await prisma.order.findMany({ where: { id: { in: guest.orderIds }, customerId: null }, select: { id: true, status: true } })
      : [];
    return NextResponse.json({ orders: orders.map((order) => ({ dbId: order.id, orderStatus: order.status })) });
  } catch (reason) {
    return handleApiError(reason);
  }
}
