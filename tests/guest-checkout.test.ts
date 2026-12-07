// Guest checkout: buying without an account. The guest session (lib/server/auth.ts), the checkout details the
// server accepts, and the real Stripe / PayPal checkout routes creating a guest order (database and gateways
// stubbed). Who may confirm an order is covered in checkout-confirm.test.ts and payment-environment-recording.test.ts.
import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  return {
    buyer: { customer: null, guest: null } as { customer: { id: string } | null; guest: { id: string; orderIds: string[] } | null },
    existing: null as null | Record<string, any>,
    order: null as null | Record<string, any>,
    created: 0,
    cartReads: 0,
    session: null as null | Record<string, any>,
    stripeCustomer: 0,
  };
});

vi.mock("@/lib/server/prisma", () => {
  const db = {
    order: {
      findUnique: async () => state.existing,
      create: async ({ data }: { data: Record<string, any> }) => { state.created += 1; state.order = data; return { ...data, id: "o-new", number: "CM-9", payments: [{ id: "p1" }] }; },
    },
    payment: { update: async () => ({}) },
    cartLine: { findMany: async () => { state.cartReads += 1; return []; } },
    postcardTemplate: { findMany: async () => [] },
  };
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => work(db) } };
});
// The server's price is 1500 for every line, whatever the browser says.
vi.mock("@/lib/server/catalog", () => ({
  ensureCatalog: async () => undefined,
  resolveCartLine: async () => ({ unitPriceCents: 1500, productId: "prod_1", product: null, productName: "Póster", templateSlug: null, cardSizeSku: null }),
  deliveryCents: async () => 0,
}));
vi.mock("@/lib/server/auth", async (original) => ({ ...(await original<typeof import("@/lib/server/auth")>()), getCheckoutBuyer: async () => state.buyer }));
vi.mock("@/lib/server/stripe-customer", () => ({ stripeCustomerFor: async () => { state.stripeCustomer += 1; return "cus_1"; } }));
vi.mock("@/lib/server/stripe", () => ({ assertStripeConfigured: () => undefined, stripe: {
  coupons: { create: async () => ({ id: "co_1" }), del: async () => ({}) },
  checkout: { sessions: { create: async (data: Record<string, any>) => { state.session = data; return { id: "cs_1", url: "https://stripe.test/pay" }; }, retrieve: async () => ({ url: "https://stripe.test/pay" }) } },
} }));

import { GUEST_COOKIE, GUEST_SESSION_MAX_ORDERS, canAccessOrder, createGuestSession, readGuestSession } from "@/lib/server/auth";
import { customerCheckoutSchema, guestCheckoutSchema } from "@/lib/server/validation";
import { POST as stripeCheckout } from "@/app/api/checkout/session/route";
import { POST as paypalCheckout } from "@/app/api/checkout/paypal/order/route";
import { defaultCardCustomization } from "@/lib/store";

const details = { name: "Ana López", email: " Ana@Example.org ", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES" };
// A real card, as the shop builds it (lib/store.ts), so it passes the same validation as any cart line.
const card = { ...defaultCardCustomization(), templateId: "template-3", size: "5x7" };
// The browser claims a price of 1 cent: the server ignores it.
const line = { id: "cart-item-1", quantity: 2, productId: null, productPriceCents: 1, productName: "Póster", card };
const request = (payment: "card" | "paypal", body: Record<string, unknown> = { ...details, items: [line] }, key = "key-1") =>
  new NextRequest("http://localhost/api/checkout", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ ...body, payment }) });
const cookieOrders = async (response: Response) => (await readGuestSession((response as unknown as { cookies: { get: (name: string) => { value: string } | undefined } }).cookies.get(GUEST_COOKIE)?.value))?.orderIds;

