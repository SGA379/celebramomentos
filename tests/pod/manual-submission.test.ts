// An order an admin placed by hand in the print shop's dashboard (e.g. a calendar reprinted with a corrected PDF) is
// recorded with the shop's order id, the date and the admin, and from then on this site never sends, resends or
// confirms that print order itself: no automatic step can make a second order. Recording sends, cancels and
// charges nothing; the shop is only asked whether the order exists.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, adapter } = vi.hoisted(() => {
  type Row = Record<string, any>;
  const state = { orders: new Map<string, Row>(), fulfillments: new Map<string, Row>() };
  let clock = 0;
  const apply = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) row[key] = value && typeof value === "object" && "increment" in value ? (row[key] || 0) + value.increment : value;
    clock += 1;
    row.updatedAt = new Date(Date.UTC(2026, 11, 21, 12, 0, clock));
    return row;
  };
  const prisma = {
    order: {
      findUnique: vi.fn(async ({ where, select, include }: Row) => {
        const order = state.orders.get(where.id);
        if (!order) return null;
        if (select?.payments) return { status: order.status, payments: order.payments.filter((payment: Row) => payment.status === "SUCCEEDED") };
        if (include?.fulfillments) return { ...order, fulfillments: [...state.fulfillments.values()].filter((row) => row.orderId === order.id) };
        return order;
      }),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ where, data }: Row) => Object.assign(state.orders.get(where.id)!, data)),
    },
    podFulfillment: {
      findUnique: vi.fn(async ({ where, include }: Row) => {
        const row = state.fulfillments.get(where.id);
        if (!row) return null;
        return include ? { ...row, items: row.items, order: state.orders.get(row.orderId) } : { ...row };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: Row) => ({ ...state.fulfillments.get(where.id) })),
      // The duplicate check: the same shop order as another print order's own one, or recorded by hand there.
      findFirst: vi.fn(async ({ where }: Row) => {
        const id = where.OR[0].providerOrderId;
        const row = [...state.fulfillments.values()].find((other) => other.id !== where.id.not && (other.providerOrderId === id || (other.tracking?.manual ?? []).some((entry: Row) => entry.providerOrderId === id)));
        return row ? { order: { number: state.orders.get(row.orderId)!.number } } : null;
      }),
      findMany: vi.fn(async ({ where }: Row) => [...state.fulfillments.values()].filter((row) => (!where.mode || row.mode === where.mode) && (!where.status || row.status === where.status) && (!where.OR || where.OR.some((clause: Row) => clause.status === row.status && (!clause.nextAttemptAt || (row.nextAttemptAt && row.nextAttemptAt <= clause.nextAttemptAt.lte)))))),
      // Conditional update, as the database applies it.
      updateMany: vi.fn(async ({ where, data }: Row) => {
        const row = state.fulfillments.get(where.id);
        if (!row) return { count: 0 };
        if (where.status?.in ? !where.status.in.includes(row.status) : where.status && where.status !== row.status) return { count: 0 };
        if (where.mode && where.mode !== row.mode) return { count: 0 };
        if ("providerOrderId" in where && (row.providerOrderId ?? null) !== where.providerOrderId) return { count: 0 };
        if (where.updatedAt && where.updatedAt.getTime() !== row.updatedAt.getTime()) return { count: 0 };
        apply(row, data);
        return { count: 1 };
      }),
      update: vi.fn(async ({ where, data }: Row) => apply(state.fulfillments.get(where.id)!, data)),
      create: vi.fn(),
    },
  };
  const podAdapter = { provider: "GELATO", configurationProblem: vi.fn(() => null as string | null), submit: vi.fn(), findByReference: vi.fn(), fetchStatus: vi.fn(), cancel: vi.fn(), confirmDraft: vi.fn(), openOrders: vi.fn() };
  return { db: { state, prisma, apply }, adapter: podAdapter };
});

vi.mock("@/lib/server/prisma", () => ({ prisma: db.prisma }));
vi.mock("@/lib/pod/providers", () => ({ podAdapter: () => adapter }));

