// Payment webhooks: only signed events count, amounts must match, refunds stop unsent prints, repeats do nothing.
// The Stripe signature check is Stripe's own (no network); the database is an in-memory stub.
import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "whsec_unit_test_secret";
const { state, db } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_unit";
  type Row = Record<string, any>;
  const state = { order: {} as Row, payment: {} as Row, events: [] as string[], audit: [] as Row[], atShop: 0, background: [] as string[], verified: true, paypalOrder: {} as Row, discount: 0, failNext: false };
  const only = (row: Row, where: Row) => Object.entries(where).every(([key, want]) => (want && typeof want === "object" ? want.in.includes(row[key]) : row[key] === want));
  const event = { create: async ({ data }: Row) => { if (state.events.includes(data.id)) throw Object.assign(new Error("Unique constraint failed on the fields: (`id`)"), { code: "P2002" }); state.events.push(data.id); }, delete: async ({ where }: Row) => { state.events = state.events.filter((id) => id !== where.id); } };
  const db: Row = {
    stripeEvent: event, payPalEvent: event,
    order: {
      findUnique: async () => ({ ...state.order, payments: [{ ...state.payment }], discountUsages: [{ discountId: "d1" }], items: [] }),
      updateMany: async ({ where, data }: Row) => { if (!only(state.order, where)) return { count: 0 }; Object.assign(state.order, data); return { count: 1 }; },
    },
    payment: {
      findUnique: async ({ where }: Row) => { if (state.failNext) { state.failNext = false; throw new Error("connection lost"); } return only(state.payment, where) ? { ...state.payment } : null; },
      update: async ({ data }: Row) => Object.assign(state.payment, data),
      updateMany: async ({ where, data }: Row) => { if (!only(state.payment, where)) return { count: 0 }; Object.assign(state.payment, data); return { count: 1 }; },
    },
    discount: { update: async () => { state.discount += 1; } },
    cartLine: { deleteMany: async () => ({ count: 0 }) },
    auditLog: { create: async ({ data }: Row) => { state.audit.push(data); } },
    podFulfillment: { count: async () => state.atShop },
  };
  // A failed transaction leaves nothing behind.
  db.$transaction = async (work: (tx: Row) => unknown) => { const before = structuredClone({ order: state.order, payment: state.payment, events: state.events }); try { return await work(db); } catch (reason) { Object.assign(state, before); throw reason; } };
  return { state, db };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: db }));
vi.mock("@/lib/pod/fulfillment", () => ({ handlePaidOrderInBackground: (id: string) => { state.background.push(id); } }));
vi.mock("@/lib/server/order-email", () => ({ sendOrderConfirmationInBackground: () => undefined }));
vi.mock("@/lib/server/paypal", async (original) => ({ ...(await original<typeof import("@/lib/server/paypal")>()), paypalWebhookConfigured: () => true, verifyPayPalWebhook: async () => state.verified, getPayPalOrder: async () => state.paypalOrder }));

import { POST as stripeWebhook } from "@/app/api/stripe/webhook/route";
import { POST as paypalWebhook } from "@/app/api/paypal/webhook/route";

