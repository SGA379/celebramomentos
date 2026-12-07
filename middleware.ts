import { jwtVerify } from "jose";
import { NextRequest, NextResponse } from "next/server";

const ADMIN_COOKIE = "celebra_admin_session";
const CUSTOMER_COOKIE = "celebra_customer_session";

async function validToken(token: string | undefined, type?: "customer") {
  const secret = process.env.AUTH_SECRET;
  if (!token || !secret || secret.length < 32) return false;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret));
    if (!payload.sub) return false;
    if (type === "customer") return payload.typ === "customer";
    return true;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isAdminApi = pathname.startsWith("/api/admin");
  const isAdminPage = pathname.startsWith("/admin");
  const isAdminLogin = pathname === "/admin/login" || pathname === "/api/admin/login";
  if (isAdminLogin) return NextResponse.next();
  if (isAdminApi || isAdminPage) {
    if (await validToken(request.cookies.get(ADMIN_COOKIE)?.value)) return NextResponse.next();
    if (isAdminApi) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const login = new URL("/admin/login", request.url);
    login.searchParams.set("returnTo", pathname);
    return NextResponse.redirect(login);
  }

  // The account cart and order history need a signed-in customer. The checkout pages do not: a visitor can
  // sign in or buy as a guest there, and every checkout API checks who may act on an order itself
  // (lib/server/auth.ts: the order's account, or the guest session that created it).
  const needsCustomer = pathname.startsWith("/api/cart") || pathname.startsWith("/api/orders");
  if (needsCustomer && !(await validToken(request.cookies.get(CUSTOMER_COOKIE)?.value, "customer"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.next();
}

export const config = { matcher: ["/admin/:path*", "/api/admin/:path*", "/api/cart", "/api/cart/:path*", "/api/orders", "/api/orders/:path*"] };
