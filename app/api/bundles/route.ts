import { NextResponse } from "next/server";
import { getPublicBundles } from "@/lib/server/bundles";
import { handleApiError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

// The promotional packs on sale now.
export async function GET() {
  try {
    return NextResponse.json({ bundles: await getPublicBundles() });
  } catch (reason) {
    return handleApiError(reason);
  }
}
