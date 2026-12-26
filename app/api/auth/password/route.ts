import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { createCustomerSession, setCustomerCookie } from "@/lib/server/auth";
import { countAttempt, tooManyAttempts } from "@/lib/server/attempt-limit";
import { handleApiError, jsonError } from "@/lib/server/http";
import { smtpConfig } from "@/lib/server/order-email";
import { resetPassword, sendPasswordReset } from "@/lib/server/password-reset";
import { passwordResetRequestSchema, passwordResetSchema } from "@/lib/server/validation";

export const runtime = "nodejs";

const TOO_MANY = "Demasiados intentos. Espera 15 minutos y vuelve a probar.";

// POST: a visitor asks for a link to choose a new password (lib/server/password-reset.ts). The answer is the same,
// and takes the same time, whether or not the address has an account.
export async function POST(request: NextRequest) {
  try {
    const { email } = passwordResetRequestSchema.parse(await request.json());
    if (!smtpConfig()) return jsonError("Ahora no podemos enviar el email. Escríbenos desde la página de contacto y te ayudamos.", 503);
    if ((await countAttempt("password-reset", request, email)).blocked) return tooManyAttempts(TOO_MANY);
    waitUntil(sendPasswordReset(email).catch((reason) => console.error("Password reset email could not be prepared", { reason: reason instanceof Error ? reason.message.slice(0, 200) : "unknown" })));
    return NextResponse.json({ ok: true });
  } catch (reason) {
    return handleApiError(reason);
  }
}

// PUT: the link's token and the new password. Signs the customer in; every other session of the account ends.
export async function PUT(request: NextRequest) {
  try {
    const { token, password } = passwordResetSchema.parse(await request.json());
    if ((await countAttempt("password-reset", request)).blocked) return tooManyAttempts(TOO_MANY);
    const customer = await resetPassword(token, password);
    if (!customer) return jsonError("Este enlace ha caducado o ya se ha usado. Pide uno nuevo.", 400);
    const response = NextResponse.json({ ok: true });
    setCustomerCookie(response, await createCustomerSession(customer.id, customer.passwordHash));
    return response;
  } catch (reason) {
    return handleApiError(reason);
  }
}
