import { inspectServerConfig } from "@/lib/env";

export function getCorsHeaders(requestOrigin: string | null): Record<string, string> {
  const { allowedOrigin } = inspectServerConfig();
  const allowedOrigins = new Set<string>([
    allowedOrigin,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);

  const headers: Record<string, string> = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Requested-With",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };

  if (requestOrigin && allowedOrigins.has(requestOrigin)) {
    headers["Access-Control-Allow-Origin"] = requestOrigin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }

  return headers;
}

export const NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
};
