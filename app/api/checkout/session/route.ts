import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { canAccessOrder, getCheckoutBuyer, rememberGuestOrder } from "@/lib/server/auth";
import { checkoutOrigin, createPendingOrder, markOrderFailed, parseCheckoutRequest } from "@/lib/server/checkout";
import { handleApiError, jsonError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";
import { assertStripeConfigured, stripe } from "@/lib/server/stripe";
import { stripeCustomerFor } from "@/lib/server/stripe-customer";

export const runtime = "nodejs";

// A signed-in customer pays for their stored cart; a guest (a guest session from /api/checkout/guest) pays for
// the cart lines sent with the request. Both are priced again on the server.
export async function POST(request: NextRequest) {
  const buyer = await getCheckoutBuyer();
  const { customer, guest } = buyer;
  if (!customer && !guest) return jsonError("Inicia sesión o continúa como invitado para pagar.", 401);
  try {
    assertStripeConfigured();
    const { customerId, input, guestItems } = parseCheckoutRequest(await request.json(), buyer);
    if (input.payment !== "card") return jsonError("Only Stripe card payments are enabled on this route.", 400);
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || randomUUID();
    const existing = await prisma.order.findUnique({ where: { checkoutIdempotencyKey: idempotencyKey }, include: { payments: true } });
    if (existing && !canAccessOrder(existing, buyer)) return jsonError("This payment attempt belongs to another customer.", 409);
    if (existing?.payments[0]?.stripeCheckoutId) {
      const session = await stripe.checkout.sessions.retrieve(existing.payments[0].stripeCheckoutId);
      return NextResponse.json({ orderId: existing.id, orderNumber: existing.number, checkoutUrl: session.url });
    }

    const { order, lines, baseShippingCents, surcharges, discountCents, bundleSavingsCents, discountCode } = await createPendingOrder({ customerId, guestItems, input, idempotencyKey, provider: "stripe" });
    let couponId: string | null = null;
    try {
      const origin = checkoutOrigin(request.nextUrl.origin);
      // The discount decided by the server (lib/server/discounts.ts) is given to Stripe as a
      // one-time coupon for exactly that amount (the pack saving plus the code's discount), so Stripe charges
      // order.totalCents. Without it Stripe
      // would charge the full price and the paid order would never match its total.
      // The coupon and customer prefill are independent Stripe calls. Run them in
      // parallel to reduce checkout latency; either result remains optional only
      // where it was optional before.
      const [createdCoupon, stripeCustomer] = await Promise.all([
        discountCents > 0
          ? stripe.coupons.create({ amount_off: discountCents, currency: "eur", duration: "once", max_redemptions: 1, name: [bundleSavingsCents > 0 ? "Pack" : null, discountCode ? `Descuento ${discountCode}` : null].filter(Boolean).join(" + ").slice(0, 40), metadata: { orderId: order.id, code: discountCode || "" } }, { idempotencyKey: `coupon-${idempotencyKey}` })
          : Promise.resolve(null),
        // Prefill Stripe Checkout with the details already given on our checkout page. If the
        // Customer cannot be prepared the payment still goes ahead with just the email. A guest has no
        // account to attach a Stripe Customer to: Stripe gets their email only.
        !customer ? Promise.resolve(null) : stripeCustomerFor(stripe, customer.id, input).catch((reason) => {
          console.error("[stripe] customer prefill failed; continuing with email only", { orderId: order.id, message: reason instanceof Error ? reason.message.slice(0, 200) : "unknown" });
          return null;
        }),
      ]);
      couponId = createdCoupon?.id || null;
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        ...(couponId ? { discounts: [{ coupon: couponId }] } : {}),
        ...(stripeCustomer
          // Changes the customer makes on Stripe's page are saved back to the Customer.
          ? { customer: stripeCustomer, customer_update: { name: "auto", address: "auto" } }
          : { customer_email: input.email.trim().toLowerCase() }),
        line_items: [
          ...lines.map((line) => ({ price_data: { currency: "eur", product_data: { name: line.name }, unit_amount: line.unitPriceCents }, quantity: line.quantity })),
          // Delivery as stored in order.shippingCents: the delivery rate and each island extra charge.
          ...(baseShippingCents ? [{ price_data: { currency: "eur", product_data: { name: "Entrega normal" }, unit_amount: baseShippingCents }, quantity: 1 }] : []),
          ...surcharges.map((charge) => ({ price_data: { currency: "eur", product_data: { name: charge.label }, unit_amount: charge.amountCents }, quantity: 1 })),
        ],
        metadata: { orderId: order.id, orderNumber: order.number, customerId: customer?.id || "guest" },
        success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/checkout?payment=cancelled`,
      }, { idempotencyKey: `checkout-${idempotencyKey}` });
      if (!session.url) throw new Error("Stripe did not return a checkout URL");
      await prisma.payment.update({ where: { id: order.payments[0].id }, data: { stripeCheckoutId: session.id, raw: { sessionId: session.id } } });
      const response = NextResponse.json({ orderId: order.id, orderNumber: order.number, checkoutUrl: session.url });
      // The guest session now holds this order, so this browser (only) can confirm it after paying.
      if (!customer && guest) await rememberGuestOrder(response, guest, order.id);
      return response;
    } catch (reason) {
      if (couponId) await stripe.coupons.del(couponId).catch(() => undefined);
      await markOrderFailed(order.id, "FAILED", reason instanceof Error ? reason.message : "Stripe checkout failed");
      throw reason;
    }
  } catch (reason) {
    if (reason instanceof Error && reason.message === "Stripe is not configured") return jsonError(reason.message, 503);
    return handleApiError(reason);
  }
}
