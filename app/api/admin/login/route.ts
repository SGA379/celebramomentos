import { NextRequest, NextResponse } from "next/server";
import { createAdminSession, passwordMatches, setAdminCookie } from "@/lib/server/auth";
import { countAttempt, tooManyAttempts } from "@/lib/server/attempt-limit";
import { prisma } from "@/lib/server/prisma";
import { adminLoginSchema } from "@/lib/server/validation";
import { handleApiError, jsonError } from "@/lib/server/http";

export async function POST(request: NextRequest) {
  try {
    const input = adminLoginSchema.parse(await request.json());
    const attempt = await countAttempt("admin-sign-in", request, input.email);
    if (attempt.blocked) return tooManyAttempts("Too many sign-in attempts. Wait 15 minutes and try again.");
    const admin = await prisma.adminUser.findUnique({ where: { email: input.email.toLowerCase() } });
    const correct = await passwordMatches(input.password, admin?.passwordHash);
    if (!admin?.active || !correct) return jsonError("Invalid credentials", 401);
    await attempt.succeeded();
    const response = NextResponse.json({ admin: { id: admin.id, email: admin.email, name: admin.name }, requiresPasswordChange: admin.mustChangePassword });
    setAdminCookie(response, await createAdminSession(admin.id, admin.authVersion));
    return response;
  } catch (error) {
    const response = handleApiError(error);
    return response;
  }
}
