// The emails a customer gets because of something they did, and what depends on them: the reply to a contact message
// (it used to be saved and never sent, so people without an account never got an answer) and the link to choose a new
// password. Real routes; the database is in memory and the mail server is a stand-in: nothing is sent.
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { store, fake, mail, background } = vi.hoisted(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  type Row = Record<string, any>;
  const store = { cookies: {} as Record<string, string>, audit: [] as Row[], customers: [] as Row[], messages: [] as Row[] };
  const fake = {
    customer: {
      findUnique: async ({ where }: Row) => { const found = store.customers.find((row) => (where.id ? row.id === where.id : row.email === where.email)); return found ? { ...found } : null; },
      update: async ({ where, data }: Row) => Object.assign(store.customers.find((row) => row.id === where.id)!, data),
      updateMany: async ({ where, data }: Row) => { const rows = store.customers.filter((row) => row.id === where.id && row.passwordHash === where.passwordHash); rows.forEach((row) => Object.assign(row, data)); return { count: rows.length }; },
    },
    contactMessage: { findUnique: async ({ where }: Row) => store.messages.find((row) => row.id === where.id) ?? null, update: async ({ where, data }: Row) => Object.assign(store.messages.find((row) => row.id === where.id)!, data) },
    auditLog: { findMany: async ({ where }: Row) => store.audit.filter((row) => row.entity === where.entity && row.entityId === where.entityId), create: async ({ data }: Row) => { store.audit.push({ id: String(store.audit.length), ...data }); return data; }, deleteMany: async () => ({ count: 0 }) },
    adminUser: { findFirst: async () => ({ id: "a1", email: "owner@shop.test", name: "Owner", authVersion: 1 }) },
  };
  return { store, fake, mail: { sent: [] as Row[], broken: false }, background: [] as Promise<unknown>[] };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: fake }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (store.cookies[name] ? { name, value: store.cookies[name] } : undefined) }) }));
vi.mock("@vercel/functions", () => ({ waitUntil: (work: Promise<unknown>) => { background.push(work); } }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async (message: Record<string, any>) => { if (mail.broken) throw new Error("connection refused for ana@example.org"); mail.sent.push(message); } }) } }));

import { ADMIN_COOKIE, CUSTOMER_COOKIE, createAdminSession, createCustomerSession, getCustomerSession } from "@/lib/server/auth";
import { PATCH as reply } from "@/app/api/admin/messages/route";
import { PATCH as updateMe } from "@/app/api/auth/me/route";
import { POST as askReset, PUT as setPassword } from "@/app/api/auth/password/route";

const request = (path: string, method: string, body: unknown) => new NextRequest(`http://localhost${path}`, { method, headers: { "x-forwarded-for": "203.0.113.5" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const hash = bcrypt.hashSync("the old one", 4);
const SMTP = { SMTP_HOST: "smtp.shop.test", SMTP_USER: "shop", SMTP_PASSWORD: "secret", SMTP_FROM: "Celebra <hola@shop.test>" };

beforeEach(() => {
  for (const [name, value] of Object.entries(SMTP)) vi.stubEnv(name, value);
  vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("ORDER_EMAIL_TEST_RECIPIENT", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mail.sent = []; mail.broken = false; background.length = 0;
  Object.assign(store, { cookies: {}, audit: [] });
  store.customers = [{ id: "c1", email: "ana@example.org", name: "Ana", phone: null, passwordHash: hash, createdAt: new Date() }];
  const message = { name: "Ana <b>", email: "ana@example.org", subject: "Mi\r\nBcc: x@evil.example", message: "¿Llega el <lunes>?", status: "OPEN", replies: null, createdAt: new Date() };
  store.messages = [{ id: "guest", customerId: null, ...message }, { id: "account", customerId: "c1", ...message }];
});

describe("answering a contact message", () => {
  const answer = async (id: string) => (await reply(request(`/api/admin/messages?id=${id}`, "PATCH", { text: "Sí, llega el lunes.\n\nUn saludo & gracias" }))).json();
  beforeEach(async () => { store.cookies = { [ADMIN_COOKIE]: await createAdminSession("a1", 1) }; });

  it("emails the reply to the person who wrote", async () => {
    const body = await answer("guest");
    expect(body).toMatchObject({ email: "sent", message: { status: "replied" } });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: "ana@example.org", from: SMTP.SMTP_FROM, subject: "Re: Mi Bcc: x@evil.example" });
    expect(mail.sent[0].text).toContain("Sí, llega el lunes.");
    expect(mail.sent[0].html).toContain("Un saludo &amp; gracias");
    // What the visitor typed is never HTML in the email.
    expect(mail.sent[0].html).toContain("¿Llega el &lt;lunes&gt;?");
    expect(mail.sent[0].html).not.toContain("<b>");
    expect(body.message.messages.at(-1)).toMatchObject({ author: "admin", emailedAt: expect.any(String) });
  });

  it("does not call a guest's message answered when the email could not be sent", async () => {
    mail.broken = true;
    expect(await answer("guest")).toMatchObject({ email: "failed", message: { status: "open", messages: [{}, { author: "admin", emailedAt: null }] } });
    // Someone with an account still finds the reply there.
    expect(await answer("account")).toMatchObject({ email: "failed", message: { status: "replied" } });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("ana@example.org");
  });

  it("never writes to customers from a development or preview site", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await answer("guest")).email).toBe("test_mode");
    vi.stubEnv("ORDER_EMAIL_TEST_RECIPIENT", "tests@shop.test");
    expect((await answer("guest")).email).toBe("sent");
    expect(mail.sent.map((message) => message.to)).toEqual(["tests@shop.test"]);
  });
});

