// Admin → Orders: archive and restore. Only `archivedAt` changes; the active list hides archived orders.
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { store, fake } = vi.hoisted(() => {
  type Row = Record<string, any>;
  const store = { orders: [] as Row[], audit: [] as Row[], writes: [] as Row[], signedIn: true };
  const matches = (row: Row, where: Row = {}) => where.archivedAt === undefined || (where.archivedAt === null ? row.archivedAt === null : row.archivedAt !== null);
  const fake: Row = {
    order: {
      count: async ({ where }: Row) => store.orders.filter((row) => matches(row, where)).length,
      findMany: async ({ where }: Row) => store.orders.filter((row) => matches(row, where)).map((row) => ({ ...row, items: [], customer: null, payments: row.payments, _count: { fulfillments: 0 } })),
      findUnique: async ({ where }: Row) => { const row = store.orders.find((item) => item.id === where.id); return row ? { id: row.id, number: row.number, archivedAt: row.archivedAt, updatedAt: row.updatedAt } : null; },
      update: async ({ where, data }: Row) => { store.writes.push(data); const row = store.orders.find((item) => item.id === where.id)!; Object.assign(row, data); return { id: row.id }; },
    },
    podFulfillment: { findMany: async () => [] },
    auditLog: { create: async ({ data }: Row) => { store.audit.push(data); return data; } },
    $transaction: async (work: Promise<unknown>[]) => Promise.all(work),
  };
  return { store, fake };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: fake }));
vi.mock("@/lib/server/auth", () => ({ requireAdmin: async () => (store.signedIn ? { error: null, admin: { id: "admin1" } } : { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), admin: null }) }));
vi.mock("@/lib/pod/fulfillment", () => ({ syncStaleFulfillments: async () => undefined, cancelFulfillment: async () => ({ ok: true }), readArtwork: () => [] }));

import { GET, PATCH } from "@/app/api/admin/orders/route";

const order = (id: string, extra: Record<string, unknown> = {}) => ({
  id, number: `CM-${id}`, email: `${id}@example.com`, status: "DELIVERED", totalCents: 2500, subtotalCents: 2000, shippingCents: 500, discountCents: 0, currency: "eur",
  createdAt: new Date("2026-11-01T10:00:00Z"), updatedAt: new Date("2026-11-02T10:00:00Z"), shippingAddress: { name: "Ana", city: "Madrid" }, billingAddress: null, customerId: null,
  payments: [{ provider: "stripe", status: "SUCCEEDED" }], archivedAt: null, ...extra,
});
const list = async (view = "") => { const response = await GET(new NextRequest(`http://localhost/api/admin/orders${view}`)); return { status: response.status, body: await response.json() }; };
const act = async (id: string, action: string) => { const response = await PATCH(new NextRequest(`http://localhost/api/admin/orders?id=${id}&action=${action}`, { method: "PATCH" })); return { status: response.status, body: await response.json() }; };

beforeEach(() => {
  store.orders = [order("o1"), order("o2"), order("o3", { archivedAt: new Date("2026-11-20T10:00:00Z") })];
  store.audit = []; store.writes = []; store.signedIn = true;
});

describe("listing", () => {
  it("shows only active orders by default and archived ones on request, with both counts", async () => {
    const active = await list();
    expect(active.body.orders.map((item: { dbId: string }) => item.dbId)).toEqual(["o1", "o2"]);
    expect(active.body.counts).toEqual({ active: 2, archived: 1 });
    const archived = await list("?view=archived");
    expect(archived.body.orders.map((item: { dbId: string }) => item.dbId)).toEqual(["o3"]);
    expect(archived.body.orders[0].archivedAt).toBe("2026-11-20T10:00:00.000Z");
  });
});

describe("archive and restore", () => {
  it("archives an order: it leaves the active list, appears under Archived, and only archivedAt is written", async () => {
    const before = structuredClone(store.orders[0]);
    const result = await act("o1", "archive");
    expect(result.status).toBe(200);
    expect(result.body.archivedAt).toBeTruthy();
    // Only archivedAt, with updatedAt written back as it was.
    expect(store.writes).toHaveLength(1);
    expect(Object.keys(store.writes[0]).sort()).toEqual(["archivedAt", "updatedAt"]);
    expect(store.writes[0].updatedAt).toEqual(before.updatedAt);
    const { archivedAt, ...rest } = store.orders[0];
    expect(archivedAt).toBeInstanceOf(Date);
    const { archivedAt: _before, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
    expect((await list()).body.orders.map((item: { dbId: string }) => item.dbId)).toEqual(["o2"]);
    expect((await list("?view=archived")).body.orders.map((item: { dbId: string }) => item.dbId).sort()).toEqual(["o1", "o3"]);
    expect(store.audit).toEqual([{ adminUserId: "admin1", action: "ARCHIVE", entity: "Order", entityId: "o1", metadata: { number: "CM-o1" } }]);
  });

  it("restores an archived order to the active list", async () => {
    const result = await act("o3", "restore");
    expect(result).toMatchObject({ status: 200, body: { ok: true, archivedAt: null } });
    expect(store.orders[2].archivedAt).toBeNull();
    expect((await list()).body.counts).toEqual({ active: 3, archived: 0 });
    expect(store.audit[0]).toMatchObject({ action: "RESTORE", entityId: "o3" });
  });

  it("a second click changes nothing", async () => {
    expect((await act("o3", "archive")).body).toMatchObject({ ok: true, unchanged: true });
    expect((await act("o1", "restore")).body).toMatchObject({ ok: true, unchanged: true });
    expect(store.writes).toHaveLength(0);
    expect(store.audit).toHaveLength(0);
  });

  it("refuses unknown orders, other actions and status edits", async () => {
    expect((await act("missing", "archive")).status).toBe(404);
    expect((await act("o1", "cancel")).status).toBe(405);
    const statusEdit = await PATCH(new NextRequest("http://localhost/api/admin/orders?id=o1", { method: "PATCH", body: JSON.stringify({ status: "CANCELLED" }) }));
    expect(statusEdit.status).toBe(405);
    expect(store.orders[0].status).toBe("DELIVERED");
  });

  it("only the signed-in admin can archive or restore", async () => {
    store.signedIn = false;
    expect((await act("o1", "archive")).status).toBe(401);
    expect((await act("o3", "restore")).status).toBe(401);
    expect((await list()).status).toBe(401);
    expect(store.writes).toHaveLength(0);
  });
});
