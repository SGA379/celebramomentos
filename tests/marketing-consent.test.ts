// Promotional-email consent: it is only ever recorded when the customer ticks the box, it can be withdrawn with the
// link in every email, every change is kept, and only subscribed customers are ever exported. The database is a
// small in-memory stand-in; the directory's SQL itself was run against a real Postgres engine when it was written.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; email: string; name: string | null; status: "SUBSCRIBED" | "UNSUBSCRIBED"; unsubscribeToken: string; consentedAt: Date | null; unsubscribedAt: Date | null };
type Event = { consentId: string; action: string; source: string; statement?: string | null; orderNumber?: string | null };

const state = vi.hoisted(() => ({
  rows: [] as any[],
  events: [] as any[],
  admin: { error: null as null | Response, admin: { id: "a1", role: "ADMIN" } as any },
  roles: [] as string[][],
  directory: [] as any[],
  queries: [] as any[],
  audit: [] as any[],
  order: null as any,
}));

vi.mock("@/lib/server/prisma", () => {
  let counter = 0;
  const applyEvents = (row: any, events: any) => { if (events?.create) state.events.push({ consentId: row.id, ...events.create }); };
  const marketingConsent = {
    findUnique: async ({ where }: { where: { email?: string; unsubscribeToken?: string } }) => state.rows.find((row) => (where.email ? row.email === where.email : row.unsubscribeToken === where.unsubscribeToken)) ?? null,
    create: async ({ data }: { data: any }) => { const { events, ...rest } = data; const row = { id: `m${++counter}`, ...rest }; state.rows.push(row); applyEvents(row, events); return row; },
    update: async ({ where, data }: { where: { id: string }; data: any }) => { const row = state.rows.find((item) => item.id === where.id); const { events, ...rest } = data; Object.assign(row, rest); applyEvents(row, events); return row; },
  };
  const db = {
    marketingConsent,
    order: { create: async ({ data }: { data: any }) => { state.order = data; return { ...data, id: "o-1", number: data.number, payments: [{ id: "p1" }] }; } },
    postcardTemplate: { upsert: async () => ({}), findMany: async () => [], findFirst: async () => ({ priceCents: 500 }) },
    shippingMethod: { upsert: async () => ({}), findMany: async () => [] },
    siteSetting: { findUnique: async () => ({ id: "seeded" }), findMany: async () => [] },
    cartLine: { findMany: async () => [] },
    auditLog: { create: async ({ data }: { data: any }) => { state.audit.push(data); return data; } },
    // The page query returns the people; the count and the summary return their own figures.
    $queryRaw: async (sql: any) => {
      state.queries.push(sql);
      if (/SELECT count\(\*\)::int AS total FROM directory/.test(sql.text)) return [{ total: state.directory.length }];
      if (/FILTER \(WHERE type = 'GUEST'\)/.test(sql.text)) return [{ total: state.directory.length, guests: 0, registered: 0, subscribed: 0 }];
      return state.directory;
    },
  };
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => work(db) } };
});
vi.mock("@/lib/server/auth", async (original) => ({
  ...(await original<typeof import("@/lib/server/auth")>()),
  requireAdmin: async (roles: string[]) => { state.roles.push(roles); return state.admin.error ? { error: state.admin.error, admin: null } : state.admin.admin && roles.includes(state.admin.admin.role) ? { error: null, admin: state.admin.admin } : { error: Response.json({ error: "Forbidden" }, { status: 403 }), admin: null }; },
}));

import { POST as unsubscribe, GET as unsubscribeStatus } from "@/app/api/marketing/unsubscribe/route";
import { POST as exportCsv } from "@/app/api/admin/customers/export/route";
import { GET as listCustomers } from "@/app/api/admin/customers/route";
import { createPendingOrder } from "@/lib/server/checkout";
import { MARKETING_STATEMENT, csvCell, recordMarketingConsent, toCsv, unsubscribeUrl, withdrawMarketingConsent } from "@/lib/server/marketing";
import { customerCheckoutSchema, guestCheckoutSchema } from "@/lib/server/validation";
import { defaultCardCustomization } from "@/lib/store";

const rowFor = (email: string): Row => state.rows.find((row) => row.email === email);
const eventsFor = (email: string): Event[] => state.events.filter((event) => event.consentId === rowFor(email).id);