import { confirmDraft, recordManualSubmission, resendFulfillment, runPodMaintenance, sentByHandRefusal, submitFulfillment, syncFulfillment, takeOverFulfillment } from "@/lib/pod/fulfillment";
import { PodApiError } from "@/lib/pod/http";
import { GELATO_GONE_STATUS } from "@/lib/pod/providers/gelato";
import { mergeTracking, readTracking, withStatusChange, type ManualSubmission } from "@/lib/pod/tracking";

const NEW_ORDER = "8f2b1c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d";
const OLD_DRAFT = "11111111-2222-4333-8444-555555555555";
const ADMIN = { id: "admin1", email: "owner@example.org", name: "Owner" };
const item = { id: "item1", name: "Calendario A4", quantity: 1, podIssues: [], podArtwork: [{ unit: 0, productRef: "calendar_a4", area: "default", url: "https://res.cloudinary.com/x/raw/upload/v1/cal.pdf", source: "design", kind: "calendar" }] };
const shipment = { id: "s1", carrier: "GLS", service: null, trackingNumber: "TRK1", trackingUrl: "https://track.example/TRK1", status: "delivered", shippedAt: "2026-12-14T10:00:00.000Z", deliveredAt: "2026-12-18T10:00:00.000Z", estimatedDelivery: null, location: null, items: [], events: [{ at: "2026-12-18T10:00:00.000Z", description: "Delivered", location: "Madrid" }] };

function seed(row: Record<string, unknown> = {}, { paidIn = "live" }: { paidIn?: "live" | "test" } = {}) {
  db.state.orders.clear();
  db.state.fulfillments.clear();
  db.state.orders.set("o1", { id: "o1", number: "CM-A", status: "PAID", createdAt: new Date("2026-12-14T12:09:00Z"), payments: [{ status: "SUCCEEDED", raw: { environment: paidIn } }] });
  db.state.fulfillments.set("f1", { id: "f1", orderId: "o1", provider: "GELATO", status: "FAILED", mode: "draft", reference: "CM-A-GEL", attempts: 1, items: [item], shippingMethod: "standard", providerOrderId: OLD_DRAFT, providerStatus: "failed", nextAttemptAt: null, submittedAt: new Date("2026-12-15T07:55:00Z"), shippedAt: null, deliveredAt: null, tracking: { shipments: [], estimatedDelivery: null, expectedDispatch: null, history: [{ at: "2026-12-16T07:55:00.000Z", description: "Gelato: failed", location: null }] }, updatedAt: new Date("2026-12-20T07:55:00Z"), ...row });
}
const row = () => db.state.fulfillments.get("f1")!;
const production = () => { process.env.VERCEL_ENV = "production"; process.env.POD_ORDER_MODE = "live"; };
const record = (providerOrderId = NEW_ORDER, submittedAt = new Date("2026-12-21T12:00:00Z"), note: string | null = "Reprinted with the corrected PDF") => recordManualSubmission("f1", { providerOrderId, submittedAt, note }, ADMIN);

beforeEach(() => {
  vi.clearAllMocks();
  // The print order log lines (lib/pod/fulfillment.ts logPod).
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T15:00:00Z"));
  production();
  adapter.configurationProblem.mockReturnValue(null);
  adapter.fetchStatus.mockResolvedValue({ providerOrderId: NEW_ORDER, providerStatus: "created", status: "SUBMITTED", problem: null });
});
afterEach(() => { vi.useRealTimers(); delete process.env.VERCEL_ENV; delete process.env.POD_ORDER_MODE; });

// Nothing that could create, confirm or cancel an order at the shop was called.
const nothingSent = () => {
  expect(adapter.submit).not.toHaveBeenCalled();
  expect(adapter.confirmDraft).not.toHaveBeenCalled();
  expect(adapter.cancel).not.toHaveBeenCalled();
  expect(adapter.findByReference).not.toHaveBeenCalled();
};

