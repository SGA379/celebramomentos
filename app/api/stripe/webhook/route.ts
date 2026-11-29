import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { prisma } from "@/lib/server/prisma";
import { stripe } from "@/lib/server/stripe";
import { handlePaidOrderInBackground } from "@/lib/pod/fulfillment";
import { sendOrderConfirmationInBackground } from "@/lib/server/order-email";
import { stripeEnvironment } from "@/lib/server/payment-environment";

export const runtime = "nodejs";
// Leaves time for the print shop submission that continues after the response.
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const signature = request.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!signature || !secret || secret.includes("replace")) return NextResponse.json({ error: "Webhook is not configured" }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 400 });
  }
  if (!event.type.startsWith("checkout.session.")) return NextResponse.json({ received: true });
  const session = event.data.object as Stripe.Checkout.Session;
  const orderId = session.metadata?.orderId;
  if (!orderId) return NextResponse.json({ received: true });

  try {
    await prisma.$transaction(async (tx) => {
      await tx.stripeEvent.create({ data: { id: event.id, type: event.type } });
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { payments: true, discountUsages: true } });
      if (!order) return;
      const payment = order.payments.find((item) => item.stripeCheckoutId === session.id) || order.payments[0];
      if (!payment) return;
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        const paid = session.payment_status === "paid" && session.amount_total === order.totalCents && session.currency === order.currency;
        if (!paid || order.status !== "PENDING") return;
        // Claim the order: if the success page's confirm call got there first, there is nothing left to do.
        const claim = await tx.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "PAID" } });
        if (claim.count === 0) return;
        // The environment (live / test) Stripe reports: print orders are only sent for payments of the site's own environment.
        await tx.payment.update({ where: { id: payment.id }, data: { status: "SUCCEEDED", stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : undefined, raw: { eventId: event.id, type: event.type, environment: stripeEnvironment(event.livemode) } } });
        if (order.discountUsages.length) await tx.discount.update({ where: { id: order.discountUsages[0].discountId }, data: { usedCount: { increment: 1 } }, select: { id: true } });
        const lineIds = Array.isArray(order.cartLineIds) ? order.cartLineIds.filter((value): value is string => typeof value === "string") : [];
        if (order.customerId) await tx.cartLine.deleteMany({ where: lineIds.length ? { customerId: order.customerId, id: { in: lineIds } } : { customerId: order.customerId } });
      } else if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
        if (order.status !== "PENDING") return;
        await tx.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "CANCELLED" } });
        await tx.payment.update({ where: { id: payment.id }, data: { status: event.type.endsWith("expired") ? "CANCELLED" : "FAILED", raw: { eventId: event.id, type: event.type, environment: stripeEnvironment(event.livemode) } } });
      }
    });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
    // A duplicate event is already fully processed and is safe to acknowledge.
    if (error instanceof Error && error.message.includes("Unique constraint")) return NextResponse.json({ received: true });
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
  // The payment is verified (signed Stripe event): send the order to the print shops.
  // handlePaidOrder checks the order itself and is safe to run more than once.
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    handlePaidOrderInBackground(orderId);
    // Re-checks that the order is paid; sent at most once (see lib/server/order-email.ts).
    sendOrderConfirmationInBackground(orderId);
  }
  return NextResponse.json({ received: true });
}
