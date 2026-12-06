import { describe, expect, it } from "vitest";
import {
  getDatabaseUrlOrThrow,
  getSessionSecret,
  inspectServerConfig,
} from "@/lib/env";

describe("Environment configuration validation", () => {
  it("identifies missing required variables without throwing or exposing secrets", () => {
    const diag = inspectServerConfig({});
    expect(diag.valid).toBe(false);
    expect(diag.missingRequired).toEqual(["DATABASE_URL", "SESSION_SECRET"]);
    expect(diag.integrations.database).toBe("missing");
    expect(diag.integrations.sessionAuth).toBe("missing");
    expect(diag.integrations.geminiAi).toBe("fallback");
    expect(diag.integrations.googleMapsRoutes).toBe("fallback");
  });

  it("flags invalid DATABASE_URL and short SESSION_SECRET", () => {
    const diag = inspectServerConfig({
      DATABASE_URL: "mysql://invalid-host/db",
      SESSION_SECRET: "too-short-secret",
    });

    expect(diag.valid).toBe(false);
    expect(diag.integrations.database).toBe("invalid");
    expect(diag.integrations.sessionAuth).toBe("invalid");
    expect(diag.invalidFields.DATABASE_URL).toContain("PostgreSQL");
    expect(diag.invalidFields.SESSION_SECRET).toContain("32 characters");
    expect(JSON.stringify(diag)).not.toContain("too-short-secret");
    expect(JSON.stringify(diag)).not.toContain("mysql://invalid-host/db");
  });

  it("validates complete Neon-compatible configuration and optional keys", () => {
    const diag = inspectServerConfig({
      DATABASE_URL:
        "postgresql://user:pass@ep-cool-pooler.us-east-2.aws.neon.tech/medrelay?sslmode=require",
      SESSION_SECRET: "a_very_secure_32_character_minimum_secret_key",
      GEMINI_API_KEY: "test-gemini-placeholder",
      GOOGLE_MAPS_API_KEY: "test-maps-placeholder",
      ALLOWED_ORIGIN: "https://medrelay.example.com",
      NODE_ENV: "production",
    });

    expect(diag.valid).toBe(true);
    expect(diag.missingRequired).toEqual([]);
    expect(diag.invalidFields).toEqual({});
    expect(diag.integrations).toEqual({
      database: "configured",
      sessionAuth: "configured",
      geminiAi: "configured",
      googleMapsRoutes: "configured",
    });
    expect(JSON.stringify(diag)).not.toContain("test-gemini-placeholder");
    expect(JSON.stringify(diag)).not.toContain("test-maps-placeholder");
  });

  it("throws descriptive errors from strict getters when secrets are missing", () => {
    expect(() => getDatabaseUrlOrThrow({})).toThrow("DATABASE_URL");
    expect(() => getSessionSecret({ SESSION_SECRET: "short" })).toThrow(
      "SESSION_SECRET"
    );
  });
});
