import { createHmac, randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";

export const ADMIN_COOKIE = "celebra_admin_session";
export const CUSTOMER_COOKIE = "celebra_customer_session";
export const CUSTOMER_SESSION_MAX_AGE = 60 * 60 * 24 * 30;

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters");
  return new TextEncoder().encode(value);
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

// Compares a password with an account's hash. Without an account (or without a password set) it still does the
// same work against a hash nobody knows the password of, so the time of the answer does not reveal which
// e-mail addresses have an account.
let noAccountHash: Promise<string> | null = null;
export async function passwordMatches(password: string, hash: string | null | undefined) {
  if (hash) return verifyPassword(password, hash);
  noAccountHash ??= hashPassword(randomUUID());
  await verifyPassword(password, await noAccountHash);
  return false;
}

export async function createAdminSession(adminId: string, authVersion: number) {
  return new SignJWT({ typ: "admin", ver: authVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(adminId)
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(secret());
}

export async function getAdminSession() {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (!payload.sub) return null;
    if (payload.typ !== "admin" || typeof payload.ver !== "number") return null;
    const admin = await prisma.adminUser.findFirst({ where: { id: payload.sub, active: true }, select: { id: true, email: true, name: true, authVersion: true, mustChangePassword: true, createdAt: true, updatedAt: true } });
    if (!admin || admin.authVersion !== payload.ver) return null;
    const { authVersion: _authVersion, ...profile } = admin;
    return profile;
  } catch {
    return null;
  }
}

export async function requireAdmin(_roles?: string[]) {
  const admin = await getAdminSession();
  if (!admin) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), admin: null };
  }
  return { error: null, admin };
}

export function setAdminCookie(response: NextResponse, token: string) {
  response.cookies.set(ADMIN_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 8 });
}

export function clearAdminCookie(response: NextResponse) {
  response.cookies.set(ADMIN_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

// Identifies a password without revealing anything about it: it changes whenever the password is set again
// (the stored hash has a new salt every time). Sessions and reset links carry it, so both stop working then.
export function passwordMark(passwordHash: string | null | undefined) {
  return createHmac("sha256", secret()).update(`password:${passwordHash ?? ""}`).digest("hex").slice(0, 24);
}

export async function createCustomerSession(customerId: string, passwordHash?: string | null) {
  return new SignJWT({ typ: "customer", ...(passwordHash ? { pwd: passwordMark(passwordHash) } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(customerId)
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(secret());
}

export async function getCustomerSession() {
  const token = (await cookies()).get(CUSTOMER_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (!payload.sub || payload.typ !== "customer") return null;
    const customer = await prisma.customer.findUnique({ where: { id: payload.sub }, select: { id: true, email: true, name: true, phone: true, createdAt: true, passwordHash: true } });
    // The password was changed after this session started: it ends, on every device. Sessions from before
    // sessions carried the mark (up to 30 days old) are still accepted, so nobody is signed out by an update.
    if (customer && typeof payload.pwd === "string" && payload.pwd !== passwordMark(customer.passwordHash)) return null;
    return customer;
  } catch {
    return null;
  }
}

export async function requireCustomer() {
  const customer = await getCustomerSession();
  if (!customer) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), customer: null };
  }
  return { error: null, customer };
}

export function setCustomerCookie(response: NextResponse, token: string) {
  response.cookies.set(CUSTOMER_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: CUSTOMER_SESSION_MAX_AGE });
}

export function clearCustomerCookie(response: NextResponse) {
  response.cookies.set(CUSTOMER_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

// Guest checkout: a signed, HttpOnly session for a visitor who buys without an account. It holds a random
// guest id (the owner of the photos they upload) and the ids of the orders this browser created, so only
// this browser can confirm those payments and see their confirmation. Nothing else is stored in it, and it
// gives no access to accounts, carts or any other order. Order ids are never guessable order numbers.
export const GUEST_COOKIE = "celebra_guest_session";
export const GUEST_SESSION_MAX_AGE = 60 * 60 * 24 * 7;
// The most recent orders kept in the session; older ones are dropped.
export const GUEST_SESSION_MAX_ORDERS = 20;

export type GuestSession = { id: string; orderIds: string[] };

export async function createGuestSession(session: GuestSession) {
  return new SignJWT({ typ: "guest", orders: session.orderIds.slice(-GUEST_SESSION_MAX_ORDERS) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(session.id)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secret());
}

export async function readGuestSession(token: string | undefined | null): Promise<GuestSession | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (payload.typ !== "guest" || !payload.sub) return null;
    const orders = Array.isArray(payload.orders) ? payload.orders.filter((value): value is string => typeof value === "string") : [];
    return { id: payload.sub, orderIds: orders.slice(-GUEST_SESSION_MAX_ORDERS) };
  } catch {
    return null;
  }
}

export async function getGuestSession() {
  return readGuestSession((await cookies()).get(GUEST_COOKIE)?.value);
}

export async function setGuestCookie(response: NextResponse, session: GuestSession) {
  response.cookies.set(GUEST_COOKIE, await createGuestSession(session), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: GUEST_SESSION_MAX_AGE });
}

// Adds an order the guest just created to their session (the response carries the updated cookie).
export async function rememberGuestOrder(response: NextResponse, guest: GuestSession, orderId: string) {
  await setGuestCookie(response, { id: guest.id, orderIds: [...guest.orderIds.filter((id) => id !== orderId), orderId] });
}

// Who is checking out: a signed-in customer (their account) or a guest (their guest session). Either may be null.
export async function getCheckoutBuyer() {
  const [customer, guest] = await Promise.all([getCustomerSession(), getGuestSession()]);
  return { customer, guest };
}

// An order can be confirmed or viewed by the account it belongs to, or, for an order placed without an
// account, by the guest session that created it. Nobody else.
export function canAccessOrder(order: { id: string; customerId: string | null }, buyer: { customer: { id: string } | null; guest: GuestSession | null }) {
  if (order.customerId) return buyer.customer?.id === order.customerId;
  return Boolean(buyer.guest?.orderIds.includes(order.id));
}