const stripe = new Stripe("sk_test_unit");
const signed = (event: unknown, secret = SECRET) => { const body = JSON.stringify(event); return new Request("https://shop.test/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload: body, secret }) }, body }); };
const deliver = (event: unknown, secret?: string) => stripeWebhook(signed(event, secret) as never);
const checkout = (object: Record<string, unknown> = {}, id = "evt_1") => ({ id, object: "event", type: "checkout.session.completed", livemode: true, data: { object: { id: "cs_1", metadata: { orderId: "o1" }, payment_status: "paid", amount_total: 2250, currency: "eur", payment_intent: "pi_1", ...object } } });
const refund = (object: Record<string, unknown> = {}, id = "evt_r1") => ({ id, object: "event", type: "charge.refunded", livemode: true, data: { object: { id: "ch_1", payment_intent: "pi_1", amount: 2250, amount_refunded: 2250, refunded: true, ...object } } });
const paypal = (event: unknown) => paypalWebhook(new Request("https://shop.test/api/paypal/webhook", { method: "POST", body: JSON.stringify(event) }) as never);

beforeEach(() => {
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Object.assign(state, { events: [], audit: [], atShop: 0, background: [], verified: true, discount: 0, failNext: false });
  state.order = { id: "o1", status: "PENDING", totalCents: 2250, currency: "eur", customerId: null, cartLineIds: [] };
  state.payment = { id: "p1", orderId: "o1", provider: "stripe", status: "PENDING", stripeCheckoutId: "cs_1", stripePaymentIntentId: null, paypalOrderId: null, paypalCaptureId: null, raw: null };
});
const paid = (status = "PAID") => { state.order.status = status; Object.assign(state.payment, { status: "SUCCEEDED", stripePaymentIntentId: "pi_1", raw: { environment: "live" } }); };

describe("Stripe events", () => {
  it("an event without a valid signature changes nothing", async () => {
    expect((await deliver(checkout(), "whsec_someone_else")).status).toBe(400);
    expect((await stripeWebhook(new Request("https://shop.test/x", { method: "POST", body: JSON.stringify(checkout()) }) as never)).status).toBe(400);
    const request = signed(checkout());
    const altered = new Request(request.url, { method: "POST", headers: request.headers, body: JSON.stringify(checkout({ amount_total: 1 })) });
    expect((await stripeWebhook(altered as never)).status).toBe(400);
    expect(state.order.status).toBe("PENDING"); expect(state.events).toEqual([]); expect(state.background).toEqual([]);
  });

  it("a paid session pays the order once, however often it is delivered", async () => {
    for (let delivery = 0; delivery < 3; delivery += 1) expect((await deliver(checkout())).status).toBe(200);
    expect(state.order.status).toBe("PAID");
    expect(state.payment).toMatchObject({ status: "SUCCEEDED", stripePaymentIntentId: "pi_1", raw: { environment: "live" } });
    expect(state.discount).toBe(1);
  });

  it.each([["a different amount", { amount_total: 100 }], ["another currency", { currency: "usd" }], ["a payment still being processed", { payment_status: "unpaid" }]])("%s never pays the order", async (_name, object) => {
    await deliver(checkout(object));
    expect(state.order.status).toBe("PENDING"); expect(state.payment.status).toBe("PENDING");
  });

  it("money received for an order closed meanwhile is recorded, and the order stays closed", async () => {
    state.order.status = "CANCELLED"; state.payment.status = "CANCELLED";
    await deliver(checkout());
    expect(state.order.status).toBe("CANCELLED");
    expect(state.payment).toMatchObject({ status: "SUCCEEDED", stripePaymentIntentId: "pi_1", raw: { capturedAfterOrderClosed: true, environment: "live" } });
  });
});

describe("Stripe refunds", () => {
  it("a full refund marks the payment and the order refunded and keeps the payment's details", async () => {
    paid();
    expect((await deliver(refund())).status).toBe(200);
    expect(state.order.status).toBe("REFUNDED");
    expect(state.payment).toMatchObject({ status: "REFUNDED", stripePaymentIntentId: "pi_1", raw: { environment: "live", refund: { cents: 2250, full: true } } });
    expect(state.audit).toMatchObject([{ action: "REFUND_RECORDED", entityId: "o1" }]);
    expect(state.background).toEqual([]);
  });

  it("nothing unsent can be printed afterwards", async () => {
    const { orderPaymentState } = await vi.importActual<typeof import("@/lib/pod/fulfillment")>("@/lib/pod/fulfillment");
    paid();
    const now = () => orderPaymentState({ status: state.order.status, payments: [state.payment] as never }, "live");
    expect(now()).toBe("verified");
    await deliver(refund());
    expect(now()).toBe("unpaid");
  });

  it("a partial refund is noted but the order goes on", async () => {
    paid("PROCESSING");
    await deliver(refund({ amount_refunded: 500, refunded: false }));
    expect(state.order.status).toBe("PROCESSING");
    expect(state.payment).toMatchObject({ status: "SUCCEEDED", raw: { environment: "live", refund: { cents: 500, full: false } } });
  });

  it.each(["SHIPPED", "DELIVERED"])("a refund of an order already %s keeps where the parcel is", async (status) => {
    paid(status);
    await deliver(refund());
    expect(state.order.status).toBe(status); expect(state.payment.status).toBe("REFUNDED");
  });

  it("says so when the print shop already has the order, and cancels nothing by itself", async () => {
    paid("PROCESSING"); state.atShop = 1;
    await deliver(refund());
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).toContain("still has a print order at its print shop");
  });

  it("ignores an unknown charge, a forged event and a repeat; a database failure is delivered again", async () => {
    paid();
    expect((await deliver(refund({ payment_intent: "pi_other" }, "evt_x"))).status).toBe(200);
    expect((await deliver(refund({}, "evt_y"), "whsec_someone_else")).status).toBe(400);
    expect(state.order.status).toBe("PAID");
    state.failNext = true;
    expect((await deliver(refund())).status).toBe(500);
    expect(state.events).not.toContain("evt_r1");
    expect((await deliver(refund())).status).toBe(200);
    expect((await deliver(refund())).status).toBe(200);
    expect(state.order.status).toBe("REFUNDED"); expect(state.audit).toHaveLength(1);
  });
});

describe("PayPal refunds", () => {
  const event = (id = "WH-1") => ({ id, event_type: "PAYMENT.CAPTURE.REFUNDED", resource: { id: "REFUND1", links: [{ rel: "self", href: "https://api.paypal.com/v2/payments/refunds/REFUND1" }, { rel: "up", href: "https://api.paypal.com/v2/payments/captures/CAP1" }] } });
  const answer = (status: string, value: string) => ({ purchase_units: [{ payments: { captures: [{ id: "CAP1", status }], refunds: [{ id: "REFUND1", status: "COMPLETED", amount: { value } }] } }] });
  beforeEach(() => { paid(); Object.assign(state.payment, { provider: "paypal", paypalOrderId: "PP1", paypalCaptureId: "CAP1" }); });

  it("records what PayPal's own API says, not what the event claims", async () => {
    state.paypalOrder = answer("COMPLETED", "0.00");
    expect(await (await paypal(event())).json()).toMatchObject({ refund: "unchanged" });
    expect(state.order.status).toBe("PAID");
    state.paypalOrder = answer("PARTIALLY_REFUNDED", "5.00");
    await paypal(event("WH-2"));
    expect(state.payment).toMatchObject({ status: "SUCCEEDED", raw: { environment: "live", refund: { cents: 500, full: false } } });
    state.paypalOrder = answer("REFUNDED", "22.50");
    await paypal(event("WH-3"));
    expect(state.order.status).toBe("REFUNDED");
    expect(state.payment).toMatchObject({ status: "REFUNDED", refundId: "REFUND1", raw: { refund: { cents: 2250, full: true } } });
  });

  it("an unsigned event changes nothing, and a failure lets PayPal deliver it again", async () => {
    state.verified = false; state.paypalOrder = answer("REFUNDED", "22.50");
    expect((await paypal(event())).status).toBe(400);
    expect(state.order.status).toBe("PAID");
    state.verified = true; state.failNext = true;
    expect((await paypal(event())).status).toBe(503);
    expect((await paypal(event())).status).toBe(200);
    expect(state.order.status).toBe("REFUNDED");
  });
});
