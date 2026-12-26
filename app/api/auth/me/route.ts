import { NextRequest, NextResponse } from "next/server";
import { createCustomerSession, hashPassword, requireCustomer, setCustomerCookie, verifyPassword } from "@/lib/server/auth";
import { publicCustomer } from "@/lib/server/cart";
import { handleApiError, jsonError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";
import { customerProfileSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  const { error, customer } = await requireCustomer();
  if (error) return NextResponse.json({ user: null });
  return NextResponse.json({ user: publicCustomer(customer) });
}

export async function PATCH(request: NextRequest) {
  const { error, customer } = await requireCustomer();
  if (error) return error;
  try {
    const input = customerProfileSchema.parse(await request.json());
    const email = input.email?.trim().toLowerCase();
    // A new password or email needs the current password, so an account left open on a shared device cannot be
    // taken over (whoever controls the email can set a new password: app/api/auth/password/route.ts).
    const sensitive = Boolean(input.password) || Boolean(email && email !== customer.email);
    if (sensitive && customer.passwordHash && !(input.currentPassword && await verifyPassword(input.currentPassword, customer.passwordHash))) {
      return jsonError("La contraseña actual no es correcta.", 400);
    }
    if (email && email !== customer.email) {
      const taken = await prisma.customer.findUnique({ where: { email }, select: { id: true } });
      if (taken) return jsonError("Ya existe una cuenta con ese email.", 409);
    }
    const passwordHash = input.password ? await hashPassword(input.password) : null;
    const updated = await prisma.customer.update({
      where: { id: customer.id },
      data: {
        ...(input.name ? { name: input.name.trim() } : {}),
        ...(email ? { email } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(passwordHash ? { passwordHash } : {}),
      },
      select: { id: true, name: true, email: true, phone: true, createdAt: true },
    });
    const response = NextResponse.json({ user: publicCustomer(updated) });
    // A new password ends every session of the account; this one, which knew the old password, goes on.
    if (passwordHash) setCustomerCookie(response, await createCustomerSession(customer.id, passwordHash));
    return response;
  } catch (reason) {
    return handleApiError(reason);
  }
}
