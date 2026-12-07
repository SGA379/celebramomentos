import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/server/auth";
import { cartItemFromInput, mergeCustomerCart } from "@/lib/server/cart";
import { handleApiError } from "@/lib/server/http";
import { cartSyncSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

// Called once after login when the browser still has a guest cart. The server
// owns the merge, so another customer's lines can never be included.
export async function POST(request: NextRequest) {
  const { error, customer } = await requireCustomer();
  if (error) return error;
  try {
    const input = cartSyncSchema.parse(await request.json());
    return NextResponse.json(await mergeCustomerCart(customer.id, input.items.map(cartItemFromInput)));
  } catch (reason) {
    return handleApiError(reason);
  }
}
