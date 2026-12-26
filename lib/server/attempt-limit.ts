// Limits how often the same visitor may try something that can be abused: guessing passwords, creating
// accounts, sending contact messages, uploading photos as a guest.
//
// The attempts are kept in the database (AuditLog rows), because on Vercel every server instance has its own
// memory and a counter there would be reset or multiplied by new instances. An attempt is written BEFORE the
// password is checked, so many requests sent at the same moment are all counted.
//
// Limits are per visitor address, never per account alone: otherwise anyone could lock the shop's
// administrator or a customer out by typing wrong passwords for them.
//
// Nothing personal is stored in the clear: the address and the e-mail are keyed hashes, and the rows are
// removed after a day (clearOldAttempts, run by the daily cron).
import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";

const ACTION = "ATTEMPT";
const WINDOW_MS = 15 * 60_000;
const KEEP_MS = 24 * 60 * 60_000;

// address: attempts of one visitor in 15 minutes; account: of those, the ones for one e-mail address.
const LIMITS = {
  "admin-sign-in": { address: 30, account: 8 },
  "customer-sign-in": { address: 40, account: 10 },
  register: { address: 10 },
  // Asking for a "new password" email, and trying such a link.
  "password-reset": { address: 10, account: 3 },
  contact: { address: 8 },
  // A calendar holds 13 photos: room for many products, not for filling the image storage.
  "guest-upload": { address: 200 },
} as const satisfies Record<string, { address: number; account?: number }>;
export type LimitedAction = keyof typeof LIMITS;

const hash = (value: string) => createHmac("sha256", process.env.AUTH_SECRET || "").update(value).digest("hex").slice(0, 24);

// Vercel sets x-forwarded-for itself (a value sent by the visitor is replaced).
export const visitorAddress = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "unknown";

const over = (scope: LimitedAction, rows: { metadata: unknown }[], account: string | null, reserved: number) => {
  const limit: { address: number; account?: number } = LIMITS[scope];
  const sameAccount = account ? rows.filter((row) => (row.metadata as { account?: string } | null)?.account === account).length : 0;
  return rows.length - reserved >= limit.address || Boolean(limit.account && sameAccount - reserved >= limit.account);
};

export type Attempt = { blocked: boolean; succeeded: () => Promise<void> };

// Counts one attempt. `blocked`: too many already, so the caller must refuse without doing the work.
// `succeeded` forgets this visitor's attempts for the account (a correct password ends the count).
// If the count cannot be read or written the attempt is allowed: a database problem must not be turned
// into "too many attempts" (the sign-in itself needs the same database and fails on its own).
export async function countAttempt(scope: LimitedAction, request: Request, accountEmail?: string): Promise<Attempt> {
  const entityId = hash(`address:${visitorAddress(request)}`);
  const account = accountEmail ? hash(`account:${accountEmail.trim().toLowerCase()}`) : null;
  const recent = () => prisma.auditLog.findMany({ where: { entity: scope, entityId, action: ACTION, createdAt: { gte: new Date(Date.now() - WINDOW_MS) } }, select: { id: true, metadata: true }, take: LIMITS[scope].address + 50 });
  const succeeded = async () => {
    try {
      const mine = (await recent()).filter((row) => (row.metadata as { account?: string } | null)?.account === account);
      if (mine.length) await prisma.auditLog.deleteMany({ where: { action: ACTION, id: { in: mine.map((row) => row.id) } } });
    } catch { /* the rows expire on their own */ }
  };
  try {
    // Already over the limit: refused without writing, so an attack cannot fill the table.
    if (over(scope, await recent(), account, 0)) return { blocked: true, succeeded };
    await prisma.auditLog.create({ data: { action: ACTION, entity: scope, entityId, metadata: account ? { account } : undefined } });
    // Counted again with this attempt included: requests sent at the same moment see each other.
    return { blocked: over(scope, await recent(), account, 1), succeeded };
  } catch (reason) {
    console.error("[attempt-limit] attempts could not be counted", { scope, message: reason instanceof Error ? reason.message.slice(0, 200) : "unknown" });
    return { blocked: false, succeeded };
  }
}

export function tooManyAttempts(message: string) {
  return NextResponse.json({ error: message }, { status: 429, headers: { "Retry-After": String(WINDOW_MS / 1000) } });
}

// Removes attempts older than a day. Only rows written by this file are touched.
export async function clearOldAttempts(now = Date.now()) {
  return (await prisma.auditLog.deleteMany({ where: { action: ACTION, entity: { in: Object.keys(LIMITS) }, createdAt: { lt: new Date(now - KEEP_MS) } } })).count;
}
