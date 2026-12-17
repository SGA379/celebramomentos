// Admin → Customers: everyone who has bought (as a guest or with an account) and every registered account,
// one row per person, with their order totals and their promotional-email choice.
//
// A person is identified by email address (lower case): a guest who later registers with the same address
// is one row, not two. Orders count once they are paid (PAID, PROCESSING, SHIPPED, DELIVERED): pending,
// cancelled and refunded orders are not purchases. "Total spent" is what was charged (items, delivery and
// island charges, minus discounts).
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export const PAID_ORDER_STATUSES = ["PAID", "PROCESSING", "SHIPPED", "DELIVERED"] as const;

export type DirectoryFilters = {
  search?: string;
  type?: "all" | "guest" | "registered";
  consent?: "all" | "subscribed" | "unsubscribed" | "none";
  page?: number;
  pageSize?: number;
};

export type DirectoryRow = {
  email: string;
  name: string;
  type: "GUEST" | "REGISTERED";
  customerId: string | null;
  orders: number;
  spentCents: number;
  lastOrderAt: string | null;
  joinedAt: string | null;
  // null: never asked / never agreed.
  consent: "SUBSCRIBED" | "UNSUBSCRIBED" | null;
  consentedAt: string | null;
  unsubscribedAt: string | null;
  unsubscribeToken: string | null;
};

type RawRow = Omit<DirectoryRow, "lastOrderAt" | "joinedAt" | "consentedAt" | "unsubscribedAt" | "orders" | "spentCents"> & {
  orders: number | bigint; spentCents: number | bigint; lastOrderAt: Date | null; joinedAt: Date | null; consentedAt: Date | null; unsubscribedAt: Date | null;
};

export const DIRECTORY_PAGE_SIZE = 25;
export const DIRECTORY_MAX_PAGE_SIZE = 100;

// A search term is matched as plain text: LIKE wildcards in it are escaped.
export const likePattern = (term: string) => `%${term.trim().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

// The people and their figures. Every value that comes from a request is a bound parameter.
const DIRECTORY = Prisma.sql`
  WITH stats AS (
    SELECT lower(coalesce(c.email, o.email)) AS email,
           count(*)::int AS orders,
           coalesce(sum(o."totalCents"), 0)::int AS "spentCents",
           max(o."createdAt") AS "lastOrderAt",
           (array_agg(o."shippingAddress"->>'name' ORDER BY o."createdAt" DESC))[1] AS "buyerName"
    FROM "Order" o
    LEFT JOIN "Customer" c ON c.id = o."customerId"
    WHERE o.status::text IN ('PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED')
    GROUP BY 1
  ),
  reg AS (SELECT lower(email) AS email, id, name, "createdAt" FROM "Customer"),
  people AS (
    SELECT coalesce(r.email, s.email) AS email,
           r.id AS "customerId",
           coalesce(nullif(r.name, ''), nullif(s."buyerName", ''), '') AS name,
           CASE WHEN r.id IS NULL THEN 'GUEST' ELSE 'REGISTERED' END AS type,
           coalesce(s.orders, 0) AS orders,
           coalesce(s."spentCents", 0) AS "spentCents",
           s."lastOrderAt" AS "lastOrderAt",
           r."createdAt" AS "joinedAt"
    FROM reg r FULL OUTER JOIN stats s ON s.email = r.email
  ),
  directory AS (
    SELECT p.*, m.status::text AS consent, m."consentedAt", m."unsubscribedAt", m."unsubscribeToken"
    FROM people p LEFT JOIN "MarketingConsent" m ON m.email = p.email
  )`;

export function directoryWhere(filters: DirectoryFilters) {
  const conditions: Prisma.Sql[] = [];
  const search = filters.search?.trim();
  if (search) {
    const pattern = likePattern(search);
    conditions.push(Prisma.sql`(email ILIKE ${pattern} OR name ILIKE ${pattern})`);
  }
  if (filters.type === "guest") conditions.push(Prisma.sql`type = 'GUEST'`);
  if (filters.type === "registered") conditions.push(Prisma.sql`type = 'REGISTERED'`);
  if (filters.consent === "subscribed") conditions.push(Prisma.sql`consent = 'SUBSCRIBED'`);
  if (filters.consent === "unsubscribed") conditions.push(Prisma.sql`consent = 'UNSUBSCRIBED'`);
  if (filters.consent === "none") conditions.push(Prisma.sql`consent IS NULL`);
  return conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}` : Prisma.empty;
}

