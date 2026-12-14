import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCustomer } from "@/lib/server/auth";
import { handleApiError } from "@/lib/server/http";
import { marketingStatusFor, recordMarketingConsent, withdrawMarketingConsent } from "@/lib/server/marketing";

export const dynamic = "force-dynamic";

// A signed-in customer's own choice about promotional emails (the box on their account page).
export async function GET() {
  const { error, customer } = await requireCustomer();
  if (error) return error;
  try {
    const row = await marketingStatusFor(customer.email);
    return NextResponse.json({ subscribed: row?.status === "SUBSCRIBED" });
  } catch (reason) {
    return handleApiError(reason);
  }
}

export async function PUT(request: NextRequest) {
  const { error, customer } = await requireCustomer();
  if (error) return error;
  try {
    const { subscribed } = z.object({ subscribed: z.boolean() }).parse(await request.json());
    if (subscribed) await recordMarketingConsent({ email: customer.email, name: customer.name, source: "account" });
    else await withdrawMarketingConsent({ email: customer.email }, "account");
    return NextResponse.json({ subscribed });
  } catch (reason) {
    return handleApiError(reason);
  }
}
