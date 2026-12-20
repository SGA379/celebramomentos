// Access and abuse protection: every admin route refuses visitors, sign-in attempts are limited, accounts only
// see their own messages, and signing in never leads to another site. Real routes; the database is an in-memory stub.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-secret-test-secret-test-secret-123";
const { store, fake } = vi.hoisted(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
  type Row = Record<string, any>;
  const store = { cookies: {} as Record<string, string>, audit: [] as Row[], admins: [] as Row[], customers: [] as Row[], messages: [] as Row[], touched: [] as string[], auditBroken: false, nextId: 1 };
  const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, want]) => {
    if (key === "OR") return (want as Row[]).some((part) => matches(row, part));
    if (want && typeof want === "object" && !(want instanceof Date)) return (want.in ? want.in.includes(row[key]) : true) && (want.gte ? row[key] >= want.gte : true) && (want.lt ? row[key] < want.lt : true);
    return row[key] === want;
  });
  // Only the columns asked for, as the database answers.
  const pick = (row: Row | undefined, select?: Row) => (!row ? null : select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row);
  const table = (rows: () => Row[], save: (rows: Row[]) => void) => ({
    findUnique: async ({ where, select }: Row) => pick(rows().find((row) => matches(row, where)), select),
    findFirst: async ({ where, select }: Row) => pick(rows().find((row) => matches(row, where)), select),
    findMany: async ({ where = {} }: Row) => rows().filter((row) => matches(row, where)),
    create: async ({ data }: Row) => { const row = { id: `row-${store.nextId++}`, createdAt: new Date(), ...data }; save([...rows(), row]); return row; },
    update: async ({ where, data }: Row) => { const row = rows().find((item) => matches(item, where))!; Object.assign(row, data); return row; },
    deleteMany: async ({ where }: Row) => { const keep = rows().filter((row) => !matches(row, where)); const count = rows().length - keep.length; save(keep); return { count }; },
  });
  const audit = table(() => { if (store.auditBroken) throw new Error("database unavailable"); return store.audit; }, (rows) => { store.audit = rows; });
  const known: Row = { auditLog: audit, adminUser: table(() => store.admins, (rows) => { store.admins = rows; }), customer: table(() => store.customers, (rows) => { store.customers = rows; }), contactMessage: table(() => store.messages, (rows) => { store.messages = rows; }) };
  // Any other table: reaching it is recorded, so a route that works before checking the session is caught.
  const fake = new Proxy(known, { get: (target, name: string) => target[name] ?? new Proxy({}, { get: (_inner, method) => { store.touched.push(`${name}.${String(method)}`); return async () => null; } }) });
  return { store, fake };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: fake }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (store.cookies[name] ? { name, value: store.cookies[name] } : undefined) }) }));

import { ADMIN_COOKIE, CUSTOMER_COOKIE, createAdminSession, createCustomerSession } from "@/lib/server/auth";
import { clearOldAttempts } from "@/lib/server/attempt-limit";
import { safeReturnTo } from "@/lib/safe-return";
import { middleware } from "@/middleware";
import { POST as adminLogin } from "@/app/api/admin/login/route";
import { POST as customerLogin } from "@/app/api/auth/login/route";
import { POST as register } from "@/app/api/auth/register/route";
import { PATCH as updateMe } from "@/app/api/auth/me/route";
import { GET as myMessages, POST as sendMessage } from "@/app/api/contact/route";

const post = (path: string, body: unknown, address = "203.0.113.5", method = "POST") => new NextRequest(`http://localhost${path}`, { method, headers: { "Content-Type": "application/json", "x-forwarded-for": address }, body: JSON.stringify(body) });
const hash = bcrypt.hashSync("correct horse battery", 4);

beforeEach(() => {
  Object.assign(store, { cookies: {}, audit: [], messages: [], touched: [], auditBroken: false });
  store.admins = [{ id: "a1", email: "owner@shop.test", name: "Owner", passwordHash: hash, active: true, authVersion: 1, mustChangePassword: false }];
  store.customers = [{ id: "c1", email: "ana@example.org", name: "Ana", phone: null, passwordHash: hash, createdAt: new Date() }];
});

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name === "route.ts" ? [join(dir, entry.name)] : []));
const adminRoutes = files(join(process.cwd(), "app/api/admin")).filter((file) => !/\/admin\/(login|logout)\/route\.ts$/.test(file));
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

