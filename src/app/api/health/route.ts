import { NextRequest } from "next/server";
import { checkDatabaseHealth, getDb } from "@/database";
import { facilities } from "@/database/schema";
import { apiJson, apiOptions } from "@/lib/api-helpers";
import { inspectServerConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const config = inspectServerConfig();
  const dbHealth = await checkDatabaseHealth();
  let seeded = false;

  if (dbHealth.connected) {
    try {
      const db = getDb();
      const rows = await db.select({ id: facilities.id }).from(facilities).limit(1);
      seeded = rows.length > 0;
    } catch {
      seeded = false;
    }
  }

  return apiJson(request, {
    service: "medrelay",
    syntheticDataNotice:
      "Simulated healthcare inventory demonstration only. No real patient data or real orders.",
    status: dbHealth.connected ? "healthy" : "degraded",
    ready: dbHealth.connected && seeded,
    seeded,
    configuration: {
      valid: config.valid,
      missingRequired: config.missingRequired,
      invalidFields: config.invalidFields,
      integrations: config.integrations,
      defaultCurrency: config.defaultCurrency,
    },
    database: dbHealth,
    timestamp: new Date().toISOString(),
  });
}
