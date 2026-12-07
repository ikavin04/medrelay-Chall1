import { closeDbPool } from "@/database";
import { syncDemoUserCredentials } from "@/database/credentials";

try {
  process.loadEnvFile?.();
} catch {
  // Optional .env file
}

async function main() {
  const adminConfigured = Boolean(process.env.DEMO_ADMIN_PASSWORD?.trim());
  const analystConfigured = Boolean(process.env.DEMO_ANALYST_PASSWORD?.trim());
  if (!adminConfigured || !analystConfigured) {
    throw new Error(
      "Both DEMO_ADMIN_PASSWORD and DEMO_ANALYST_PASSWORD must be configured to run db:sync-credentials."
    );
  }

  const result = await syncDemoUserCredentials({
    writeAuditLog: true,
    revokeStaleSessions: true,
  });

  // Only print non-secret status metadata (never log passwords, hashes, or DB URIs)
  console.log("MEDRELAY credential sync completed:", JSON.stringify(result));
  await closeDbPool();
}

main().catch(async (err) => {
  console.error(
    "Failed to sync MEDRELAY credentials:",
    err instanceof Error ? err.message : "Unknown error"
  );
  await closeDbPool().catch(() => {});
  process.exit(1);
});
