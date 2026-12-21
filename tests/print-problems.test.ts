// The dashboard's list of paid print orders nobody is producing (lib/pod/fulfillment.ts printProblems). Two paid
// mugs once stayed unmade for weeks because the print shop had refused the shop's access token and no page said so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const { state } = vi.hoisted(() => ({ state: { rows: [] as Record<string, any>[], broken: false } }));
// Answers the query like the database: every condition of `where` is applied.
const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, want]) => {
  if (key === "OR") return (want as Row[]).some((part) => matches(row, part));
  if (want && typeof want === "object") return "in" in want ? want.in.includes(row[key]) : matches(row[key], want);
  return (row[key] ?? null) === want;
});
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  podFulfillment: { findMany: async ({ where }: Row) => { if (state.broken) throw new Error("database unavailable"); return state.rows.filter((row) => matches(row, where)); } },
  order: { count: async () => 1, findMany: async () => [], aggregate: async () => ({ _sum: { totalCents: 100 } }) },
  customer: { count: async () => 1 }, product: { count: async () => 1 },
  // Read by the dashboard's "another environment" check (otherEnvironmentActivity), which fails with the rest.
  payment: { findMany: async () => { if (state.broken) throw new Error("database unavailable"); return []; } },
} }));
vi.mock("@/lib/server/auth", () => ({ requireAdmin: async () => ({ error: null, admin: { id: "a1" } }) }));

import { printProblems } from "@/lib/pod/fulfillment";
import { GET as stats } from "@/app/api/admin/stats/route";

const row = (number: string, fulfillment: Row = {}, { status = "PROCESSING", environment = "live" } = {}) => ({ provider: "PRINTFUL", mode: "live", status: "FAILED", nextAttemptAt: null, lastError: "PRINTFUL answered HTTP 401: The access token provided is invalid.", providerOrderId: null, shippedAt: null, order: { number, status, payments: [{ status: "SUCCEEDED", raw: { environment } }] }, ...fulfillment });
const numbers = async () => (await printProblems()).map((problem) => problem.order);

beforeEach(() => { vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("POD_ORDER_MODE", "live"); state.broken = false; });
afterEach(() => { vi.unstubAllEnvs(); });

describe("paid print orders that nobody is making", () => {
  it("lists a refused, a held and a stranded one, with the reason", async () => {
    state.rows = [row("refused"), row("held", { status: "NEEDS_ATTENTION", lastError: "A photo is missing" }), row("stranded", { mode: "draft", providerOrderId: "g-1", lastError: "x" })];
    expect(await printProblems()).toEqual([
      { order: "refused", provider: "PRINTFUL", message: expect.stringContaining("access token provided is invalid") },
      { order: "held", provider: "PRINTFUL", message: "A photo is missing" },
      { order: "stranded", provider: "PRINTFUL", message: expect.stringContaining("not sent") },
    ]);
  });

  it("leaves out what is being made, retried by itself, refunded, or was only a test", async () => {
    state.rows = [
      row("in production", { status: "IN_PRODUCTION" }), row("shipped", { status: "SHIPPED" }), row("cancelled", { status: "CANCELLED" }),
      row("retrying", { nextAttemptAt: new Date() }), row("refunded", {}, { status: "REFUNDED" }), row("unpaid", {}, { status: "PENDING" }),
      row("test order", { mode: "draft" }, { environment: "test" }),
    ];
    expect(await numbers()).toEqual([]);
  });

  it("on a test site only that site's own print orders are listed", async () => {
    vi.stubEnv("VERCEL_ENV", ""); vi.stubEnv("POD_ORDER_MODE", "draft");
    state.rows = [row("live one"), row("test one", { mode: "draft" }, { environment: "test" })];
    expect(await numbers()).toEqual(["test one"]);
  });

  it("is part of the dashboard's figures, which still load when it cannot be read", async () => {
    state.rows = [row("refused")];
    expect(await (await stats()).json()).toMatchObject({ orders: 1, printProblems: [{ order: "refused" }] });
    state.broken = true;
    expect(await (await stats()).json()).toMatchObject({ orders: 1, printProblems: [] });
  });
});
