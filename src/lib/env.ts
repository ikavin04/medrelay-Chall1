import { z } from "zod";

const postgresUrlSchema = z
  .string()
  .trim()
  .refine(
    (val) => val.startsWith("postgres://") || val.startsWith("postgresql://"),
    "Must be a valid PostgreSQL connection string (postgres:// or postgresql://)"
  );

export const serverEnvSchema = z.object({
  DATABASE_URL: postgresUrlSchema.optional(),
  SESSION_SECRET: z
    .string()
    .trim()
    .min(32, "Must be at least 32 characters long")
    .optional(),
  GEMINI_API_KEY: z.string().trim().min(1).optional(),
  GOOGLE_MAPS_API_KEY: z.string().trim().min(1).optional(),
  ALLOWED_ORIGIN: z.string().trim().url().optional(),
  DEFAULT_CURRENCY: z.enum(["INR", "USD", "EUR"]).default("INR"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type ServerEnvInput = Record<string, string | undefined>;

export interface ConfigDiagnostics {
  valid: boolean;
  missingRequired: string[];
  invalidFields: Record<string, string>;
  integrations: {
    database: "configured" | "missing" | "invalid";
    sessionAuth: "configured" | "missing" | "invalid";
    geminiAi: "configured" | "fallback";
    googleMapsRoutes: "configured" | "fallback";
  };
  defaultCurrency: "INR" | "USD" | "EUR";
  allowedOrigin: string;
  nodeEnv: "development" | "test" | "production";
}

function normalizeEmpty(val: string | undefined): string | undefined {
  if (val === undefined) return undefined;
  const trimmed = val.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/**
 * Evaluates server environment variables safely without throwing at import/build time
 * and without ever returning or logging secret values.
 */
export function inspectServerConfig(
  rawEnv: ServerEnvInput = process.env
): ConfigDiagnostics {
  const normalized = {
    DATABASE_URL: normalizeEmpty(rawEnv.DATABASE_URL),
    SESSION_SECRET: normalizeEmpty(rawEnv.SESSION_SECRET),
    GEMINI_API_KEY: normalizeEmpty(rawEnv.GEMINI_API_KEY),
    GOOGLE_MAPS_API_KEY: normalizeEmpty(rawEnv.GOOGLE_MAPS_API_KEY),
    ALLOWED_ORIGIN: normalizeEmpty(rawEnv.ALLOWED_ORIGIN),
    DEFAULT_CURRENCY:
      normalizeEmpty(rawEnv.DEFAULT_CURRENCY)?.toUpperCase() ?? "INR",
    NODE_ENV: normalizeEmpty(rawEnv.NODE_ENV) ?? "development",
  };

  const parsed = serverEnvSchema.safeParse(normalized);
  const invalidFields: Record<string, string> = {};

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "UNKNOWN");
      invalidFields[key] = issue.message;
    }
  }

  const missingRequired: string[] = [];
  if (!normalized.DATABASE_URL) missingRequired.push("DATABASE_URL");
  if (!normalized.SESSION_SECRET) missingRequired.push("SESSION_SECRET");

  const databaseStatus = !normalized.DATABASE_URL
    ? "missing"
    : invalidFields.DATABASE_URL
      ? "invalid"
      : "configured";

  const sessionStatus = !normalized.SESSION_SECRET
    ? "missing"
    : invalidFields.SESSION_SECRET
      ? "invalid"
      : "configured";

  return {
    valid:
      missingRequired.length === 0 && Object.keys(invalidFields).length === 0,
    missingRequired,
    invalidFields,
    integrations: {
      database: databaseStatus,
      sessionAuth: sessionStatus,
      geminiAi: normalized.GEMINI_API_KEY ? "configured" : "fallback",
      googleMapsRoutes: normalized.GOOGLE_MAPS_API_KEY
        ? "configured"
        : "fallback",
    },
    defaultCurrency: parsed.success ? parsed.data.DEFAULT_CURRENCY : "INR",
    allowedOrigin: normalized.ALLOWED_ORIGIN ?? "http://localhost:3000",
    nodeEnv: parsed.success ? parsed.data.NODE_ENV : "development",
  };
}

export function getDatabaseUrlOrThrow(
  rawEnv: ServerEnvInput = process.env
): string {
  const url = normalizeEmpty(rawEnv.DATABASE_URL);
  if (!url) {
    throw new Error("Missing required configuration: DATABASE_URL is not set.");
  }
  const check = postgresUrlSchema.safeParse(url);
  if (!check.success) {
    throw new Error(
      `Invalid configuration for DATABASE_URL: ${check.error.issues[0]?.message ?? "invalid format"}`
    );
  }
  return check.data;
}

export function getSessionSecret(rawEnv: ServerEnvInput = process.env): string {
  const secret = normalizeEmpty(rawEnv.SESSION_SECRET);
  if (!secret || secret.length < 32) {
    throw new Error(
      "Invalid configuration: SESSION_SECRET must be configured with at least 32 characters."
    );
  }
  return secret;
}