beforeEach(() => {
  Object.assign(process.env, { PAYPAL_CLIENT_ID: "test-client", PAYPAL_CLIENT_SECRET: "test-secret", PAYPAL_MODE: "sandbox" });
  Object.assign(state, { buyer: { customer: null, guest: { id: "guest-1", orderIds: ["o-old"] } }, existing: null, order: null, created: 0, cartReads: 0, session: null, stripeCustomer: 0 });
  vi.stubGlobal("fetch", async (url: string) => {
    if (String(url).includes("/oauth2/token")) return Response.json({ access_token: "t", expires_in: 3600 });
    return Response.json({ id: "PP1", status: "CREATED", links: [{ rel: "payer-action", href: "https://paypal.test/approve" }] });
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.PAYPAL_CLIENT_ID; delete process.env.PAYPAL_CLIENT_SECRET; delete process.env.PAYPAL_MODE; });

describe("the guest session", () => {
  it("round-trips its guest id and orders, keeping only the most recent ones", async () => {
    const many = Array.from({ length: GUEST_SESSION_MAX_ORDERS + 5 }, (_, index) => `o${index}`);
    const session = await readGuestSession(await createGuestSession({ id: "guest-1", orderIds: many }));
    expect(session?.id).toBe("guest-1");
    expect(session?.orderIds).toEqual(many.slice(-GUEST_SESSION_MAX_ORDERS));
  });

  it("rejects a tampered token, a token signed with another secret and a customer session", async () => {
    const token = await createGuestSession({ id: "guest-1", orderIds: ["o1"] });
    const [header, , signature] = token.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ typ: "guest", sub: "guest-1", orders: ["someone-elses-order"] })).toString("base64url");
    expect(await readGuestSession(`${header}.${forgedPayload}.${signature}`)).toBeNull();
    const otherSecret = await new SignJWT({ typ: "guest", orders: ["o1"] }).setProtectedHeader({ alg: "HS256" }).setSubject("g").setExpirationTime("1h").sign(new TextEncoder().encode("another-secret-another-secret-12345678"));
    expect(await readGuestSession(otherSecret)).toBeNull();
    const customerToken = await new SignJWT({ typ: "customer" }).setProtectedHeader({ alg: "HS256" }).setSubject("c1").setExpirationTime("1h").sign(new TextEncoder().encode(process.env.AUTH_SECRET!));
    expect(await readGuestSession(customerToken)).toBeNull();
    expect(await readGuestSession(undefined)).toBeNull();
  });

  it("gives access to an account's order only to that account, and to a guest order only to the guest that created it", () => {
    const accountOrder = { id: "o1", customerId: "c1" };
    const guestOrder = { id: "o2", customerId: null };
    const guest = { id: "guest-1", orderIds: ["o1", "o2"] };
    expect(canAccessOrder(accountOrder, { customer: { id: "c1" }, guest: null })).toBe(true);
    expect(canAccessOrder(accountOrder, { customer: { id: "c2" }, guest: null })).toBe(false);
    // A guest session listing an account's order id gets nothing.
    expect(canAccessOrder(accountOrder, { customer: null, guest })).toBe(false);
    expect(canAccessOrder(guestOrder, { customer: null, guest })).toBe(true);
    expect(canAccessOrder(guestOrder, { customer: null, guest: { id: "guest-2", orderIds: ["o9"] } })).toBe(false);
    expect(canAccessOrder(guestOrder, { customer: { id: "c1" }, guest: null })).toBe(false);
    expect(canAccessOrder(guestOrder, { customer: null, guest: null })).toBe(false);
  });
});

describe("checkout details are validated on the server", () => {
  it("trims every field, so a field of spaces is empty", () => {
    expect(guestCheckoutSchema.safeParse({ ...details, payment: "card", items: [line], name: "   " }).success).toBe(false);
    expect(customerCheckoutSchema.safeParse({ ...details, payment: "card", address: "      " }).success).toBe(false);
    expect(customerCheckoutSchema.parse({ ...details, payment: "card" }).email).toBe("Ana@Example.org");
  });

  it("a guest must send at least one valid cart line, and at most 50", () => {
    expect(guestCheckoutSchema.safeParse({ ...details, payment: "card" }).success).toBe(false);
    expect(guestCheckoutSchema.safeParse({ ...details, payment: "card", items: [] }).success).toBe(false);
    expect(guestCheckoutSchema.safeParse({ ...details, payment: "card", items: Array(51).fill(line) }).success).toBe(false);
    expect(guestCheckoutSchema.safeParse({ ...details, payment: "card", items: [{ ...line, quantity: 0 }] }).success).toBe(false);
    expect(guestCheckoutSchema.safeParse({ ...details, payment: "card", items: [line] }).success).toBe(true);
  });
});