beforeEach(() => {
  Object.assign(state, { rows: [], events: [], admin: { error: null, admin: { id: "a1", role: "ADMIN" } }, roles: [], directory: [], queries: [], audit: [], order: null });
});

describe("recording consent", () => {
  it("starts a subscription with the date, the source, the wording shown and an unsubscribe secret", async () => {
    await recordMarketingConsent({ email: "  Gus@Example.org ", name: " Gus ", source: "checkout", orderNumber: "CM-1" });
    const row = rowFor("gus@example.org");
    expect(row).toMatchObject({ status: "SUBSCRIBED", name: "Gus" });
    expect(row.unsubscribedAt ?? null).toBeNull();
    expect(row.consentedAt).toBeInstanceOf(Date);
    expect(row.unsubscribeToken).toMatch(/^[a-f0-9]{48}$/);
    expect(eventsFor("gus@example.org")).toEqual([{ consentId: row.id, action: "SUBSCRIBED", source: "checkout", statement: MARKETING_STATEMENT, orderNumber: "CM-1" }]);
  });

  it("agreeing again while subscribed changes nothing and adds no event (one row per address)", async () => {
    await recordMarketingConsent({ email: "gus@example.org", source: "checkout" });
    const token = rowFor("gus@example.org").unsubscribeToken;
    await recordMarketingConsent({ email: "GUS@example.org", source: "account" });
    expect(state.rows).toHaveLength(1);
    expect(eventsFor("gus@example.org")).toHaveLength(1);
    expect(rowFor("gus@example.org").unsubscribeToken).toBe(token);
  });

  it("withdrawing keeps the record; agreeing again later starts a new subscription with the same link", async () => {
    await recordMarketingConsent({ email: "gus@example.org", source: "checkout" });
    const token = rowFor("gus@example.org").unsubscribeToken;
    expect(await withdrawMarketingConsent({ token }, "unsubscribe-link")).toEqual({ found: true, changed: true });
    expect(rowFor("gus@example.org")).toMatchObject({ status: "UNSUBSCRIBED" });
    expect(rowFor("gus@example.org").unsubscribedAt).toBeInstanceOf(Date);
    expect(await withdrawMarketingConsent({ token }, "unsubscribe-link")).toEqual({ found: true, changed: false });
    await recordMarketingConsent({ email: "gus@example.org", source: "account" });
    expect(rowFor("gus@example.org")).toMatchObject({ status: "SUBSCRIBED", unsubscribedAt: null, unsubscribeToken: token });
    expect(eventsFor("gus@example.org").map((event) => [event.action, event.source])).toEqual([["SUBSCRIBED", "checkout"], ["UNSUBSCRIBED", "unsubscribe-link"], ["SUBSCRIBED", "account"]]);
  });

  it("withdrawing for an address that never agreed finds nothing and creates nothing", async () => {
    expect(await withdrawMarketingConsent({ email: "nobody@example.org" }, "account")).toEqual({ found: false, changed: false });
    expect(state.rows).toEqual([]);
  });
});

describe("checkout", () => {
  const details = { name: "Ana López", email: "Ana@Example.org", phone: "600111222", recipient: "Ana", address: "Calle Mayor 1", city: "Madrid", postalCode: "28013", country: "ES" as const, payment: "card" as const };
  const item = { id: "i1", quantity: 1, productId: null, card: { ...defaultCardCustomization(), templateId: "template-3", size: "5x7" } };
  const buy = (extra: Record<string, unknown>) => createPendingOrder({ customerId: null, guestItems: [item as never], input: { ...details, ...extra } as never, idempotencyKey: `k-${Math.random()}`, provider: "stripe" });

  it("buying does not subscribe anyone", async () => {
    await buy({});
    await buy({ marketingConsent: false });
    expect(state.order).not.toBeNull();
    expect(state.rows).toEqual([]);
  });

  it("a ticked box records the consent, with the order it was given on", async () => {
    const { order } = await buy({ marketingConsent: true });
    expect(rowFor("ana@example.org")).toMatchObject({ status: "SUBSCRIBED", name: "Ana López" });
    expect(eventsFor("ana@example.org")[0]).toMatchObject({ source: "checkout", orderNumber: order.number });
  });

  it("an unticked box at a later purchase does not withdraw an earlier choice", async () => {
    await buy({ marketingConsent: true });
    await buy({ marketingConsent: false });
    expect(rowFor("ana@example.org").status).toBe("SUBSCRIBED");
  });

  it("the checkout schemas accept the optional box and default to no consent", () => {
    const base = { ...details, items: [item] };
    expect(customerCheckoutSchema.parse(details).marketingConsent).toBeUndefined();
    expect(guestCheckoutSchema.parse({ ...base, marketingConsent: true }).marketingConsent).toBe(true);
    expect(() => guestCheckoutSchema.parse({ ...base, marketingConsent: "yes" })).toThrow();
  });
});

