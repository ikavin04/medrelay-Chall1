import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-duplicate-imports": "error",
      eqeqeq: ["error", "always"],
      "no-console": ["error", { allow: ["warn", "error"] }],
      complexity: ["warn", 20],
    },
  },
  {
    files: [
      "src/services/**/*.ts",
      "src/forecasting/**/*.ts",
      "src/redistribution/**/*.ts",
      "src/procurement/**/*.ts",
      "src/ai/**/*.ts",
      "src/app/api/**/*.ts",
      "src/lib/**/*.ts",
    ],
    rules: {
      "max-lines-per-function": [
        "warn",
        { max: 140, skipBlankLines: true, skipComments: true },
      ],
    },
  },
  {
    files: ["src/database/*-cli.ts", "src/lib/logger.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    ignores: [
      ".next/**",
      "out/**",
      "build/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
    ],
  },
];

export default eslintConfig;
