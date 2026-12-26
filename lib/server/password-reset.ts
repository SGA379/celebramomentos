// "I forgot my password" for customer accounts. The link carries a signed token (one hour) with the account and
// the mark of its current password (lib/server/auth.ts passwordMark): once a new password is set the mark no
// longer matches, so a link works once and nothing has to be stored.
import { SignJWT, jwtVerify } from "jose";
import { hashPassword, passwordMark } from "./auth";
import { buildPasswordResetEmail, sendCustomerEmail, type CustomerEmailResult } from "./customer-email";
import { emailSiteUrl } from "./order-email";
import { prisma } from "./prisma";

const key = () => {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters");
  return new TextEncoder().encode(value);
};

export async function createResetToken(customer: { id: string; passwordHash: string | null }) {
  return new SignJWT({ typ: "password-reset", pwd: passwordMark(customer.passwordHash) }).setProtectedHeader({ alg: "HS256" }).setSubject(customer.id).setIssuedAt().setExpirationTime("1h").sign(key());
}

// Emails the link to the account's own address. "no_account" is only for the log and the tests: the visitor
// always gets the same answer.
export async function sendPasswordReset(email: string): Promise<CustomerEmailResult | "no_account"> {
  const customer = await prisma.customer.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, email: true, passwordHash: true } });
  if (!customer) return "no_account";
  // After "#": browsers do not send that part to any server, and the page removes it from the address at once.
  return sendCustomerEmail(customer.email, buildPasswordResetEmail(`${emailSiteUrl()}/account/password#token=${await createResetToken(customer)}`));
}

// Sets the password. null: the link is wrong, expired or already used.
export async function resetPassword(token: string, password: string) {
  const payload = await jwtVerify(token, key()).then((result) => result.payload, () => null);
  if (!payload?.sub || payload.typ !== "password-reset") return null;
  const customer = await prisma.customer.findUnique({ where: { id: payload.sub }, select: { id: true, passwordHash: true } });
  if (!customer || payload.pwd !== passwordMark(customer.passwordHash)) return null;
  const passwordHash = await hashPassword(password);
  // Only while the password is still the one the link was made for: two uses at the same moment count once.
  const changed = await prisma.customer.updateMany({ where: { id: customer.id, passwordHash: customer.passwordHash }, data: { passwordHash } });
  return changed.count ? { id: customer.id, passwordHash } : null;
}
