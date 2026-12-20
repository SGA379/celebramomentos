// Refunds made in Stripe or PayPal, recorded from their verified webhooks. This file never refunds anything
// and never calls a payment provider: it only writes down what the provider confirmed.
//
// - Everything refunded: the payment becomes REFUNDED. From then on the order counts as not paid for the
//   print shops (lib/pod/fulfillment.ts sendRefusal), so a print order that was not sent yet never is.
//   An order that has not left the print shop also becomes REFUNDED; one that was shipped or delivered
//   keeps that status, because the customer does have the product.
// - A part refunded (e.g. compensation): only the amount is noted. The order is still paid and goes on.
// - A print order already at a print shop is NOT cancelled here: whether it is still wanted is the shop's
//   decision (Admin → Fulfillment → Cancel print order). It is reported in the log.
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

type Db = Prisma.TransactionClient;
export type Refund = { refundId: string | null; refundedCents: number; full: boolean; source: string };
export type RefundResult = "refunded" | "partial" | "unchanged";

const asObject = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

export async function recordRefund(db: Db, payment: { id: string; orderId: string; raw: unknown }, refund: Refund): Promise<RefundResult> {
  // The rest of `raw` is kept: it holds the payment environment the print orders depend on.
  const raw = { ...asObject(payment.raw), refund: { id: refund.refundId, cents: refund.refundedCents, full: refund.full, source: refund.source, recordedAt: new Date().toISOString() } } as Prisma.InputJsonValue;
  // Only a payment that was really taken can be refunded; a repeated event finds it REFUNDED and changes nothing.
  const changed = await db.payment.updateMany({ where: { id: payment.id, status: "SUCCEEDED" }, data: refund.full ? { status: "REFUNDED", refundId: refund.refundId, raw } : { refundId: refund.refundId, raw } });
  if (!changed.count) return "unchanged";
  if (!refund.full) return "partial";
  await db.order.updateMany({ where: { id: payment.orderId, status: { in: ["PAID", "PROCESSING"] } }, data: { status: "REFUNDED" } });
  await db.auditLog.create({ data: { action: "REFUND_RECORDED", entity: "Order", entityId: payment.orderId, metadata: { source: refund.source, cents: refund.refundedCents } } });
  const atShop = await db.podFulfillment.count({ where: { orderId: payment.orderId, status: { in: ["SUBMITTING", "SUBMITTED", "IN_PRODUCTION"] } } });
  if (atShop) console.error("[payments] a refunded order still has a print order at its print shop: cancel it in Admin → Fulfillment if it must not be made", { orderId: payment.orderId, printOrders: atShop });
  return "refunded";
}

// Stripe `charge.refunded`: sent for every refund of a charge, with the total refunded so far.
export async function recordStripeRefund(db: Db, charge: { payment_intent: unknown; amount: number; amount_refunded: number; refunded: boolean; refunds?: { data?: { id: string }[] } | null }): Promise<RefundResult> {
  const intent = typeof charge.payment_intent === "string" ? charge.payment_intent : null;
  const payment = intent ? await db.payment.findUnique({ where: { stripePaymentIntentId: intent }, select: { id: true, orderId: true, raw: true } }) : null;
  if (!payment || charge.amount_refunded <= 0) return "unchanged";
  return recordRefund(db, payment, { refundId: charge.refunds?.data?.[0]?.id ?? null, refundedCents: charge.amount_refunded, full: charge.refunded && charge.amount_refunded >= charge.amount, source: "stripe" });
}

// PayPal `PAYMENT.CAPTURE.REFUNDED`: the capture the refund belongs to ("…/v2/payments/captures/<id>").
export function refundedCaptureId(resource: unknown) {
  const links = asObject(resource).links;
  for (const link of Array.isArray(links) ? links : []) {
    const id = asObject(link).rel === "up" ? /\/v2\/payments\/captures\/([A-Z0-9]+)$/i.exec(String(asObject(link).href || ""))?.[1] : null;
    if (id) return id;
  }
  return null;
}

// What PayPal itself says about the capture (read again from its API, never taken from the event).
export async function recordPayPalRefund(captureId: string, readOrder: (paypalOrderId: string) => Promise<{ purchase_units?: { payments?: { captures?: { id: string; status: string }[]; refunds?: { id: string; status?: string; amount?: { value: string } }[] } }[] }>): Promise<RefundResult> {
  const payment = await prisma.payment.findUnique({ where: { paypalCaptureId: captureId }, select: { id: true, orderId: true, raw: true, paypalOrderId: true } });
  if (!payment?.paypalOrderId) return "unchanged";
  const payments = (await readOrder(payment.paypalOrderId)).purchase_units?.[0]?.payments;
  const status = payments?.captures?.find((item) => item.id === captureId)?.status;
  if (status !== "REFUNDED" && status !== "PARTIALLY_REFUNDED") return "unchanged";
  const refunds = (payments?.refunds || []).filter((item) => !item.status || item.status === "COMPLETED");
  const refundedCents = refunds.reduce((sum, item) => sum + Math.round(Number(item.amount?.value || 0) * 100), 0);
  return prisma.$transaction((tx) => recordRefund(tx, payment, { refundId: refunds.at(-1)?.id ?? null, refundedCents, full: status === "REFUNDED", source: "paypal" }));
}
