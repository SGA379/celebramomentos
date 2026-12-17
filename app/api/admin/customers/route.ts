import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonError } from "@/lib/server/http";
import { clampPage, clampPageSize, listDirectory, type DirectoryFilters } from "@/lib/server/customer-directory";
import { prisma } from "@/lib/server/prisma";

export const dynamic = "force-dynamic";

const filtersFrom = (params: URLSearchParams): DirectoryFilters => {
  const type = params.get("type");
  const consent = params.get("consent");
  return {
    search: (params.get("search") || "").slice(0, 100),
    type: type === "guest" || type === "registered" ? type : "all",
    consent: consent === "subscribed" || consent === "unsubscribed" || consent === "none" ? consent : "all",
    page: clampPage(params.get("page")),
    pageSize: clampPageSize(params.get("pageSize")),
  };
};

// Customers: guests (bought without an account) and registered accounts, one row per person, with order
// totals and their promotional-email choice. Search by name or email; filter by type and consent; paged.
export async function GET(request: NextRequest) {
  const { error } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  try {
    const result = await listDirectory(filtersFrom(request.nextUrl.searchParams));
    return NextResponse.json({
      ...result,
      // The unsubscribe secret stays on the server (it is only exported, with the eligible addresses).
      customers: result.customers.map(({ unsubscribeToken: _token, ...customer }) => customer),
    });
  } catch (reason) {
    return handleApiError(reason);
  }
}

export async function DELETE(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER"]);
  if (error) return error;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return jsonError("Customer id is required");
  try {
    await prisma.customer.delete({ where: { id } });
    await prisma.auditLog.create({ data: { adminUserId: admin!.id.startsWith("local") ? null : admin!.id, action: "DELETE", entity: "Customer", entityId: id } });
    return NextResponse.json({ ok: true });
  } catch (reason) {
    return handleApiError(reason);
  }
}
