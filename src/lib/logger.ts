const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|apikey|api_key|authorization|cookie|database_url|gemini_api_key|google_maps_api_key|session_secret|private)/i;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.startsWith("postgres://") || value.startsWith("postgresql://")) {
      return "[REDACTED_DB_URL]";
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function logInfo(event: string, meta?: Record<string, unknown>): void {
  const payload = {
    level: "info",
    timestamp: new Date().toISOString(),
    event,
    ...(meta ? { meta: sanitizeValue(meta) } : {}),
  };
  console.info(JSON.stringify(payload));
}

export function logWarn(event: string, meta?: Record<string, unknown>): void {
  const payload = {
    level: "warn",
    timestamp: new Date().toISOString(),
    event,
    ...(meta ? { meta: sanitizeValue(meta) } : {}),
  };
  console.warn(JSON.stringify(payload));
}

export function logError(
  event: string,
  error?: unknown,
  meta?: Record<string, unknown>
): void {
  const errSummary =
    error instanceof Error
      ? { name: error.name, message: error.message }
      : error
        ? { message: String(error) }
        : undefined;

  const payload = {
    level: "error",
    timestamp: new Date().toISOString(),
    event,
    ...(errSummary ? { error: sanitizeValue(errSummary) } : {}),
    ...(meta ? { meta: sanitizeValue(meta) } : {}),
  };
  console.error(JSON.stringify(payload));
}
