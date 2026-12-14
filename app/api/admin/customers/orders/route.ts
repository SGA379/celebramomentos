import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { ordersOfPerson } from "@/lib/server/customer-directory";
import { handleApiError, jsonError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

// The order history of one customer (guest or registered), found by email address.
export async function GET(request: NextRequest) {
  const { error } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  const email = (request.nextUrl.searchParams.get("email") || "").trim();
  if (!email || email.length > 160) return jsonError("An email address is required");
  try {
    return NextResponse.json({ orders: await ordersOfPerson(email) });
  } catch (reason) {
    return handleApiError(reason);
  }
}
