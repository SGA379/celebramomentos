import { NextRequest, NextResponse } from "next/server";
import { createCustomerSession, passwordMatches, setCustomerCookie } from "@/lib/server/auth";
import { countAttempt, tooManyAttempts } from "@/lib/server/attempt-limit";
import { publicCustomer } from "@/lib/server/cart";
import { handleApiError, jsonError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";
import { customerLoginSchema } from "@/lib/server/validation";

export async function POST(request: NextRequest) {
  try {
    const input = customerLoginSchema.parse(await request.json());
    const attempt = await countAttempt("customer-sign-in", request, input.email);
    if (attempt.blocked) return tooManyAttempts("Demasiados intentos. Espera 15 minutos y vuelve a probar.");
    const customer = await prisma.customer.findUnique({ where: { email: input.email.trim().toLowerCase() } });
    const correct = await passwordMatches(input.password, customer?.passwordHash);
    if (!customer || !correct) {
      return jsonError("Email o contraseña incorrectos.", 401);
    }
    await attempt.succeeded();
    const response = NextResponse.json({ user: publicCustomer(customer) });
    setCustomerCookie(response, await createCustomerSession(customer.id, customer.passwordHash));
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
