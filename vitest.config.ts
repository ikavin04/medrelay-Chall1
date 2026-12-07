import { defineConfig } from "vitest/config";
import fs from "fs";
import path from "path";

const hasDbAvailable =
  process.env.MEDRELAY_FORCE_NO_DB !== "1" &&
  process.env.MEDRELAY_SKIP_DOTENV !== "1" &&
  (Boolean(process.env.DATABASE_URL?.trim()) ||
    fs.existsSync(path.resolve(__dirname, ".env")));

const isCi = process.env.CI === "true";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/tests/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**"],
    globals: false,
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.ts"],
      exclude: [
        "src/tests/**",
        "src/database/*-cli.ts",
        "src/database/migrations/**",
        "src/**/*.d.ts",
      ],
      thresholds:
        hasDbAvailable || isCi
          ? {
              statements: 55,
              branches: 44,
              functions: 42,
              lines: 56,
            }
          : {
              statements: 35,
              branches: 28,
              functions: 30,
              lines: 36,
            },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
