import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { eligibleForMarketing } from "@/lib/server/customer-directory";
import { handleApiError } from "@/lib/server/http";
import { toCsv, unsubscribeUrl } from "@/lib/server/marketing";
import { prisma } from "@/lib/server/prisma";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  // Narrow the export to these addresses (the ticked rows). Without it, every eligible match is exported.
  emails: z.array(z.string().max(160)).max(5000).optional(),
  search: z.string().max(100).optional(),
  type: z.enum(["all", "guest", "registered"]).optional(),
});

// The CSV of customers who may be sent promotional email: ONLY those whose current choice is "subscribed",
// whatever the filters or the selection say. Each row carries that person's own unsubscribe link, to be
// included in the campaign. Owners and admins only (it is a list of personal data), and the export is logged.
export async function POST(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  try {
    const input = bodySchema.parse(await request.json().catch(() => ({})));
    const people = await eligibleForMarketing({ search: input.search, type: input.type }, input.emails);
    const origin = request.nextUrl.origin;
    const csv = toCsv(
      ["email", "name", "customer_type", "total_orders", "total_spent_eur", "last_order_date", "consent_date", "unsubscribe_url"],
      people.map((person) => [person.email, person.name, person.type === "GUEST" ? "Guest" : "Registered", person.orders, (person.spentCents / 100).toFixed(2), person.lastOrderAt?.slice(0, 10) ?? "", person.consentedAt?.slice(0, 10) ?? "", person.unsubscribeToken ? unsubscribeUrl(person.unsubscribeToken, origin) : ""]),
    );
    await prisma.auditLog.create({ data: { adminUserId: admin!.id.startsWith("local") ? null : admin!.id, action: "EXPORT", entity: "MarketingContacts", entityId: null, metadata: { count: people.length, selected: input.emails ? input.emails.length : null } } }).catch(() => undefined);
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="marketing-contacts-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store", "X-Exported-Count": String(people.length) } });
  } catch (reason) {
    return handleApiError(reason);
  }
}