describe("a forgotten password", () => {
  const ask = async (email: string) => { const response = await askReset(request("/api/auth/password", "POST", { email })); await Promise.all(background); return { status: response.status, body: await response.json() }; };
  const token = () => /#token=([\w.-]+)/.exec(mail.sent.at(-1)!.text)![1];
  const set = (value: string, password = "a new secret") => setPassword(request("/api/auth/password", "PUT", { token: value, password }));

  it("sends a link that sets a new password once, and signs in", async () => {
    expect(await ask(" Ana@Example.org ")).toEqual({ status: 200, body: { ok: true } });
    expect(mail.sent[0].to).toBe("ana@example.org");
    expect(mail.sent[0].text).toContain("https://www.celebra-momentos.com/account/password#token=");
    const link = token();
    const response = await set(link);
    expect(response.status).toBe(200);
    expect(await bcrypt.compare("a new secret", store.customers[0].passwordHash)).toBe(true);
    store.cookies = { [CUSTOMER_COOKIE]: response.cookies.get(CUSTOMER_COOKIE)!.value };
    expect(await getCustomerSession()).toMatchObject({ id: "c1" });
    const again = await set(link, "somebody else");
    expect(again.status).toBe(400);
    expect(await bcrypt.compare("a new secret", store.customers[0].passwordHash)).toBe(true);
  });

  it("answers the same for an address without an account, and sends nothing", async () => {
    expect(await ask("nobody@example.org")).toEqual({ status: 200, body: { ok: true } });
    expect(mail.sent).toEqual([]);
  });

  it("refuses an expired link, a changed one and other tokens of the shop", async () => {
    await ask("ana@example.org");
    const link = token();
    expect((await set(`${link.slice(0, -3)}abc`)).status).toBe(400);
    expect((await set(await createCustomerSession("c1", hash))).status).toBe(400);
    vi.useFakeTimers({ now: Date.now() + 61 * 60_000, toFake: ["Date"] });
    expect((await set(link)).status).toBe(400);
    vi.useRealTimers();
    expect(store.customers[0].passwordHash).toBe(hash);
  });

  it("is limited per visitor, and says so when email is not set up", async () => {
    const answers = [];
    for (let index = 0; index < 5; index += 1) answers.push((await ask("ana@example.org")).status);
    expect(answers).toEqual([200, 200, 200, 429, 429]);
    expect(mail.sent).toHaveLength(3);
    vi.stubEnv("SMTP_HOST", "");
    expect((await ask("ana@example.org")).status).toBe(503);
  });

  it("a request that is not JSON is the caller's mistake, not a server error", async () => {
    expect((await askReset(request("/api/auth/password", "POST", "{oops"))).status).toBe(400);
  });
});

describe("the sessions of an account", () => {
  const session = async (value: string) => { store.cookies = { [CUSTOMER_COOKIE]: value }; return getCustomerSession(); };

  it("end on every other device when the password changes", async () => {
    const elsewhere = await createCustomerSession("c1", hash);
    expect(await session(elsewhere)).toMatchObject({ id: "c1" });
    const response = await updateMe(request("/api/auth/me", "PATCH", { password: "a new secret", currentPassword: "the old one" }));
    expect(await session(elsewhere)).toBeNull();
    expect(await session(response.cookies.get(CUSTOMER_COOKIE)!.value)).toMatchObject({ id: "c1" });
  });

  it("started before sessions carried a password mark go on", async () => {
    expect(await session(await createCustomerSession("c1"))).toMatchObject({ id: "c1" });
  });

  it("the email changes only with the current password: whoever controls it can reset the password", async () => {
    store.cookies = { [CUSTOMER_COOKIE]: await createCustomerSession("c1", hash) };
    const change = (body: unknown) => updateMe(request("/api/auth/me", "PATCH", body));
    expect((await change({ email: "thief@example.org" })).status).toBe(400);
    expect(store.customers[0].email).toBe("ana@example.org");
    expect((await change({ name: "Ana María", email: "ana@example.org" })).status).toBe(200);
    expect((await change({ email: "ana.new@example.org", currentPassword: "the old one" })).status).toBe(200);
    expect(store.customers[0].email).toBe("ana.new@example.org");
  });
});
