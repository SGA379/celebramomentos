import { NextRequest, NextResponse } from "next/server";
import { canAccessOrder, getCheckoutBuyer } from "@/lib/server/auth";
import { handleApiError, jsonError } from "@/lib/server/http";
import { serializeOrder } from "@/lib/server/orders";
import { purchaseItems } from "@/lib/purchase-items";
import { prisma } from "@/lib/server/prisma";
import { stripe } from "@/lib/server/stripe";
import { handlePaidOrderInBackground } from "@/lib/pod/fulfillment";
import { sendOrderConfirmationInBackground } from "@/lib/server/order-email";
import { stripeEnvironment, stripeEnvironmentAccepted } from "@/lib/server/payment-environment";

export const runtime = "nodejs";
// Leaves time for the print shop submission that continues after the response.
export const maxDuration = 60;

// Confirms a Stripe payment for the success page. Allowed for the account the order belongs to, or, for a
// guest order, for the guest session that created it (lib/server/auth.ts); anyone else gets "not found".
export async function POST(request: NextRequest) {
  const buyer = await getCheckoutBuyer();
  if (!buyer.customer && !buyer.guest) return jsonError("Unauthorized", 401);
  try {
    const body = await request.json() as { sessionId?: string };
    if (!body.sessionId) return jsonError("sessionId is required");
    const session = await stripe.checkout.sessions.retrieve(body.sessionId);
    const orderId = session.metadata?.orderId;
    if (!orderId) return jsonError("Order not found for this session", 404);
    const order = await prisma.order.findFirst({ where: { id: orderId }, include: { items: true, payments: true, discountUsages: true } });
    if (!order || !canAccessOrder(order, buyer)) return jsonError("Order not found", 404);
    // The production site only takes live payments: a Stripe test-mode session never changes a production order.
    if (!stripeEnvironmentAccepted(session.livemode)) {
      console.error("Stripe test-mode checkout session refused on the production site", { orderId: order.id });
      return jsonError("This payment was made in Stripe test mode and is not accepted by the live shop", 409);
    }
    const payment = order.payments.find((item) => item.stripeCheckoutId === session.id) || order.payments[0];
    const paid = session.payment_status === "paid" && session.amount_total === order.totalCents && session.currency === order.currency;
    if (paid && order.status === "PENDING") {
      // The Stripe webhook (or a second request for the same session) can mark the order paid between
      // the read above and this write. The status change is a conditional update that claims the
      // order: only the request that claims it does the rest, and the other one simply reports
      // the order as paid. (It used to throw "record not found", which the success page showed as a failure.)
      const claimed = await prisma.$transaction(async (tx) => {
        const claim = await tx.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "PAID" } });
        if (claim.count === 0) return false;
        // The environment (live / test) Stripe reports for the session: print orders are only sent for payments of the site's own environment.
        await tx.payment.updateMany({ where: { orderId: order.id, status: "PENDING" }, data: { status: "SUCCEEDED", stripeCheckoutId: session.id, stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : undefined, raw: { sessionId: session.id, environment: stripeEnvironment(session.livemode) } } });
        if (order.discountUsages.length) await tx.discount.update({ where: { id: order.discountUsages[0].discountId }, data: { usedCount: { increment: 1 } }, select: { id: true } });
        // Only an account has stored cart lines; a guest's cart lives in their browser and is emptied there.
        const lineIds = Array.isArray(order.cartLineIds) ? order.cartLineIds.filter((value): value is string => typeof value === "string") : [];
        if (order.customerId) await tx.cartLine.deleteMany({ where: lineIds.length ? { customerId: order.customerId, id: { in: lineIds } } : { customerId: order.customerId } });
        return true;
      });
      if (claimed) {
        // Verified with Stripe above (session retrieved server-side, amount and currency checked).
        handlePaidOrderInBackground(order.id);
        sendOrderConfirmationInBackground(order.id);
      }
    } else if (session.status === "expired" && order.status === "PENDING") {
      await prisma.$transaction([
        prisma.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "CANCELLED" } }),
        prisma.payment.updateMany({ where: { orderId: order.id, status: "PENDING" }, data: { status: "CANCELLED" } }),
      ]);
    }
    const refreshed = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
    // livePayment: Stripe took real money (live keys). Test-mode payments are never reported as ad conversions.
    // purchaseItems: the order's stored lines for the purchase event's `items` (lib/purchase-items.ts).
    return NextResponse.json({ order: serializeOrder(refreshed), purchaseItems: purchaseItems(refreshed.items), guest: !refreshed.customerId, paid: refreshed.status === "PAID" || refreshed.status === "PROCESSING" || refreshed.status === "SHIPPED" || refreshed.status === "DELIVERED", livePayment: stripeEnvironment(session.livemode) === "live" });
  } catch (reason) {
    return handleApiError(reason);
  }
}