describe("the unsubscribe link", () => {
  const token = "a".repeat(48);
  const post = (query = "", body?: unknown) => unsubscribe(new NextRequest(`http://localhost/api/marketing/unsubscribe${query}`, { method: "POST", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }));
  const get = (query: string) => unsubscribeStatus(new NextRequest(`http://localhost/api/marketing/unsubscribe${query}`));
  beforeEach(() => { state.rows.push({ id: "m9", email: "gus@example.org", name: "Gus", status: "SUBSCRIBED", unsubscribeToken: token, consentedAt: new Date(), unsubscribedAt: null }); });

  it("looking at the page never unsubscribes (mail scanners open links)", async () => {
    const response = await get(`?token=${token}`);
    expect(await response.json()).toEqual({ subscribed: true });
    expect(rowFor("gus@example.org").status).toBe("SUBSCRIBED");
  });

  it("confirming unsubscribes, by body or by the one-click link, and records it", async () => {
    expect((await post("", { token })).status).toBe(200);
    expect(rowFor("gus@example.org").status).toBe("UNSUBSCRIBED");
    expect(eventsFor("gus@example.org").at(-1)).toMatchObject({ action: "UNSUBSCRIBED", source: "unsubscribe-link" });
    expect(await (await get(`?token=${token}`)).json()).toEqual({ subscribed: false });
    expect((await post(`?token=${token}`)).status).toBe(200); // doing it twice is fine
  });

  it("an invalid or unknown link is refused and reveals nothing", async () => {
    for (const bad of ["", "short", "g".repeat(48), "b".repeat(48)]) {
      const response = await post("", { token: bad });
      expect(response.status).toBe(404);
      expect(JSON.stringify(await response.json())).not.toMatch(/gus@/);
    }
    expect((await get("")).status).toBe(404);
    expect((await get(`?token=${"b".repeat(48)}`)).status).toBe(404);
    expect(rowFor("gus@example.org").status).toBe("SUBSCRIBED");
  });

  it("builds the link from the shop's address", () => {
    expect(unsubscribeUrl(token, "https://shop.test")).toMatch(/\/unsubscribe\?token=a{48}$/);
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell('Ana, "la" mejor\nde todas')).toBe('"Ana, ""la"" mejor\nde todas"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(12.5)).toBe("12.5");
  });

  it("a name cannot run as a spreadsheet formula", () => {
    for (const evil of ['=HYPERLINK("http://x","y")', "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"]) expect(csvCell(evil).replace(/^"/, "")).toMatch(/^'/);
    expect(csvCell("Ana-María")).toBe("Ana-María");
  });

  it("starts with a byte-order mark so Excel reads the accents", () => {
    expect(toCsv(["a", "b"], [["x", "ñ"]])).toBe("﻿a,b\r\nx,ñ\r\n");
  });
});

describe("the admin export", () => {
  const person = (email: string, consent: "SUBSCRIBED" | "UNSUBSCRIBED" | null, extra: Record<string, unknown> = {}) => ({ email, name: email.split("@")[0], type: email.startsWith("reg") ? "REGISTERED" : "GUEST", customerId: null, orders: 2, spentCents: 4550, lastOrderAt: new Date("2026-12-10T10:00:00Z"), joinedAt: null, consent, consentedAt: consent ? new Date("2026-12-01T10:00:00Z") : null, unsubscribedAt: null, unsubscribeToken: consent ? `${email.length}`.padEnd(48, "f") : null, ...extra });
  const call = (body: unknown = {}) => exportCsv(new NextRequest("http://localhost/api/admin/customers/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  // The shop address the links are built from is set here, so the result does not depend on the machine's .env.
  beforeEach(() => { vi.stubEnv("APP_URL", ""); vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  beforeEach(() => { state.directory = [person("gus@example.org", "SUBSCRIBED"), person("ivan@example.org", "UNSUBSCRIBED"), person("hana@example.org", null), person("reg@example.org", "SUBSCRIBED", { name: '=cmd|"/c calc"' })]; });

  it("exports only subscribed customers, with their own unsubscribe link and no one who has not agreed", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toMatch(/attachment; filename="marketing-contacts-\d{4}-\d{2}-\d{2}\.csv"/);
    expect(response.headers.get("x-exported-count")).toBe("2");
    const csv = await response.text();
    expect(csv).toContain("email,name,customer_type,total_orders,total_spent_eur,last_order_date,consent_date,unsubscribe_url");
    expect(csv).toMatch(/gus@example\.org,gus,Guest,2,45\.50,2026-12-10,2026-12-01,http:\/\/localhost:3000\/unsubscribe\?token=/);
    expect(csv).toContain("reg@example.org");
    expect(csv).not.toMatch(/ivan@|hana@/);
    expect(csv).toContain("'=cmd|"); // the spreadsheet formula in a name is defused
  });

  it("a selection narrows the export, and a selected non-subscriber is still left out", async () => {
    const csv = await (await call({ emails: ["GUS@example.org", "ivan@example.org", "hana@example.org"] })).text();
    expect(csv).toContain("gus@example.org");
    expect(csv).not.toMatch(/ivan@|hana@|reg@/);
  });

  it("asks the database for subscribed people only, whatever the filters say", async () => {
    await call({ search: "gus", type: "guest" });
    const sql = state.queries.at(-1);
    expect(sql.text).toContain("consent = 'SUBSCRIBED'");
    expect(sql.text).toContain("type = 'GUEST'");
    expect(sql.values).toContain("%gus%");
  });

  it("is for owners and admins only, and every export is logged", async () => {
    await call({});
    expect(state.roles.at(-1)).toEqual(["OWNER", "ADMIN"]);
    expect(state.audit.at(-1)).toMatchObject({ action: "EXPORT", entity: "MarketingContacts", metadata: { count: 2, selected: null } });
    state.admin.admin = { id: "e1", role: "EDITOR" };
    expect((await call({})).status).toBe(403);
    state.admin.error = Response.json({ error: "Unauthorized" }, { status: 401 });
    expect((await call({})).status).toBe(401);
  });
});

describe("the admin customer list", () => {
  const list = (query: string) => listCustomers(new NextRequest(`http://localhost/api/admin/customers${query}`));
  beforeEach(() => { state.directory = []; });

  it("passes the search, type, consent and page to the query as bound values", async () => {
    await list(`?search=${encodeURIComponent("Ana's_%")}&type=guest&consent=none&page=3&pageSize=10`);
    const page = state.queries[0];
    expect(page.text).toContain("type = 'GUEST'");
    expect(page.text).toContain("consent IS NULL");
    expect(page.values).toEqual(["%Ana's\\_\\%%", "%Ana's\\_\\%%", 10, 20]);
    expect(page.text).not.toContain("Ana's");
  });

  it("ignores values it does not know and caps the page size", async () => {
    await list("?type=everyone&consent=maybe&page=-4&pageSize=100000");
    const page = state.queries[0];
    expect(page.text).not.toMatch(/FROM directory\s+WHERE/);
    expect(page.values).toEqual([100, 0]);
  });

  it("never sends an unsubscribe secret to the browser", async () => {
    state.directory = [{ email: "gus@example.org", name: "Gus", type: "GUEST", customerId: null, orders: 1, spentCents: 100, lastOrderAt: null, joinedAt: null, consent: "SUBSCRIBED", consentedAt: null, unsubscribedAt: null, unsubscribeToken: "secret-token" }];
    const body = await (await list("")).json();
    expect(JSON.stringify(body)).not.toContain("secret-token");
    expect(body.customers[0]).toMatchObject({ email: "gus@example.org", consent: "SUBSCRIBED" });
  });
});
