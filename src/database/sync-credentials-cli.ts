import { closeDbPool } from "@/database";
import { syncDemoUserCredentials } from "@/database/credentials";

try {
  process.loadEnvFile?.();
} catch {
  // Optional .env file
}

async function main() {
  const result = await syncDemoUserCredentials({
    allowDefaults: false,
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