describe("guest orders with Stripe and PayPal", () => {
  it("nobody can start a payment without an account or a guest session", async () => {
    state.buyer = { customer: null, guest: null };
    expect((await stripeCheckout(request("card"))).status).toBe(401);
    expect((await paypalCheckout(request("paypal"))).status).toBe(401);
    expect(state.created).toBe(0);
  });

  it("Stripe: the order has no account, is priced by the server, and only this guest session gets it", async () => {
    const response = await stripeCheckout(request("card"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ orderId: "o-new", checkoutUrl: "https://stripe.test/pay" });
    expect(state.order).toMatchObject({ customerId: null, email: "ana@example.org", subtotalCents: 3000, totalCents: 3000 });
    expect(state.order!.shippingAddress).toMatchObject({ name: "Ana López", address: "Calle Mayor 1", postalCode: "28013", country: "ES" });
    expect(state.order).not.toHaveProperty("cartLineIds");
    expect(state.order!.items.create).toEqual([expect.objectContaining({ quantity: 2, unitPriceCents: 1500 })]);
    // No account cart is read, and no Stripe Customer is made for a guest: Stripe gets the email only.
    expect(state.cartReads).toBe(0);
    expect(state.stripeCustomer).toBe(0);
    expect(state.session).toMatchObject({ customer_email: "ana@example.org", metadata: { orderId: "o-new", customerId: "guest" } });
    expect(await cookieOrders(response)).toEqual(["o-old", "o-new"]);
  });

  it("PayPal: the same guest order, and the guest session gets it", async () => {
    const response = await paypalCheckout(request("paypal"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ orderId: "o-new", approvalUrl: "https://paypal.test/approve" });
    expect(state.order).toMatchObject({ customerId: null, subtotalCents: 3000, payments: { create: { provider: "paypal", amountCents: 3000 } } });
    expect(await cookieOrders(response)).toEqual(["o-old", "o-new"]);
  });

  it("invalid guest details or an empty cart create nothing", async () => {
    expect((await stripeCheckout(request("card", { ...details, name: " ", items: [line] }))).status).toBe(400);
    expect((await stripeCheckout(request("card", { ...details, items: [] }))).status).toBe(400);
    expect((await paypalCheckout(request("paypal", { ...details, postalCode: "1" , items: [line] }))).status).toBe(400);
    expect(state.created).toBe(0);
  });

  it("a repeated request (same idempotency key) never creates a second order; another buyer's attempt is refused", async () => {
    state.existing = { id: "o-old", number: "CM-1", customerId: null, status: "PENDING", payments: [{ stripeCheckoutId: "cs_1", provider: "stripe" }] };
    const again = await stripeCheckout(request("card"));
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ orderId: "o-old" });
    state.buyer = { customer: null, guest: { id: "guest-2", orderIds: [] } };
    expect((await stripeCheckout(request("card"))).status).toBe(409);
    state.buyer = { customer: { id: "c1" }, guest: null };
    expect((await stripeCheckout(request("card"))).status).toBe(409);
    expect(state.created).toBe(0);
  });

  it("a signed-in customer still pays from their account cart, even with a guest session in the browser", async () => {
    state.buyer = { customer: { id: "c1" }, guest: { id: "guest-1", orderIds: [] } };
    // An account checkout sends no items; its cart (empty in this stub) is read from the database.
    const response = await stripeCheckout(request("card", { ...details }));
    expect(state.cartReads).toBe(1);
    expect(response.status).toBe(400);
    expect(state.created).toBe(0);
  });
});
