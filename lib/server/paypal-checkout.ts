import { Prisma } from "@prisma/client";
import { markOrderFailed } from "./checkout";
import { canAccessOrder, type GuestSession } from "./auth";
import { serializeOrder } from "./orders";
import { purchaseItems, type PurchaseItem } from "@/lib/purchase-items";
import { PayPalError, approvalUrl, capturePayPalOrder, firstCapture, getPayPalOrder, toCents, type PayPalOrder } from "./paypal";
import { prisma } from "./prisma";
import { handlePaidOrderInBackground } from "@/lib/pod/fulfillment";
import { sendOrderConfirmationInBackground } from "@/lib/server/order-email";
import { paypalEnvironment, recordedPaymentEnvironment } from "@/lib/server/payment-environment";

// livePayment: the payment was recorded as taken with the live PayPal API (real money). Sandbox payments are
// never reported as ad conversions. purchaseItems: the order's stored lines for the purchase event's `items`.
// guest: the order was placed without an account, so the return page has no "my account" to send them to.
type PayPalResultBase = { order: ReturnType<typeof serializeOrder>; purchaseItems: PurchaseItem[]; livePayment: boolean; guest: boolean };
export type PayPalResult =
  | PayPalResultBase & { status: "paid" | "pending" | "cancelled" | "failed"; message?: string }
  | PayPalResultBase & { status: "declined"; approvalUrl: string | null }
  | PayPalResultBase & { status: "not_approved"; approvalUrl: string | null };

const PAID_STATUSES = new Set(["PAID", "PROCESSING", "SHIPPED", "DELIVERED"]);

// The signed-in customer, or the guest session, checking out in this browser.
export type PayPalBuyer = { customer: { id: string } | null; guest: GuestSession | null };

// The payment, only when this buyer may act on its order (their account's order, or their guest order).
async function findCustomerPayment(buyer: PayPalBuyer, paypalOrderId: string) {
  const payment = await findPayPalPayment(paypalOrderId);
  if (!payment || payment.provider !== "paypal" || !canAccessOrder(payment.order, buyer)) return null;
  return payment;
}

async function findPayPalPayment(paypalOrderId: string) {
  return prisma.payment.findUnique({ where: { paypalOrderId }, include: { order: { include: { items: true, discountUsages: true } } } });
}

type CustomerPayment = NonNullable<Awaited<ReturnType<typeof findCustomerPayment>>>;

async function result(payment: CustomerPayment, status: PayPalResult["status"], extra: Record<string, unknown> = {}) {
  const order = await prisma.order.findUniqueOrThrow({ where: { id: payment.orderId }, include: { items: true } });
  // Read after the capture was stored, so it is the environment recorded with this payment (not today's PAYPAL_MODE).
  const stored = await prisma.payment.findUnique({ where: { id: payment.id }, select: { raw: true } });
  return { status, order: serializeOrder(order), purchaseItems: purchaseItems(order.items), guest: !order.customerId, livePayment: recordedPaymentEnvironment(stored?.raw) === "live", ...extra } as PayPalResult;
}

function existingStatus(payment: CustomerPayment): PayPalResult["status"] | null {
  if (PAID_STATUSES.has(payment.order.status)) return "paid";
  if (payment.order.status === "CANCELLED" || payment.order.status === "REFUNDED") return payment.status === "FAILED" ? "failed" : "cancelled";
  return null;
}

// Applies a PayPal order state to our order. Only a COMPLETED capture whose
// amount, currency and order reference match is ever marked as paid, and the
// PENDING → PAID transition is conditional so it can only happen once.
async function applyPayPalOrder(payment: CustomerPayment, paypalOrder: PayPalOrder) {
  const order = payment.order;
  const capture = firstCapture(paypalOrder);
  const unit = paypalOrder.purchase_units?.[0];
  // environment: the PayPal API (live / sandbox) the order was read from; print orders are only sent for payments of the site's own environment.
  const raw = { paypalOrderId: paypalOrder.id, paypalStatus: paypalOrder.status, captureId: capture?.id, captureStatus: capture?.status, captureReason: capture?.status_details?.reason, environment: paypalEnvironment() } as Prisma.InputJsonValue;
  if (!capture) return result(payment, "pending");
  const matches = (unit?.custom_id || unit?.reference_id) === order.id && capture.amount.currency_code.toUpperCase() === order.currency.toUpperCase() && toCents(capture.amount.value) === order.totalCents;
  if (!matches) {
    console.error("PayPal capture does not match order", { orderId: order.id, paypalOrderId: paypalOrder.id, captureId: capture.id });
    await prisma.payment.update({ where: { id: payment.id }, data: { raw: { ...(raw as object), mismatch: true } } });
    return result(payment, "pending", { message: "El pago necesita una revisión manual. Contacta con nosotros indicando tu número de pedido." });
  }
  if (capture.status === "COMPLETED") {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "PAID" } });
      if (updated.count !== 1) {
        // Already finalised elsewhere; still record a capture we have not stored yet.
        await tx.payment.updateMany({ where: { id: payment.id, paypalCaptureId: null }, data: { status: "SUCCEEDED", paypalCaptureId: capture.id, raw: { ...(raw as object), capturedAfterOrderClosed: true } } });
        return;
      }
      await tx.payment.update({ where: { id: payment.id }, data: { status: "SUCCEEDED", paypalCaptureId: capture.id, raw } });
      if (order.discountUsages.length) await tx.discount.update({ where: { id: order.discountUsages[0].discountId }, data: { usedCount: { increment: 1 } }, select: { id: true } });
      const lineIds = Array.isArray(order.cartLineIds) ? order.cartLineIds.filter((value): value is string => typeof value === "string") : [];
      if (order.customerId) await tx.cartLine.deleteMany({ where: lineIds.length ? { customerId: order.customerId, id: { in: lineIds } } : { customerId: order.customerId } });
    });
    const refreshed = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: { status: true } });
    if (PAID_STATUSES.has(refreshed.status)) {
      // Capture COMPLETED and matched to the order above: send it to the print shops.
      handlePaidOrderInBackground(order.id);
      sendOrderConfirmationInBackground(order.id);
      return result(payment, "paid");
    }
    console.error("PayPal capture completed for a closed order", { orderId: order.id, captureId: capture.id });
    return result(payment, "pending", { message: "Hemos recibido tu pago y lo estamos revisando. Contacta con nosotros indicando tu número de pedido." });
  }
  if (capture.status === "PENDING") {
    await prisma.payment.update({ where: { id: payment.id }, data: { paypalCaptureId: capture.id, raw } });
    return result(payment, "pending", { message: "PayPal está revisando el pago. Tu pedido se marcará como pagado cuando PayPal lo confirme." });
  }
  await markOrderFailed(order.id, "FAILED", `PayPal capture ${capture.status}`);
  return result(payment, "failed", { message: "PayPal no ha completado el pago. No se ha realizado ningún cargo." });
}

