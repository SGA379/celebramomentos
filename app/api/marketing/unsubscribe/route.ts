import { NextRequest, NextResponse } from "next/server";
import { handleApiError, jsonError } from "@/lib/server/http";
import { withdrawMarketingConsent } from "@/lib/server/marketing";
import { prisma } from "@/lib/server/prisma";

export const dynamic = "force-dynamic";

// The unsubscribe link of a promotional email carries a secret token (MarketingConsent.unsubscribeToken).
const TOKEN = /^[a-f0-9]{48}$/;

const tokenFrom = async (request: NextRequest) => {
  const fromQuery = request.nextUrl.searchParams.get("token");
  if (fromQuery) return fromQuery;
  // A JSON body from the page, or the form body of a mail client's one-click unsubscribe (RFC 8058).
  const body = await request.json().catch(() => null) as { token?: unknown } | null;
  return typeof body?.token === "string" ? body.token : "";
};

// Whether this link is still subscribed (the page shows it before asking). The address is never returned.
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") || "";
  if (!TOKEN.test(token)) return jsonError("This unsubscribe link is not valid.", 404);
  try {
    const row = await prisma.marketingConsent.findUnique({ where: { unsubscribeToken: token }, select: { status: true } });
    if (!row) return jsonError("This unsubscribe link is not valid.", 404);
    return NextResponse.json({ subscribed: row.status === "SUBSCRIBED" });
  } catch (reason) {
    return handleApiError(reason);
  }
}

// Unsubscribes. A GET never changes anything (mail scanners open links), so the page asks first.
export async function POST(request: NextRequest) {
  const token = await tokenFrom(request);
  if (!TOKEN.test(token)) return jsonError("This unsubscribe link is not valid.", 404);
  try {
    const result = await withdrawMarketingConsent({ token }, "unsubscribe-link");
    if (!result.found) return jsonError("This unsubscribe link is not valid.", 404);
    return NextResponse.json({ ok: true, subscribed: false });
  } catch (reason) {
    return handleApiError(reason);
  }
}