describe("recording an order placed by hand", () => {
  it("makes a print order that was never produced (here a test environment's failed draft) follow the new order", async () => {
    seed();
    const result = await record();
    expect(result).toMatchObject({ ok: true, status: "SUBMITTED", kind: "order" });
    // Only a read-only question to the shop, in live mode.
    expect(adapter.fetchStatus).toHaveBeenCalledTimes(1);
    expect(adapter.fetchStatus).toHaveBeenCalledWith(NEW_ORDER, "live");
    nothingSent();
    expect(row()).toMatchObject({ mode: "live", status: "SUBMITTED", providerOrderId: NEW_ORDER, providerStatus: "created", nextAttemptAt: null, lastError: null, lastSyncedAt: null, submittedAt: new Date("2026-12-21T12:00:00Z"), attempts: 1 });
    const tracking = readTracking(row().tracking);
    expect(tracking.manual).toEqual([{ providerOrderId: NEW_ORDER, kind: "order", submittedAt: "2026-12-21T12:00:00.000Z", recordedAt: "2026-12-21T15:00:00.000Z", recordedBy: ADMIN, replaces: OLD_DRAFT, providerStatus: "created", note: "Reprinted with the corrected PDF" }]);
    // The earlier history stays, and says what happened.
    expect(tracking.history!.map((event) => event.description)).toEqual(["Gelato: failed", `Placed by hand at Gelato as order ${NEW_ORDER} (recorded by owner@example.org); replaces Gelato order ${OLD_DRAFT} (failed)`]);
    expect(db.state.orders.get("o1")!.status).toBe("PROCESSING");
  });

  it("records a replacement beside a print order that was already delivered, leaving it and its history as they were", async () => {
    seed({ mode: "live", status: "DELIVERED", providerOrderId: "orig-0000-gelato", providerStatus: "delivered", shippedAt: new Date("2026-12-14T10:00:00Z"), deliveredAt: new Date("2026-12-18T10:00:00Z"), tracking: { shipments: [shipment], estimatedDelivery: null, expectedDispatch: null, history: [] } });
    const before = { ...row() };
    const result = await record();
    expect(result).toMatchObject({ ok: true, status: "DELIVERED", kind: "replacement" });
    nothingSent();
    for (const key of ["mode", "status", "providerOrderId", "providerStatus", "shippedAt", "deliveredAt", "submittedAt", "attempts", "reference"]) expect(row()[key], key).toEqual(before[key]);
    const tracking = readTracking(row().tracking);
    expect(tracking.shipments).toEqual([shipment]);
    expect(tracking.manual).toMatchObject([{ providerOrderId: NEW_ORDER, kind: "replacement", replaces: "orig-0000-gelato", recordedBy: ADMIN }]);
  });

  it("still records the order when the shop cannot be asked right now", async () => {
    seed();
    adapter.fetchStatus.mockRejectedValue(new PodApiError("GELATO", 503, "Gelato is unavailable", true));
    expect(await record()).toMatchObject({ ok: true, kind: "order" });
    expect(readTracking(row().tracking).manual![0].providerStatus).toBeNull();
  });

  it("refuses ids, dates and orders that cannot be right, changing nothing", async () => {
    const cases: [string, () => void, () => Promise<unknown>, RegExp][] = [
      ["not a Gelato id", () => seed(), () => record("12345"), /not a Gelato order id/],
      ["a date in the future", () => seed(), () => record(NEW_ORDER, new Date("2026-12-24T12:00:00Z")), /future/],
      ["a date before the customer's order", () => seed(), () => record(NEW_ORDER, new Date("2026-12-01T12:00:00Z")), /before the customer's order CM-A/],
      ["the order it already has", () => seed({ providerOrderId: NEW_ORDER }), () => record(), /already recorded for this print order/],
      ["an order the shop does not have", () => { seed(); adapter.fetchStatus.mockResolvedValue({ providerOrderId: NEW_ORDER, providerStatus: GELATO_GONE_STATUS, status: "CANCELLED", problem: null }); }, () => record(), /Gelato has no order/],
      ["an order the shop answers 404 for", () => { seed(); adapter.fetchStatus.mockRejectedValue(new PodApiError("GELATO", 404, "not found", false)); }, () => record(), /Gelato has no order/],
      ["an order paid in test mode", () => seed({}, { paidIn: "test" }), () => record(), /paid with a live payment/],
      ["a print order being sent right now", () => seed({ status: "SUBMITTING" }), () => record(), /being sent right now/],
    ];
    for (const [name, prepare, act, message] of cases) {
      prepare();
      const before = JSON.stringify(row());
      expect(await act(), name).toMatchObject({ ok: false, message: expect.stringMatching(message) });
      expect(JSON.stringify(row()), name).toBe(before);
      adapter.fetchStatus.mockResolvedValue({ providerOrderId: NEW_ORDER, providerStatus: "created", status: "SUBMITTED", problem: null });
    }
    nothingSent();
  });

  it("takes a date given without a time (the form's date field) as that whole day, wherever the admin is", async () => {
    // The customer ordered on 14 December at 12:09 UTC. A day is stored as noon UTC of that day.
    const onDay = (day: string) => recordManualSubmission("f1", { providerOrderId: NEW_ORDER, submittedAt: new Date(`${day}T12:00:00Z`), dateOnly: true, note: null }, ADMIN);
    const cases: [string, string, string, boolean][] = [
      ["today, early in the morning (UTC)", "2026-12-21T06:30:00Z", "2026-12-21", true],
      ["today where the admin already is (UTC+1 after 23:00 UTC)", "2026-12-21T23:30:00Z", "2026-12-22", true],
      ["the day after tomorrow", "2026-12-21T06:30:00Z", "2026-12-23", false],
      ["the day the customer ordered, after noon UTC", "2026-12-21T06:30:00Z", "2026-12-14", true],
      ["the day before the customer ordered", "2026-12-21T06:30:00Z", "2026-12-13", false],
    ];
    for (const [name, now, day, accepted] of cases) {
      vi.setSystemTime(new Date(now));
      seed();
      expect(await onDay(day), name).toMatchObject(accepted ? { ok: true } : { ok: false, message: expect.stringMatching(/future|before the customer's order/) });
    }
    nothingSent();
  });

  it("refuses a shop order already recorded for another customer's order", async () => {
    seed();
    db.state.orders.set("o2", { id: "o2", number: "CM-B", status: "DELIVERED", payments: [] });
    db.state.fulfillments.set("f2", { id: "f2", orderId: "o2", provider: "GELATO", status: "DELIVERED", mode: "live", providerOrderId: "orig-b", tracking: { shipments: [], manual: [{ providerOrderId: NEW_ORDER, kind: "replacement", submittedAt: "2026-12-20T12:00:00Z", recordedAt: "2026-12-20T12:00:00Z", recordedBy: ADMIN }] } });
    expect(await record()).toMatchObject({ ok: false, message: expect.stringContaining("already recorded for order CM-B") });
    expect(row().providerOrderId).toBe(OLD_DRAFT);
  });

  it("is only possible on the live site", async () => {
    seed();
    process.env.POD_ORDER_MODE = "draft";
    delete process.env.VERCEL_ENV;
    expect(await record()).toMatchObject({ ok: false, message: expect.stringContaining("live site only") });
    expect(adapter.fetchStatus).not.toHaveBeenCalled();
    expect(row().mode).toBe("draft");
  });

  it("refuses when the print order changed meanwhile (e.g. a status sync), instead of overwriting it", async () => {
    seed();
    adapter.fetchStatus.mockImplementation(async () => { db.apply(row(), { providerStatus: "failed again" }); return { providerOrderId: NEW_ORDER, providerStatus: "created", status: "SUBMITTED", problem: null }; });
    expect(await record()).toMatchObject({ ok: false, message: expect.stringContaining("changed meanwhile") });
    expect(row().providerOrderId).toBe(OLD_DRAFT);
    expect(readTracking(row().tracking).manual).toBeUndefined();
  });
});

describe("a print order placed by hand is never sent again by this site", () => {
  beforeEach(async () => {
    seed();
    await record();
    vi.clearAllMocks();
  });

  it("refuses to send, resend, confirm or take it over, whatever its status", async () => {
    for (const status of ["READY", "FAILED", "CANCELLED", "SUBMITTED"]) {
      Object.assign(row(), { status, mode: "live" });
      expect(await submitFulfillment("f1"), status).toMatchObject({ ok: false, message: expect.stringContaining("placed by hand at Gelato") });
      expect(await resendFulfillment("f1"), status).toMatchObject({ ok: false, message: expect.stringContaining("placed by hand at Gelato") });
    }
    Object.assign(row(), { status: "SUBMITTED", mode: "draft" });
    expect(await confirmDraft("f1")).toMatchObject({ ok: false, message: expect.stringContaining("placed by hand at Gelato") });
    Object.assign(row(), { status: "FAILED", mode: "draft" });
    expect(await takeOverFulfillment("f1")).toMatchObject({ ok: false, message: expect.stringContaining("placed by hand at Gelato") });
    nothingSent();
    expect(adapter.fetchStatus).not.toHaveBeenCalled();
  });

  it("is not retried by the scheduled maintenance even if it was due for a retry", async () => {
    Object.assign(row(), { status: "FAILED", mode: "live", nextAttemptAt: new Date("2026-12-21T14:00:00Z") });
    // The shop failed the hand-placed order too: the print order shows it, and still nothing is sent.
    adapter.fetchStatus.mockResolvedValue({ providerOrderId: NEW_ORDER, providerStatus: "failed", status: "FAILED", problem: "Gelato refused the file" });
    process.env.POD_AUTO_SUBMIT = "true";
    try {
      await runPodMaintenance({ budgetMs: 5_000 });
    } finally { delete process.env.POD_AUTO_SUBMIT; }
    nothingSent();
    expect(row()).toMatchObject({ status: "FAILED", nextAttemptAt: null, providerOrderId: NEW_ORDER });
  });

  it("keeps following the hand-placed order's status, and the record survives every reading", async () => {
    Object.assign(row(), { mode: "live" });
    adapter.fetchStatus.mockResolvedValue({ providerOrderId: NEW_ORDER, providerStatus: "in production", status: "IN_PRODUCTION", problem: null, tracking: { shipments: [], estimatedDelivery: { from: "2026-12-28T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" }, expectedDispatch: null } });
    expect(await syncFulfillment("f1")).toMatchObject({ ok: true, status: "IN_PRODUCTION" });
    expect(adapter.fetchStatus).toHaveBeenCalledWith(NEW_ORDER, "live");
    const tracking = readTracking(row().tracking);
    expect(tracking.manual).toMatchObject([{ providerOrderId: NEW_ORDER, kind: "order" }]);
    expect(tracking.estimatedDelivery).toEqual({ from: "2026-12-28T00:00:00.000Z", to: "2026-12-30T00:00:00.000Z" });
    expect(sentByHandRefusal(row() as never)).toContain(NEW_ORDER);
    nothingSent();
  });
});

describe("the record in the stored tracking", () => {
  const entry: ManualSubmission = { providerOrderId: NEW_ORDER, kind: "order", submittedAt: "2026-12-21T12:00:00.000Z", recordedAt: "2026-12-21T15:00:00.000Z", recordedBy: ADMIN, replaces: null, providerStatus: null, note: null };

  it("is read back, and damaged entries are dropped instead of failing", () => {
    const stored = { shipments: [], manual: [entry, { providerOrderId: "", submittedAt: "x" }, "nonsense", { ...entry, providerOrderId: "other-1", kind: "weird", recordedBy: null }] };
    expect(readTracking(stored).manual).toEqual([entry, { ...entry, providerOrderId: "other-1", kind: "order", recordedBy: { id: null, email: null, name: null } }]);
    expect(readTracking({ shipments: [] })).not.toHaveProperty("manual");
  });

  it("is kept by every reading from the shop and every status change, each entry once", () => {
    const stored = readTracking({ shipments: [], history: [], manual: [entry] });
    const reading = { shipments: [shipment as never], estimatedDelivery: null, expectedDispatch: null };
    const merged = mergeTracking(stored, reading);
    expect(merged.manual).toEqual([entry]);
    expect(withStatusChange(merged, "created", "shipped", "Gelato").manual).toEqual([entry]);
    expect(mergeTracking(merged, { ...reading, manual: [entry] }).manual).toEqual([entry]);
  });
});
