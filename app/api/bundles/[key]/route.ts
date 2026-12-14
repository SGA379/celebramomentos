import { NextRequest, NextResponse } from "next/server";
import { getPublicBundle } from "@/lib/server/bundles";
import { handleApiError, jsonError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

// One promotional pack that is on sale now, by its address or id (the product studios use it to show the pack).
export async function GET(_request: NextRequest, { params }: { params: { key: string } }) {
  try {
    const bundle = await getPublicBundle(params.key);
    if (!bundle) return jsonError("This pack is not available.", 404);
    return NextResponse.json({ bundle });
  } catch (reason) {
    return handleApiError(reason);
  }
}
