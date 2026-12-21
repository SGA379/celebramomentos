// On the production site, a Stripe test-mode payment never changes an order: not through the webhook (a test
// webhook endpoint pointed at the live site, or a test signing secret there) and not through the success page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ writes: [] as string[], background: [] as string[], emails: 0, event: null as Record<string, unknown> | null, livemode: false as boolean | undefined, orderStatus: "PENDING" }));

vi.mock("@/lib/server/prisma", () => {
  const order = () => ({ id: "o1", number: "CM-1", email: "a@example.org", status: state.orderStatus, totalCents: 2250, currency: "eur", customerId: "c1", cartLineIds: [], createdAt: new Date(), shippingAddress: {}, discountUsages: [], items: [], payments: [{ id: "p1", provider: "stripe", stripeCheckoutId: "cs_1", status: "PENDING" }] });
  const write = (name: string) => async () => { state.writes.push(name); return { count: 1 }; };
  const tx = {
    stripeEvent: { create: write("stripeEvent.create") },
    order: { findUnique: async () => order(), updateMany: async () => { state.writes.push("order.updateMany"); state.orderStatus = "PAID"; return { count: 1 }; } },
    payment: { update: write("payment.update"), updateMany: write("payment.updateMany") },
    discount: { update: write("discount.update") },
    cartLine: { deleteMany: write("cartLine.deleteMany") },
  };
  return { prisma: { ...tx, order: { ...tx.order, findFirst: async () => order(), findUniqueOrThrow: async () => order() }, $transaction: async (work: (client: typeof tx) => unknown) => (typeof work === "function" ? work(tx) : work) } };
});
vi.mock("@/lib/server/stripe", () => ({ stripe: {
  webhooks: { constructEvent: () => state.event },
  checkout: { sessions: { retrieve: async () => ({ id: "cs_1", livemode: state.livemode, metadata: { orderId: "o1" }, payment_status: "paid", amount_total: 2250, currency: "eur", status: "complete", payment_intent: "pi_1" }) } },
} }));
vi.mock("@/lib/server/auth", async (original) => ({ ...(await original<typeof import("@/lib/server/auth")>()), getCheckoutBuyer: async () => ({ customer: { id: "c1" }, guest: null }) }));
vi.mock("@/lib/pod/fulfillment", () => ({ handlePaidOrderInBackground: (id: string) => { state.background.push(id); } }));
vi.mock("@/lib/server/order-email", () => ({ sendOrderConfirmationInBackground: () => { state.emails += 1; } }));
vi.mock("@/lib/server/refunds", () => ({ recordStripeRefund: async () => { state.writes.push("refund"); } }));

import { POST as stripeWebhook } from "@/app/api/stripe/webhook/route";
import { POST as confirm } from "@/app/api/checkout/confirm/route";

const event = (livemode: boolean, type = "checkout.session.completed") => ({ id: `evt_${livemode}_${type}`, type, livemode, data: { object: type === "charge.refunded" ? { id: "ch_1", livemode } : { id: "cs_1", metadata: { orderId: "o1" }, payment_status: "paid", amount_total: 2250, currency: "eur", payment_intent: "pi_1", livemode } } });
const deliver = () => stripeWebhook(new Request("https://www.celebra-momentos.com/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=x" }, body: "{}" }) as never);
const confirmPayment = () => confirm(new Request("https://www.celebra-momentos.com/api/checkout/confirm", { method: "POST", body: JSON.stringify({ sessionId: "cs_1" }) }) as never);

beforeEach(() => {
  Object.assign(state, { writes: [], background: [], emails: 0, orderStatus: "PENDING" });
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_live_secret");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("Stripe webhook on the production site", () => {
  it("acknowledges a test-mode payment event but changes nothing: no paid order, no print order, no email", async () => {
    state.event = event(false);
    const response = await deliver();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ignored: expect.stringContaining("test-mode") });
    expect(state.writes).toEqual([]);
    expect(state.background).toEqual([]);
    expect(state.emails).toBe(0);
  });

  it("ignores a test-mode refund event too", async () => {
    state.event = event(false, "charge.refunded");
    expect((await deliver()).status).toBe(200);
    expect(state.writes).toEqual([]);
  });

  it("still applies a live payment event", async () => {
    state.event = event(true);
    expect((await deliver()).status).toBe(200);
    expect(state.writes).toContain("payment.update");
    expect(state.background).toEqual(["o1"]);
  });
});

describe("the success page's confirmation on the production site", () => {
  it("refuses a Stripe test-mode session without touching the order", async () => {
    state.livemode = false;
    const response = await confirmPayment();
    expect(response.status).toBe(409);
    expect(state.writes).toEqual([]);
    expect(state.background).toEqual([]);
  });

  it("confirms a live session", async () => {
    state.livemode = true;
    const response = await confirmPayment();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ paid: true, livePayment: true });
    expect(state.background).toEqual(["o1"]);
  });
});
