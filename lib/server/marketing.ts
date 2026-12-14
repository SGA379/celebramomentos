// Promotional-email consent. A customer is only ever on the marketing list because they ticked the box
// themselves (checkout or their account); buying never subscribes anyone. The current choice is one row per
// email address (MarketingConsent) and every change is kept (MarketingConsentEvent). Only addresses whose
// choice is SUBSCRIBED are eligible for a campaign export, and every exported address carries its own
// unsubscribe link.
import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { MARKETING_STATEMENT } from "@/lib/marketing-text";
import { prisma } from "./prisma";
import { siteUrl } from "./site-url";

type Db = Prisma.TransactionClient | typeof prisma;

export { MARKETING_STATEMENT };

export type MarketingSource = "checkout" | "account" | "unsubscribe-link";

export const normalizeMarketingEmail = (email: string) => email.trim().toLowerCase();
const newToken = () => randomBytes(24).toString("hex");

// The customer agrees to promotional emails (an explicit, unticked-by-default choice). Starts or renews the
// subscription, keeps the same unsubscribe link, and records the event. Doing it again while already
// subscribed changes nothing and adds no event.
export async function recordMarketingConsent(input: { email: string; name?: string | null; source: Exclude<MarketingSource, "unsubscribe-link">; orderNumber?: string | null }, db: Db = prisma) {
  const email = normalizeMarketingEmail(input.email);
  const name = input.name?.trim() || null;
  const existing = await db.marketingConsent.findUnique({ where: { email }, select: { id: true, status: true, name: true } });
  if (existing?.status === "SUBSCRIBED") {
    if (name && !existing.name) await db.marketingConsent.update({ where: { id: existing.id }, data: { name } });
    return { changed: false };
  }
  const now = new Date();
  const event = { action: "SUBSCRIBED" as const, source: input.source, statement: MARKETING_STATEMENT, orderNumber: input.orderNumber ?? null };
  if (existing) {
    await db.marketingConsent.update({ where: { id: existing.id }, data: { status: "SUBSCRIBED", consentedAt: now, unsubscribedAt: null, ...(name ? { name } : {}), events: { create: event } } });
  } else {
    await db.marketingConsent.create({ data: { email, name, status: "SUBSCRIBED", unsubscribeToken: newToken(), consentedAt: now, events: { create: event } } });
  }
  return { changed: true };
}

// The customer withdraws consent. Returns false when there was nothing to withdraw.
export async function withdrawMarketingConsent(where: { email: string } | { token: string }, source: MarketingSource, db: Db = prisma) {
  const row = await db.marketingConsent.findUnique({ where: "token" in where ? { unsubscribeToken: where.token } : { email: normalizeMarketingEmail(where.email) }, select: { id: true, status: true } });
  if (!row) return { found: false, changed: false };
  if (row.status === "UNSUBSCRIBED") return { found: true, changed: false };
  await db.marketingConsent.update({ where: { id: row.id }, data: { status: "UNSUBSCRIBED", unsubscribedAt: new Date(), events: { create: { action: "UNSUBSCRIBED", source } } } });
  return { found: true, changed: true };
}

export async function marketingStatusFor(email: string, db: Db = prisma) {
  const row = await db.marketingConsent.findUnique({ where: { email: normalizeMarketingEmail(email) }, select: { status: true, consentedAt: true, unsubscribedAt: true } });
  return row ?? null;
}

export const unsubscribeUrl = (token: string, origin?: string | null) => `${siteUrl(origin)}/unsubscribe?token=${encodeURIComponent(token)}`;

// ── CSV ─────────────────────────────────────────────────────────────────────

// A spreadsheet runs a cell that starts with = + - @ (or a tab / carriage return) as a formula: a customer's
// name must not be able to do that, so such a cell is made plain text.
export function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: unknown[][]) {
  // BOM so Excel opens the accents correctly.
  return "﻿" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