describe("every admin route", () => {
  it("finds the admin routes", () => expect(adminRoutes.length).toBeGreaterThan(15));

  it.each(adminRoutes.map((file) => [file.split("/app/api/")[1], file]))("%s refuses a visitor, a customer and a guest before doing anything", async (_name, file) => {
    const route = await import(/* @vite-ignore */ file) as Record<string, (request: NextRequest, context: unknown) => Promise<Response>>;
    const methods = METHODS.filter((method) => typeof route[method] === "function");
    expect(methods.length).toBeGreaterThan(0);
    const customer = await createCustomerSession("c1");
    const guest = await new SignJWT({ typ: "guest", orders: [] }).setProtectedHeader({ alg: "HS256" }).setSubject("a1").setExpirationTime("1h").sign(new TextEncoder().encode(SECRET));
    for (const token of [undefined, customer, guest, "not-a-token"]) {
      store.cookies = token ? { [ADMIN_COOKIE]: token, [CUSTOMER_COOKIE]: token } : {};
      for (const method of methods) {
        const response = await route[method](new NextRequest("http://localhost/api/admin/x?id=1&action=archive", { method, ...(method === "GET" ? {} : { body: "{}" }) }), { params: Promise.resolve({ id: "1" }) });
        expect(response.status, `${method} with ${token ? "a wrong session" : "no session"}`).toBe(401);
      }
    }
    expect(store.touched).toEqual([]);
  });

  it("an admin session stops working when the password changes or the account is switched off", async () => {
    const { getAdminSession } = await import("@/lib/server/auth");
    store.cookies = { [ADMIN_COOKIE]: await createAdminSession("a1", 1) };
    expect(await getAdminSession()).toMatchObject({ id: "a1" });
    expect(await getAdminSession()).not.toHaveProperty("passwordHash");
    store.admins[0].authVersion = 2;
    expect(await getAdminSession()).toBeNull();
    store.admins[0].authVersion = 1; store.admins[0].active = false;
    expect(await getAdminSession()).toBeNull();
  });

  it("the admin pages are not opened by a customer's session put in the admin cookie", async () => {
    const visit = async (token: string) => middleware(new NextRequest("http://localhost/admin/orders", { headers: { cookie: `${ADMIN_COOKIE}=${token}` } }));
    expect((await visit(await createCustomerSession("c1"))).headers.get("location")).toContain("/admin/login");
    expect((await visit(await createAdminSession("a1", 1))).headers.get("location")).toBeNull();
  });
});

describe("sign-in attempts", () => {
  const wrong = (address?: string) => adminLogin(post("/api/admin/login", { email: "owner@shop.test", password: "wrong password" }, address));
  const right = (address?: string) => adminLogin(post("/api/admin/login", { email: "OWNER@shop.test", password: "correct horse battery" }, address));

  it("after 8 wrong passwords the same visitor is refused, even with the right one; nobody else is", async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) expect((await wrong()).status).toBe(401);
    const refused = await right();
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("900");
    expect(refused.headers.get("set-cookie")).toBeNull();
    expect((await right("198.51.100.7")).status).toBe(200);
  });

  it("counts requests sent at the same moment", async () => {
    const statuses = (await Promise.all(Array.from({ length: 30 }, () => wrong()))).map((response) => response.status);
    expect(statuses.filter((status) => status === 401).length).toBeLessThanOrEqual(8);
    expect((await right()).status).toBe(429);
  });

  it("the limit ends after 15 minutes, a correct password clears the count, and an attack cannot fill the table", async () => {
    for (let attempt = 0; attempt < 12; attempt += 1) await wrong();
    expect(store.audit).toHaveLength(8);
    for (const row of store.audit) row.createdAt = new Date(Date.now() - 16 * 60_000);
    expect((await wrong()).status).toBe(401);
    expect((await right()).status).toBe(200);
    expect(store.audit.filter((row) => row.createdAt > new Date(Date.now() - 60_000))).toHaveLength(0);
  });

  it("stores neither the address nor the e-mail, and removes only its own rows after a day", async () => {
    await wrong();
    expect(JSON.stringify(store.audit)).not.toMatch(/203\.0\.113\.5|owner@shop\.test/);
    store.audit[0].createdAt = new Date(Date.now() - 25 * 60 * 60_000);
    store.audit.push({ id: "kept", action: "DELETE", entity: "Order", createdAt: new Date(0) });
    expect(await clearOldAttempts()).toBe(1);
    expect(store.audit.map((row) => row.id)).toEqual(["kept"]);
  });

  it("a customer is limited the same way, and an unknown e-mail gets the same answer as a wrong password", async () => {
    const attempt = (email: string, password = "wrong password") => customerLogin(post("/api/auth/login", { email, password }));
    const known = await attempt("ana@example.org"); const unknown = await attempt("nobody@example.org");
    expect([known.status, unknown.status]).toEqual([401, 401]);
    expect(await known.json()).toEqual(await unknown.json());
    for (let index = 0; index < 9; index += 1) await attempt("ana@example.org");
    expect((await attempt("ana@example.org", "correct horse battery")).status).toBe(429);
  });

  it("a problem counting attempts never locks anyone out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    store.auditBroken = true;
    expect((await right()).status).toBe(200);
    expect((await wrong()).status).toBe(401);
  });

  it("new accounts and contact messages are limited per visitor", async () => {
    // Hashing ten real passwords takes seconds and is not what is tested here.
    const hashing = vi.spyOn(bcrypt, "hash").mockImplementation(async () => hash);
    const accounts = []; const messages = [];
    for (let index = 0; index < 11; index += 1) accounts.push((await register(post("/api/auth/register", { name: "Ana", email: `new${index}@example.org`, password: "secret-1" }))).status);
    for (let index = 0; index < 9; index += 1) messages.push((await sendMessage(post("/api/contact", { name: "Ana", email: "a@example.org", subject: "Hola a todos", message: "Un mensaje largo" }))).status);
    expect([accounts.filter((status) => status === 201).length, accounts.at(-1)]).toEqual([10, 429]);
    expect([messages.filter((status) => status === 201).length, messages.at(-1)]).toEqual([8, 429]);
    hashing.mockRestore();
  });
});

