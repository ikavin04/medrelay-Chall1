import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/database/schema";
import { getDatabaseUrlOrThrow, inspectServerConfig } from "@/lib/env";
import { logError } from "@/lib/logger";

export type MedrelayDatabase = NodePgDatabase<typeof schema>;

declare global {
  var __medrelayPool: Pool | undefined;
  var __medrelayDb: MedrelayDatabase | undefined;
}

function shouldUseSsl(connectionString: string): boolean {
  return (
    connectionString.includes("sslmode=require") ||
    connectionString.includes(".neon.tech")
  );
}

/**
 * Lazily initializes the PostgreSQL pool so build-time static analysis
 * or non-DB endpoints do not crash when DATABASE_URL is absent.
 */
export function getPool(): Pool {
  if (global.__medrelayPool) {
    return global.__medrelayPool;
  }

  const connectionString = getDatabaseUrlOrThrow();
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: shouldUseSsl(connectionString)
      ? { rejectUnauthorized: true }
      : undefined,
  });

  pool.on("error", (err) => {
    logError("postgres_pool_error", err);
  });

  global.__medrelayPool = pool;
  return pool;
}

export function getDb(): MedrelayDatabase {
  if (global.__medrelayDb) {
    return global.__medrelayDb;
  }

  const db = drizzle(getPool(), { schema });
  global.__medrelayDb = db;
  return db;
}

export async function withDbTransaction<T>(
  callback: (tx: Parameters<Parameters<MedrelayDatabase["transaction"]>[0]>[0]) => Promise<T>
): Promise<T> {
  const db = getDb();
  return db.transaction(callback);
}

export async function checkDatabaseHealth(): Promise<{
  connected: boolean;
  configured: boolean;
  message: string;
}> {
  const diagnostics = inspectServerConfig();
  if (diagnostics.integrations.database !== "configured") {
    return {
      connected: false,
      configured: false,
      message: `Database is ${diagnostics.integrations.database} (DATABASE_URL).`,
    };
  }

  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    return {
      connected: true,
      configured: true,
      message: "PostgreSQL connection healthy.",
    };
  } catch (error) {
    logError("database_healthcheck_failed", error);
    return {
      connected: false,
      configured: true,
      message: "PostgreSQL connection failed.",
    };
  }
}

export async function closeDbPool(): Promise<void> {
  if (global.__medrelayPool) {
    await global.__medrelayPool.end();
    global.__medrelayPool = undefined;
    global.__medrelayDb = undefined;
  }
}
