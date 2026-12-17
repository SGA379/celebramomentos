// Admin → Discount codes API: create, edit, delete (unused codes removed, used ones archived), restore.
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { store, fake } = vi.hoisted(() => {
  type Row = Record<string, any>;
  const store = { discounts: [] as Row[], usages: [] as Row[], settings: new Map<string, Row>(), audit: [] as Row[], signedIn: true, next: 1 };
  const find = (where: Row) => store.discounts.find((row) => (where.id ? row.id === where.id : row.code === where.code));
  const shape = (row: Row) => ({ ...row, _count: { usages: store.usages.filter((usage) => usage.discountId === row.id).length } });
  const fake: Row = {
    discount: {
      findUnique: async ({ where }: Row) => { const row = find(where); return row ? shape(row) : null; },
      findMany: async () => store.discounts.map(shape),
      create: async ({ data }: Row) => { const row = { id: `new${store.next++}`, usedCount: 0, active: true, archivedAt: null, percentage: null, amountCents: null, minOrderCents: null, maxUses: null, expiresAt: null, ...data }; store.discounts.push(row); return shape(row); },
      update: async ({ where, data }: Row) => { const row = find(where)!; for (const [key, value] of Object.entries(data)) if (value !== undefined) row[key] = value; return shape(row); },
      delete: async ({ where }: Row) => { store.discounts = store.discounts.filter((row) => row.id !== where.id); store.usages = store.usages.filter((usage) => usage.discountId !== where.id); return {}; },
      upsert: async ({ where, create }: Row) => { if (!find(where)) store.discounts.push({ id: `seed-${create.code}`, usedCount: 0, archivedAt: null, amountCents: null, ...create }); return {}; },
    },
    siteSetting: { findUnique: async ({ where }: Row) => store.settings.get(where.key) ?? null, upsert: async ({ where, create }: Row) => { if (!store.settings.has(where.key)) store.settings.set(where.key, create); return create; } },
    auditLog: { create: async ({ data }: Row) => { store.audit.push(data); return data; } },
  };
  fake.$transaction = async (work: (tx: Row) => unknown) => work(fake);
  return { store, fake };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: fake }));
vi.mock("@/lib/server/auth", () => ({ requireAdmin: async () => (store.signedIn ? { error: null, admin: { id: "local-admin" } } : { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), admin: null }) }));

import { DELETE, GET, PATCH, POST } from "@/app/api/admin/discounts/route";
import { seedDiscountCodes } from "@/lib/server/catalog";

