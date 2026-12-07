export function loadOptionalEnvForTests(): void {
  if (process.env.MEDRELAY_SKIP_DOTENV === "1") {
    return;
  }
  try {
    process.loadEnvFile?.();
  } catch {
    // .env is optional when running on CI or clean clones without local config
  }
}

loadOptionalEnvForTests();

export const isCiEnvironment = process.env.CI === "true";
export const hasTestDatabase =
  process.env.MEDRELAY_FORCE_NO_DB !== "1" &&
  Boolean(process.env.DATABASE_URL?.trim());

/**
 * Skips DB-backed tests ONLY when running locally without DATABASE_URL.
 * When CI=true, DB-backed tests never skip and must connect to ephemeral Postgres.
 */
export const shouldSkipDbTests = !hasTestDatabase && !isCiEnvironment;
