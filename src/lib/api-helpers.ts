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
  status = 200,
  extraHeaders?: Record<string, string>
): NextResponse {
  const cors = getCorsHeaders(request.headers.get("origin"));
  return NextResponse.json(data, {
    status,
    headers: { ...cors, ...NO_STORE_HEADERS, ...extraHeaders },
  });
}

export function apiOptions(request: NextRequest): NextResponse {
  const cors = getCorsHeaders(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers: cors });
}

export function getClientKey(request: NextRequest): string {
  const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;

  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  // Use rightmost proxy-appended address rather than spoofable leftmost header
  const forwarded = request.headers.get("x-forwarded-for");
  const lastHop = forwarded
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .pop();
  return lastHop || "local-client";
}

/**
 * Safely parses a JSON request body bounded by strict byte limits to prevent
 * oversized payload memory exhaustion before schema validation.
 */
export async function parseBoundedJson(
  request: NextRequest,
  maxBytes: number,
  options?: { allowEmpty?: boolean }
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        response: apiJson(
          request,
          { error: `Request payload exceeds ${maxBytes}-byte limit.` },
          413
        ),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: apiJson(request, { error: "Unable to read request payload." }, 400),
    };
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    return {
      ok: false,
      response: apiJson(
        request,
        { error: `Request payload exceeds ${maxBytes}-byte limit.` },
        413
      ),
    };
  }

  if (options?.allowEmpty && rawText.trim().length === 0) {
    return { ok: true, data: {} };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) as unknown };
  } catch {
    return {
      ok: false,
      response: apiJson(request, { error: "Invalid JSON payload." }, 400),
    };
  }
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
      429,
      { "Retry-After": String(decision.retryAfterSeconds) }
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
