import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { prisma } from "@/lib/server/prisma";
import { stripe } from "@/lib/server/stripe";
import { handlePaidOrderInBackground } from "@/lib/pod/fulfillment";
import { sendOrderConfirmationInBackground } from "@/lib/server/order-email";
import { stripeEnvironment, stripeEnvironmentAccepted } from "@/lib/server/payment-environment";
import { recordStripeRefund } from "@/lib/server/refunds";

export const runtime = "nodejs";
// Leaves time for the print shop submission that continues after the response.
export const maxDuration = 60;

// The event id was stored before: this delivery is a repeat of one that was fully processed.
const isDuplicateEvent = (error: unknown) => error instanceof Error && error.message.includes("Unique constraint");

export async function POST(request: NextRequest) {
  const signature = request.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!signature || !secret || secret.includes("replace")) return NextResponse.json({ error: "Webhook is not configured" }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, secret);
  } catch (reason) {
    // No usable secret key for this environment (lib/server/stripe.ts): a configuration error, logged, and answered
    // with 500 so Stripe delivers the event again once it is fixed.
    if (reason instanceof Error && reason.name === "StripeConfigurationError") {
      console.error("Stripe webhook refused: Stripe is not configured for this environment", { message: reason.message });
      return NextResponse.json({ error: "Stripe is not configured" }, { status: 500 });
    }
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 400 });
  }
  // The production site only takes live payments: a test-mode event is acknowledged (so Stripe stops sending it),
  // logged, and never applied to an order or a refund.
  if (!stripeEnvironmentAccepted(event.livemode)) {
    console.error("Stripe test-mode event refused on the production site", { eventId: event.id, type: event.type });
    return NextResponse.json({ received: true, ignored: "test-mode event on the production site" });
  }
  // A refund made in the Stripe dashboard: the order is no longer paid, so nothing unsent may be printed.
  if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.stripeEvent.create({ data: { id: event.id, type: event.type } });
        await recordStripeRefund(tx, charge);
      });
    } catch (error) {
      if (isDuplicateEvent(error)) return NextResponse.json({ received: true });
      console.error("Stripe refund could not be recorded", { eventId: event.id, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
      return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
    }
    return NextResponse.json({ received: true });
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
        if (!paid) {
          // "unpaid" is a payment method still being processed (a later event follows). Paid, but not what the
          // order costs, is never accepted: it needs a person to look at it.
          if (session.payment_status === "paid") console.error("Stripe payment does not match its order", { orderId: order.id, eventId: event.id });
          return;
        }
        if (order.status !== "PENDING") {
          // The money was taken for an order that had been closed meanwhile: kept on the payment so it can be
          // found and refunded. The order stays closed (nothing is printed), as with PayPal.
          if (order.status === "CANCELLED" && payment.status !== "SUCCEEDED" && payment.status !== "REFUNDED") {
            await tx.payment.update({ where: { id: payment.id }, data: { status: "SUCCEEDED", stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : undefined, raw: { eventId: event.id, type: event.type, environment: stripeEnvironment(event.livemode), capturedAfterOrderClosed: true } } });
            console.error("Stripe payment received for a closed order", { orderId: order.id, eventId: event.id });
          }
          return;
        }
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
    // A duplicate event is already fully processed and is safe to acknowledge.
    if (isDuplicateEvent(error)) return NextResponse.json({ received: true });
    // Answered with 500 so Stripe delivers it again; logged, because a payment is waiting to be recorded.
    console.error("Stripe webhook could not be processed", { eventId: event.id, type: event.type, orderId, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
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
