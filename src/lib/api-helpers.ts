import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  type AuthenticatedSessionUser,
  hasRequiredRole,
  SESSION_COOKIE_NAME,
  type UserRole,
} from "@/lib/auth";
import { inspectServerConfig } from "@/lib/env";
import { checkRateLimit } from "@/lib/rate-limit";
import { getCorsHeaders, NO_STORE_HEADERS } from "@/lib/security";
import { resolveAuthenticatedUser } from "@/lib/session-store";

export function apiJson(
  request: NextRequest,
  data: unknown,
  status = 200
): NextResponse {
  const cors = getCorsHeaders(request.headers.get("origin"));
  return NextResponse.json(data, {
    status,
    headers: { ...cors, ...NO_STORE_HEADERS },
  });
}

export function apiOptions(request: NextRequest): NextResponse {
  const cors = getCorsHeaders(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers: cors });
}

export function getClientKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const firstIp = forwarded?.split(",")[0]?.trim();
  return firstIp || "local-client";
}

export function enforceRateLimit(
  request: NextRequest,
  bucketPrefix: string,
  maxRequests: number,
  windowMs: number
): NextResponse | null {
  const decision = checkRateLimit(
    `${bucketPrefix}:${getClientKey(request)}`,
    maxRequests,
    windowMs
  );
  if (!decision.allowed) {
    return apiJson(
      request,
      {
        error: "Rate limit exceeded. Please wait before retrying.",
        retryAfterSeconds: decision.retryAfterSeconds,
      },
      429
    );
  }
  return null;
}

/**
 * Basic CSRF defense for cookie-authenticated state-changing endpoints:
 * rejects cross-origin browser requests when an Origin header is present and untrusted.
 */
export function verifySameOriginRequest(request: NextRequest): NextResponse | null {
  const origin = request.headers.get("origin");
  if (!origin) {
    return null;
  }
  const { allowedOrigin, nodeEnv } = inspectServerConfig();
  const host = request.headers.get("host");
  const allowed = new Set<string>([
    allowedOrigin,
    ...(nodeEnv !== "production"
      ? ["http://localhost:3000", "http://127.0.0.1:3000"]
      : []),
    ...(host ? [`http://${host}`, `https://${host}`] : []),
  ]);

  if (!allowed.has(origin)) {
    return apiJson(
      request,
      { error: "Cross-origin state-changing request rejected (CSRF guard)." },
      403
    );
  }
  return null;
}

export async function getRequestSessionUser(): Promise<AuthenticatedSessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return resolveAuthenticatedUser(token);
}

export async function requireAuthorizedUser(
  request: NextRequest,
  allowedRoles: readonly UserRole[]
): Promise<
  | { ok: true; user: AuthenticatedSessionUser }
  | { ok: false; response: NextResponse }
> {
  const csrfErr = verifySameOriginRequest(request);
  if (csrfErr) {
    return { ok: false, response: csrfErr };
  }

  const user = await getRequestSessionUser();
  if (!user) {
    return {
      ok: false,
      response: apiJson(
        request,
        { error: "Authentication required. Please sign in first." },
        401
      ),
    };
  }

  if (!hasRequiredRole(user, allowedRoles)) {
    return {
      ok: false,
      response: apiJson(
        request,
        {
          error: `Forbidden: requires role ${allowedRoles.join(" or ")}. Your role is ${user.role}.`,
        },
        403
      ),
    };
  }

  return { ok: true, user };
}
