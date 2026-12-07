import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { getDb } from "@/database";
import { auditLogs, users } from "@/database/schema";
import {
  apiJson,
  apiOptions,
  enforceRateLimit,
  getRequestSessionUser,
  parseBoundedJson,
  verifySameOriginRequest,
} from "@/lib/api-helpers";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_HOURS,
  verifyPassword,
} from "@/lib/auth";
import {
  createServerSession,
  revokeServerSession,
} from "@/lib/session-store";
import { loginInputSchema } from "@/validation/schemas";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const user = await getRequestSessionUser();
  return apiJson(request, {
    authenticated: user !== null,
    user: user
      ? {
          userId: user.userId,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          expiresAt: user.expiresAt.toISOString(),
        }
      : null,
  });
}

export async function POST(request: NextRequest) {
  const csrfErr = verifySameOriginRequest(request);
  if (csrfErr) return csrfErr;

  const rateErr = enforceRateLimit(request, "auth_login", 15, 60_000);
  if (rateErr) return rateErr;

  const bounded = await parseBoundedJson(request, 4096);
  if (!bounded.ok) return bounded.response;

  const parsed = loginInputSchema.safeParse(bounded.data);
  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid credentials format.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  const db = getDb();
  const [userRow] = await db
    .select()
    .from(users)
    .where(eq(users.email, parsed.data.email.toLowerCase()))
    .limit(1);

  if (!userRow || !userRow.isActive) {
    return apiJson(request, { error: "Invalid email or password." }, 401);
  }

  const valid = await verifyPassword(parsed.data.password, userRow.passwordHash);
  if (!valid) {
    return apiJson(request, { error: "Invalid email or password." }, 401);
  }

  const { rawToken, expiresAt } = await createServerSession(
    userRow.id,
    request.headers.get("user-agent") ?? undefined
  );

  await db.insert(auditLogs).values({
    entityType: "USER_SESSION",
    entityId: userRow.email,
    action: "USER_LOGIN",
    actorUserId: userRow.id,
    actorRole: userRow.role,
    reason: "Authenticated session created via /api/auth.",
    previousState: null,
    newState: { role: userRow.role },
  });

  const response = apiJson(request, {
    authenticated: true,
    user: {
      userId: userRow.id,
      email: userRow.email,
      fullName: userRow.fullName,
      role: userRow.role,
      expiresAt: expiresAt.toISOString(),
    },
  });

  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_HOURS * 60 * 60,
  });

  return response;
}

export async function DELETE(request: NextRequest) {
  const csrfErr = verifySameOriginRequest(request);
  if (csrfErr) return csrfErr;

  const rateErr = enforceRateLimit(request, "auth_logout", 30, 60_000);
  if (rateErr) return rateErr;

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    await revokeServerSession(token);
  }

  const response = apiJson(request, { authenticated: false, user: null });
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
