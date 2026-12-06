import { closeDbPool } from "@/database";
import { resetAndSeedSyntheticDataset } from "@/database/seed";

try {
  process.loadEnvFile?.();
} catch {
  // Optional .env
}

async function main() {
  const result = await resetAndSeedSyntheticDataset({
    reason: "CLI deterministic synthetic dataset seed",
  });
  console.log("MEDRELAY synthetic dataset seeded successfully:", result);
  await closeDbPool();
}

main().catch((err) => {
  console.error("Failed to seed MEDRELAY dataset:", err);
  process.exit(1);
});