const ORDER = Prisma.sql`ORDER BY "lastOrderAt" DESC NULLS LAST, "joinedAt" DESC NULLS LAST, email ASC`;

export const directoryPageQuery = (filters: DirectoryFilters, limit: number, offset: number) =>
  Prisma.sql`${DIRECTORY} SELECT * FROM directory ${directoryWhere(filters)} ${ORDER} LIMIT ${limit} OFFSET ${offset}`;
export const directoryCountQuery = (filters: DirectoryFilters) => Prisma.sql`${DIRECTORY} SELECT count(*)::int AS total FROM directory ${directoryWhere(filters)}`;
export const directorySummaryQuery = Prisma.sql`${DIRECTORY} SELECT count(*)::int AS total, (count(*) FILTER (WHERE type = 'GUEST'))::int AS guests, (count(*) FILTER (WHERE type = 'REGISTERED'))::int AS registered, (count(*) FILTER (WHERE consent = 'SUBSCRIBED'))::int AS subscribed FROM directory`;
// Every person that matches, for an export (the caller keeps only the eligible ones).
export const directoryAllQuery = (filters: DirectoryFilters) => Prisma.sql`${DIRECTORY} SELECT * FROM directory ${directoryWhere(filters)} ${ORDER}`;

export function toRow(row: RawRow): DirectoryRow {
  return {
    email: row.email,
    name: row.name,
    type: row.type,
    customerId: row.customerId,
    orders: Number(row.orders),
    spentCents: Number(row.spentCents),
    lastOrderAt: row.lastOrderAt ? row.lastOrderAt.toISOString() : null,
    joinedAt: row.joinedAt ? row.joinedAt.toISOString() : null,
    consent: row.consent,
    consentedAt: row.consentedAt ? row.consentedAt.toISOString() : null,
    unsubscribedAt: row.unsubscribedAt ? row.unsubscribedAt.toISOString() : null,
    unsubscribeToken: row.unsubscribeToken,
  };
}

export const clampPage = (value: unknown) => { const page = Number(value); return Number.isInteger(page) && page >= 1 ? Math.min(page, 100000) : 1; };
export const clampPageSize = (value: unknown) => { const size = Number(value); return Number.isInteger(size) && size >= 1 ? Math.min(size, DIRECTORY_MAX_PAGE_SIZE) : DIRECTORY_PAGE_SIZE; };

export async function listDirectory(filters: DirectoryFilters) {
  const page = clampPage(filters.page);
  const pageSize = clampPageSize(filters.pageSize);
  const [rows, count, summary] = await Promise.all([
    prisma.$queryRaw<RawRow[]>(directoryPageQuery(filters, pageSize, (page - 1) * pageSize)),
    prisma.$queryRaw<{ total: number }[]>(directoryCountQuery(filters)),
    prisma.$queryRaw<{ total: number; guests: number; registered: number; subscribed: number }[]>(directorySummaryQuery),
  ]);
  const total = Number(count[0]?.total ?? 0);
  return { customers: rows.map(toRow), total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), summary: summary[0] ?? { total: 0, guests: 0, registered: 0, subscribed: 0 } };
}

// Who may be written to: only people whose current choice is "subscribed". `emails` narrows it to a selection.
export async function eligibleForMarketing(filters: DirectoryFilters, emails?: string[]) {
  const rows = (await prisma.$queryRaw<RawRow[]>(directoryAllQuery({ ...filters, consent: "subscribed" }))).map(toRow);
  const wanted = emails ? new Set(emails.map((email) => email.trim().toLowerCase())) : null;
  return rows.filter((row) => row.consent === "SUBSCRIBED" && (!wanted || wanted.has(row.email)));
}

// One person's orders (all statuses, newest first), found by their address, whether they bought as a guest
// or signed in.
export async function ordersOfPerson(email: string) {
  const address = email.trim().toLowerCase();
  const orders = await prisma.order.findMany({
    where: { OR: [{ email: { equals: address, mode: "insensitive" } }, { customer: { email: { equals: address, mode: "insensitive" } } }] },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, number: true, status: true, totalCents: true, createdAt: true, items: { select: { name: true, quantity: true } } },
  });
  return orders.map((order) => ({ id: order.id, number: order.number, status: order.status, totalCents: order.totalCents, createdAt: order.createdAt.toISOString(), items: order.items.map((item) => `${item.name}${item.quantity > 1 ? ` × ${item.quantity}` : ""}`) }));
}