const base = { percentage: null, amountCents: null, minOrderCents: null, maxUses: null, usedCount: 0, active: true, expiresAt: null, archivedAt: null };
const call = async (handler: (request: NextRequest) => Promise<Response>, query = "", body?: unknown, method = "POST") => {
  const response = await handler(new NextRequest(`http://localhost/api/admin/discounts${query}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: response.status, body: await response.json() };
};
const create = (body: unknown) => call(POST, "", body);
const edit = (id: string, body: unknown, extra = "") => call(PATCH, `?id=${id}${extra}`, body, "PATCH");
const remove = (id: string) => call(DELETE, `?id=${id}`, undefined, "DELETE");
const row = (id: string) => store.discounts.find((item) => item.id === id)!;

beforeEach(() => {
  store.discounts = [
    { ...base, id: "welcome", code: "WELCOME", amountCents: 1000, maxUses: 1, active: false, expiresAt: new Date("2027-04-30T23:59:59.000Z") },
    { ...base, id: "sonia", code: "SONIA", percentage: 15, usedCount: 1 },
  ];
  store.usages = [{ id: "u1", discountId: "sonia", orderId: "o1" }];
  store.settings = new Map(); store.audit = []; store.signedIn = true; store.next = 1;
});

describe("creating", () => {
  it("stores a percentage as a percentage and a fixed amount in cents", async () => {
    expect((await create({ code: "spring10", percentage: 10, amountCents: null })).status).toBe(201);
    expect((await create({ code: "FIVE", amountCents: 500, percentage: null })).status).toBe(201);
    expect(row("new1")).toMatchObject({ code: "SPRING10", percentage: 10, amountCents: null });
    expect(row("new2")).toMatchObject({ percentage: null, amountCents: 500 });
  });

  it("refuses both or neither, invalid values and unknown fields, with a readable reason", async () => {
    for (const body of [{ code: "BOTH", percentage: 10, amountCents: 100 }, { code: "NONE" }, { code: "ZERO", amountCents: 0 }, { code: "BIG", percentage: 101 }, { code: "ab", percentage: 5 }, { code: "HACK", percentage: 5, usedCount: -5 }]) {
      const result = await create(body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      expect(typeof result.body.error).toBe("string");
      expect(result.body.error).not.toBe("Validation failed");
    }
    expect(store.discounts).toHaveLength(2);
  });

  it("refuses a name already in use", async () => {
    expect(await create({ code: "welcome", percentage: 10 })).toMatchObject({ status: 409, body: { error: "A discount code named WELCOME already exists" } });
  });
});

describe("editing", () => {
  it("changes a fixed code into a percentage one and clears the amount", async () => {
    const result = await edit("welcome", { percentage: 10 });
    expect(result.status).toBe(200);
    expect(row("welcome")).toMatchObject({ percentage: 10, amountCents: null, maxUses: 1, active: false });
    expect(row("welcome").expiresAt.toISOString()).toBe("2027-04-30T23:59:59.000Z");
  });

  it("changes a percentage code into a fixed one", async () => {
    await edit("sonia", { amountCents: 750 });
    expect(row("sonia")).toMatchObject({ percentage: null, amountCents: 750, usedCount: 1 });
    expect(store.usages).toHaveLength(1);
  });

  it("updates name, limits, expiry, minimum and status", async () => {
    await edit("welcome", { code: "hello", maxUses: null, minOrderCents: 3000, expiresAt: "2027-12-31T23:59:59.000Z", active: true });
    expect(row("welcome")).toMatchObject({ code: "HELLO", maxUses: null, minOrderCents: 3000, active: true, amountCents: 1000 });
    expect(row("welcome").expiresAt.toISOString()).toBe("2027-12-31T23:59:59.000Z");
    await edit("welcome", { expiresAt: null });
    expect(row("welcome").expiresAt).toBeNull();
  });

  it("only turning a code on or off changes nothing else", async () => {
    await edit("welcome", { active: true });
    expect(row("welcome")).toMatchObject({ active: true, amountCents: 1000, percentage: null, code: "WELCOME" });
  });

  it("never leaves a code without a value or with two", async () => {
    expect((await edit("welcome", { amountCents: null })).status).toBe(400);
    expect((await edit("welcome", { percentage: null })).status).toBe(200); // already null: still a fixed code
    expect((await edit("welcome", { percentage: 10, amountCents: 100 })).status).toBe(400);
    expect((await edit("welcome", { usedCount: 0 })).status).toBe(400);
    expect(row("welcome")).toMatchObject({ amountCents: 1000, percentage: null });
  });

  it("refuses another code's name and unknown codes", async () => {
    expect((await edit("welcome", { code: "sonia" })).status).toBe(409);
    expect((await edit("missing", { active: true })).status).toBe(404);
  });
});

describe("deleting", () => {
  it("removes a code no order used", async () => {
    expect(await remove("welcome")).toMatchObject({ status: 200, body: { result: "deleted", code: "WELCOME" } });
    expect(store.discounts.find((item) => item.id === "welcome")).toBeUndefined();
  });

  it("archives a code that orders used, keeping their record", async () => {
    expect(await remove("sonia")).toMatchObject({ status: 200, body: { result: "archived" } });
    expect(row("sonia")).toMatchObject({ active: false, percentage: 15, usedCount: 1 });
    expect(row("sonia").archivedAt).toBeInstanceOf(Date);
    expect(store.usages).toEqual([{ id: "u1", discountId: "sonia", orderId: "o1" }]);
    expect(store.audit.at(-1)).toMatchObject({ action: "ARCHIVE", entityId: "sonia" });
  });

  it("archives when only the usage counter or only a usage record exists", async () => {
    store.usages = [];
    expect((await remove("sonia")).body.result).toBe("archived"); // counter 1, its order was deleted
    store.usages.push({ id: "u2", discountId: "welcome", orderId: "o2" }); // unfinished order
    expect((await remove("welcome")).body.result).toBe("archived");
  });

  it("a deleted code cannot be edited or re-created, and can be restored disabled", async () => {
    await remove("sonia");
    expect((await edit("sonia", { active: true })).status).toBe(409);
    expect(await create({ code: "SONIA", percentage: 5 })).toMatchObject({ status: 409, body: { error: expect.stringContaining("Restore it") } });
    expect((await edit("sonia", {}, "&action=restore")).status).toBe(200);
    expect(row("sonia")).toMatchObject({ archivedAt: null, active: false });
  });

  it("answers 404 for a code already removed", async () => {
    await remove("welcome");
    expect((await remove("welcome")).status).toBe(404);
  });
});

describe("starter codes", () => {
  it("are created on a new shop only: a deleted or renamed one never comes back", async () => {
    store.discounts = [];
    await seedDiscountCodes();
    expect(store.discounts.map((item) => item.code)).toEqual(["HOLA10", "CELEBRA10"]);
    await remove("seed-CELEBRA10");
    await edit("seed-HOLA10", { code: "HOLA15" });
    await seedDiscountCodes();
    expect(store.discounts.map((item) => item.code)).toEqual(["HOLA15"]);
  });

  it("deleting one before anything seeded the shop still keeps it deleted", async () => {
    store.discounts = [{ ...base, id: "celebra", code: "CELEBRA10", percentage: 10 }];
    await remove("celebra");
    await seedDiscountCodes();
    expect(store.discounts.map((item) => item.code)).not.toContain("CELEBRA10");
  });
});

describe("access", () => {
  it("needs a signed-in administrator for every action", async () => {
    store.signedIn = false;
    for (const result of [await call(GET as never, "", undefined, "GET"), await create({ code: "X10", percentage: 10 }), await edit("welcome", { active: true }), await remove("welcome")]) expect(result.status).toBe(401);
    expect(store.discounts).toHaveLength(2);
  });
});