export async function finalizePayPalPayment(buyer: PayPalBuyer, paypalOrderId: string): Promise<PayPalResult | null> {
  const payment = await findCustomerPayment(buyer, paypalOrderId);
  if (!payment) return null;
  const known = existingStatus(payment);
  // Already finalised: never capture twice.
  if (known) return result(payment, known);

  let paypalOrder = await getPayPalOrder(paypalOrderId);
  if (paypalOrder.status === "APPROVED") {
    try {
      paypalOrder = await capturePayPalOrder(paypalOrderId, `capture-${payment.id}`);
    } catch (reason) {
      if (!(reason instanceof PayPalError)) throw reason;
      if (reason.issue === "ORDER_ALREADY_CAPTURED") {
        paypalOrder = await getPayPalOrder(paypalOrderId);
      } else if (reason.issue === "INSTRUMENT_DECLINED") {
        // PayPal lets the buyer pick another funding source for the same order.
        return result(payment, "declined", { approvalUrl: approvalUrl(paypalOrder) });
      } else if (reason.status === 422) {
        console.error("PayPal capture rejected", { orderId: payment.orderId, issue: reason.issue, debugId: reason.debugId });
        await markOrderFailed(payment.orderId, "FAILED", reason.issue || reason.message);
        return result(payment, "failed", { message: "PayPal ha rechazado el pago. No se ha realizado ningún cargo." });
      } else {
        throw reason;
      }
    }
  }
  if (paypalOrder.status === "COMPLETED") return applyPayPalOrder(payment, paypalOrder);
  if (paypalOrder.status === "VOIDED") {
    await markOrderFailed(payment.orderId, "CANCELLED", "PayPal order voided");
    return result(payment, "cancelled");
  }
  return result(payment, "not_approved", { approvalUrl: approvalUrl(paypalOrder) });
}

// Reconciles a signed PayPal webhook without requiring a browser session. The
// provider order is fetched again, so a forged or stale webhook cannot mark an
// order paid. This is also safe when the customer already completed the return
// flow: existingStatus() prevents a second capture or cart deletion.
export async function reconcilePayPalPayment(paypalOrderId: string): Promise<PayPalResult | null> {
  const payment = await findPayPalPayment(paypalOrderId);
  if (!payment || payment.provider !== "paypal") return null;
  const known = existingStatus(payment);
  if (known) return result(payment, known);
  const paypalOrder = await getPayPalOrder(paypalOrderId);
  if (paypalOrder.status === "COMPLETED") return applyPayPalOrder(payment, paypalOrder);
  if (paypalOrder.status === "VOIDED") {
    await markOrderFailed(payment.orderId, "CANCELLED", "PayPal order voided");
    return result(payment, "cancelled");
  }
  return result(payment, "pending");
}

export async function cancelPayPalPayment(buyer: PayPalBuyer, paypalOrderId: string): Promise<PayPalResult | null> {
  const payment = await findCustomerPayment(buyer, paypalOrderId);
  if (!payment) return null;
  const known = existingStatus(payment);
  if (known) return result(payment, known);
  const paypalOrder = await getPayPalOrder(paypalOrderId);
  // An approved or completed order is reconciled instead of cancelled so a
  // payment that went through is never lost.
  if (paypalOrder.status === "APPROVED" || paypalOrder.status === "COMPLETED") return finalizePayPalPayment(buyer, paypalOrderId);
  await markOrderFailed(payment.orderId, "CANCELLED", "Cancelled by the customer at PayPal");
  return result(payment, "cancelled");
}
