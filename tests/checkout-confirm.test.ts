import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { claims: [] as number[], background: 0, email: 0, discountIncrements: 0, status: "PENDING", livemode: false as boolean | undefined, paymentData: [] as Record<string, unknown>[], customerId: "c1" as string | null, cartDeletes: 0, buyer: { customer: { id: "c1" }, guest: null } as { customer: { id: string } | null; guest: { id: string; orderIds: string[] } | null } };
const order = { id: "o1", number: "CM-1", email: "a@example.org", totalCents: 2250, currency: "eur", customerId: "c1", createdAt: new Date(), shippingAddress: {}, items: [{ name: "Tarjeta", quantity: 1, productId: "prod_card", templateId: "tpl_1", variantId: null, unitPriceCents: 1850 }], payments: [{ id: "p1", stripeCheckoutId: "cs_1" }], discountUsages: [{ discountId: "d1" }] };

const tx = {
  order: { updateMany: async () => { const count = state.claims.shift() ?? 0; if (count) state.status = "PAID"; return { count }; } },
  payment: { updateMany: async ({ data }: { data: Record<string, unknown> }) => { state.paymentData.push(data); return { count: 1 }; } },
  discount: { update: async () => { state.discountIncrements += 1; } },
  cartLine: { deleteMany: async () => { state.cartDeletes += 1; return { count: 1 }; } },
};
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  // A stale read: both requests still see the order as PENDING when they start.
  order: { findFirst: async () => ({ ...order, customerId: state.customerId, status: "PENDING" }), findUniqueOrThrow: async () => ({ ...order, customerId: state.customerId, status: state.status }) },
  $transaction: async (work: (client: typeof tx) => unknown) => work(tx),
} }));
// Signed in as customer c1, as before; who may act on an order (canAccessOrder) is the real rule.
vi.mock("@/lib/server/auth", async (original) => ({ ...(await original<typeof import("@/lib/server/auth")>()), getCheckoutBuyer: async () => state.buyer }));
vi.mock("@/lib/server/stripe", () => ({ stripe: { checkout: { sessions: { retrieve: async () => ({ id: "cs_1", livemode: state.livemode, metadata: { orderId: "o1" }, payment_status: "paid", amount_total: 2250, currency: "eur", status: "complete", payment_intent: "pi_1" }) } } } }));
vi.mock("@/lib/pod/fulfillment", () => ({ handlePaidOrderInBackground: () => { state.background += 1; } }));
vi.mock("@/lib/server/order-email", () => ({ sendOrderConfirmationInBackground: () => { state.email += 1; } }));

import { POST } from "@/app/api/checkout/confirm/route";
const confirm = () => POST(new Request("https://shop.test/api/checkout/confirm", { method: "POST", body: JSON.stringify({ sessionId: "cs_1" }) }) as never);

beforeEach(() => { state.claims = []; state.background = 0; state.email = 0; state.discountIncrements = 0; state.status = "PENDING"; state.livemode = false; state.paymentData = []; state.customerId = "c1"; state.cartDeletes = 0; state.buyer = { customer: { id: "c1" }, guest: null }; });

describe("confirming a Stripe payment is safe to repeat and to race", () => {
  it("claims the order once: payment bookkeeping, print shops and the email happen exactly once", async () => {
    state.claims = [1];
    const response = await confirm();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ paid: true });
    expect(state.background).toBe(1); expect(state.email).toBe(1); expect(state.discountIncrements).toBe(1);
  });

  it("a second request that loses the race still answers paid (it used to fail with 'record not found') and does nothing twice", async () => {
    state.claims = [1, 0];
    const results = await Promise.all([confirm(), confirm()]);
    expect(results.map((response) => response.status)).toEqual([200, 200]);
    expect((await Promise.all(results.map((response) => response.json()))).map((body) => body.paid)).toEqual([true, true]);
    expect(state.background).toBe(1); expect(state.email).toBe(1); expect(state.discountIncrements).toBe(1);
  });

  it("answers paid when the webhook already took the order before this request wrote anything", async () => {
    state.claims = [0]; state.status = "PAID";
    const body = await (await confirm()).json();
    expect(body.paid).toBe(true);
    expect(state.background).toBe(0); expect(state.discountIncrements).toBe(0);
  });
});

describe("the payment records the environment Stripe reports", () => {
  it("live for a live-mode session, test otherwise (never live by default)", async () => {
    for (const [livemode, environment] of [[true, "live"], [false, "test"], [undefined, "test"]] as const) {
      state.claims = [1]; state.status = "PENDING"; state.paymentData = []; state.livemode = livemode;
      await confirm();
      expect(state.paymentData[0]).toMatchObject({ status: "SUCCEEDED", raw: { sessionId: "cs_1", environment } });
    }
  });
});

describe("what the success page needs for the purchase conversion", () => {
  it("returns the ISO currency and whether Stripe took real money (only live sessions count)", async () => {
    for (const [livemode, livePayment] of [[true, true], [false, false], [undefined, false]] as const) {
      state.claims = [1]; state.status = "PENDING"; state.livemode = livemode;
      const body = await (await confirm()).json();
      expect(body).toMatchObject({ paid: true, livePayment, order: { id: "CM-1", amount: 22.5, currency: "EUR" } });
    }
  });

  it("returns the order's stored lines as purchase items (stored unit price, not recalculated)", async () => {
    state.claims = [1]; state.livemode = true;
    const body = await (await confirm()).json();
    expect(body.purchaseItems).toEqual([{ item_id: "prod_card", item_name: "Tarjeta", price: 18.5, quantity: 1 }]);
    expect(body.order.amount).toBe(22.5);
  });
});

describe("guest checkout: only the buyer of an order can confirm it", () => {
  it("the guest session that created a guest order confirms it, without touching any account cart", async () => {
    state.customerId = null; state.buyer = { customer: null, guest: { id: "guest-1", orderIds: ["o1"] } }; state.claims = [1];
    const response = await confirm();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ paid: true, guest: true, order: { id: "CM-1" } });
    expect(state.cartDeletes).toBe(0);
    expect(state.background).toBe(1); expect(state.email).toBe(1);
  });

  it("anyone else gets 'not found' and nothing changes", async () => {
    state.customerId = null; state.claims = [1];
    for (const buyer of [{ customer: null, guest: { id: "guest-2", orderIds: ["o9"] } }, { customer: { id: "c1" }, guest: null }, { customer: { id: "c2" }, guest: null }]) {
      state.buyer = buyer;
      expect((await confirm()).status).toBe(404);
    }
    // An account's order: a guest session listing its id still gets nothing.
    state.customerId = "c1"; state.buyer = { customer: null, guest: { id: "guest-1", orderIds: ["o1"] } };
    expect((await confirm()).status).toBe(404);
    state.buyer = { customer: null, guest: null };
    expect((await confirm()).status).toBe(401);
    expect(state.claims).toEqual([1]); expect(state.background).toBe(0); expect(state.email).toBe(0);
  });

  it("an account order still clears that account's cart lines and says it is not a guest order", async () => {
    state.claims = [1];
    expect(await (await confirm()).json()).toMatchObject({ paid: true, guest: false });
    expect(state.cartDeletes).toBe(1);
  });
});
