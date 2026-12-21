// The live site warns when something else writes test print orders or payments to its database
// (lib/pod/fulfillment.ts otherEnvironmentActivity). On 21 December 2026 an old test-mode deployment was still
// refreshing test print orders in the production database every morning, and on 14 December one had taken a paid
// calendar order as a test draft: nothing on the admin pages said so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const { state } = vi.hoisted(() => ({ state: { fulfillments: [] as Record<string, any>[], payments: [] as Record<string, any>[] } }));
const after = (value: unknown, bound: { gte?: Date }) => value instanceof Date && (!bound.gte || value >= bound.gte);
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  podFulfillment: { findMany: async ({ where }: Row) => state.fulfillments.filter((row) => row.mode === where.mode && (where.OR as Row[]).some((part) => Object.entries(part).every(([key, bound]) => after(row[key], bound as { gte?: Date })))) },
  payment: { findMany: async ({ where }: Row) => state.payments.filter((row) => row.status === where.status && after(row.updatedAt, where.updatedAt)) },
} }));

import { otherEnvironmentActivity } from "@/lib/pod/fulfillment";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const draft = (synced: Date | null, created = daysAgo(40)) => ({ mode: "draft", createdAt: created, submittedAt: null, lastSyncedAt: synced });
const payment = (environment: string | null, updatedAt: Date, status = "SUCCEEDED") => ({ status, updatedAt, raw: environment ? { environment } : { captureId: "c" } });

beforeEach(() => { vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("POD_ORDER_MODE", "live"); state.fulfillments = []; state.payments = []; });
afterEach(() => { vi.unstubAllEnvs(); });

describe("another environment using the production database", () => {
  it("is reported from test print orders it created, sent or refreshed, and from payments the live site did not take", async () => {
    state.fulfillments = [draft(daysAgo(0.1)), draft(daysAgo(3)), draft(null, daysAgo(2)), draft(daysAgo(30))];
    state.payments = [payment("test", daysAgo(5)), payment(null, daysAgo(6)), payment("live", daysAgo(0.01)), payment("test", daysAgo(1), "REFUNDED")];
    const activity = await otherEnvironmentActivity();
    expect(activity).toMatchObject({ testPrintOrders: 3, testPayments: 2, days: 14 });
    // The most recent sign: the refresh 0.1 days ago (the live payment does not count).
    expect(Math.abs(new Date(activity!.lastSeenAt).getTime() - daysAgo(0.1).getTime())).toBeLessThan(5_000);
  });

  it("says nothing when only the live site writes", async () => {
    state.fulfillments = [{ ...draft(daysAgo(30)) }];
    state.payments = [payment("live", daysAgo(1))];
    expect(await otherEnvironmentActivity()).toBeNull();
  });

  it("is only checked on the live site", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("POD_ORDER_MODE", "draft");
    state.fulfillments = [draft(daysAgo(0.1))];
    expect(await otherEnvironmentActivity()).toBeNull();
  });
});