describe("a customer account", () => {
  beforeEach(async () => { store.cookies = { [CUSTOMER_COOKIE]: await createCustomerSession("c1") }; });

  it("never shows messages that only carry the same e-mail address (addresses are not verified)", async () => {
    const message = (id: string, customerId: string | null, email: string) => ({ id, customerId, name: "Ana", email, subject: "Pedido", message: "Texto del mensaje", status: "OPEN", replies: null, createdAt: new Date() });
    store.messages = [message("mine", "c1", "ana@example.org"), message("a-guest", null, "ana@example.org"), message("another", "c2", "ana@example.org")];
    expect((await (await myMessages()).json()).messages.map((item: { id: string }) => item.id)).toEqual(["mine"]);
  });

  it("needs the current password to set a new one; other details still save without it", async () => {
    const change = (body: unknown) => updateMe(post("/api/auth/me", body, undefined, "PATCH"));
    expect((await change({ password: "another-secret" })).status).toBe(400);
    expect((await change({ password: "another-secret", currentPassword: "wrong" })).status).toBe(400);
    expect(store.customers[0].passwordHash).toBe(hash);
    expect((await change({ name: "Ana María" })).status).toBe(200);
    expect((await change({ password: "another-secret", currentPassword: "correct horse battery" })).status).toBe(200);
    expect(await bcrypt.compare("another-secret", store.customers[0].passwordHash)).toBe(true);
  });

  it("no answer carries the password hash", async () => {
    const { GET } = await import("@/app/api/auth/me/route");
    const text = await (await GET()).text();
    expect(text).toContain("ana@example.org");
    expect(text).not.toContain(hash);
  });
});

describe("where signing in leads", () => {
  it.each(["/checkout", "/customize?template=template-3&size=A5", "/admin/orders#top"])("keeps %s", (path) => expect(safeReturnTo(path, "/account")).toBe(path));
  it.each([null, "", "checkout", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/\n\\evil.example", "/.//evil.example", "javascript:alert(1)"])("never leaves the site for %j", (value) => {
    const target = safeReturnTo(value, "/account");
    expect(new URL(target, "https://shop.test/account").origin).toBe("https://shop.test");
    expect(target.startsWith("//")).toBe(false);
  });
});

describe("the site's answers", () => {
  it("cannot be framed by another site and are not guessed as another file type", async () => {
    const { default: config } = await import(/* @vite-ignore */ `${process.cwd()}/next.config.mjs`) as { default: { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]>; poweredByHeader: boolean } };
    const [rule] = await config.headers();
    const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
    expect(rule.source).toBe("/:path*");
    expect(headers).toMatchObject({ "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": "nosniff" });
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'self'");
  });

  it("the build and start commands only run the framework (the removed malware had added itself there)", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    expect(scripts).not.toHaveProperty("init");
    for (const name of ["dev", "build", "start"]) expect(scripts[name]).toMatch(/^next (dev|build|start)\b[^&|;]*$/);
    // Scripts npm runs by itself on every install: only the Prisma client generator.
    for (const name of ["preinstall", "install", "prepare", "prebuild", "predev", "prestart"]) expect(scripts).not.toHaveProperty(name);
    expect(scripts.postinstall).toBe("prisma generate");
    // Code hidden behind a long run of spaces is how it was added to postcss.config.js.
    for (const file of ["postcss.config.js", "tailwind.config.ts", "next.config.mjs", "vitest.config.ts", "middleware.ts"]) expect(readFileSync(file, "utf8")).not.toMatch(/\S[ \t]{60,}\S/);
  });
});
