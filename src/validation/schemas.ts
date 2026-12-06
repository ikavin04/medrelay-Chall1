import { z } from "zod";

export const STORAGE_REQUIREMENTS = [
  "ambient",
  "refrigerated_2_8c",
  "frozen_neg20c",
] as const;

export const FORMULATIONS = [
  "tablet",
  "capsule",
  "vial",
  "ampoule",
  "syrup",
  "inhaler",
  "infusion_bag",
] as const;

export const RISK_LEVELS = ["critical", "high", "moderate", "low"] as const;
export const DATA_CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export const EXPIRY_RISK_WINDOWS = ["7d", "30d", "safe"] as const;
export const TRANSFER_STATUSES = [
  "pending",
  "approved",
  "modified",
  "rejected",
] as const;
export const PROCUREMENT_URGENCIES = [
  "immediate",
  "urgent",
  "planned",
  "none",
] as const;
export const USER_ROLE_VALUES = ["ADMIN", "ANALYST"] as const;

export const nonNegativeIntSchema = z.number().int().min(0);
export const positiveIntSchema = z.number().int().positive();

export const inventoryBatchInputSchema = z
  .object({
    batchNumber: z.string().trim().min(2).max(64),
    facilityId: positiveIntSchema,
    medicineId: positiveIntSchema,
    onHandQuantity: nonNegativeIntSchema,
    reservedQuantity: nonNegativeIntSchema,
    confirmedIncomingQuantity: nonNegativeIntSchema.default(0),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"),
    storageRequirement: z.enum(STORAGE_REQUIREMENTS),
  })
  .refine((data) => data.reservedQuantity <= data.onHandQuantity, {
    message: "reservedQuantity cannot exceed onHandQuantity",
    path: ["reservedQuantity"],
  });

export const loginInputSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
});

export const dashboardFilterSchema = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
  medicineId: z.coerce.number().int().positive().optional(),
  severity: z.enum(RISK_LEVELS).optional(),
  dateFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  dateTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const medicinesQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  facilityId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const transferDecisionInputSchema = z
  .object({
    proposalId: positiveIntSchema.optional(),
    action: z.enum(["approve", "reject", "modify"]),
    modifiedQuantity: positiveIntSchema.optional(),
    reason: z.string().trim().min(5).max(500),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .refine(
    (data) => data.action !== "modify" || data.modifiedQuantity !== undefined,
    {
      message: "modifiedQuantity is required when action is 'modify'",
      path: ["modifiedQuantity"],
    }
  );

export const procurementDraftInputSchema = z.object({
  recommendationIds: z.array(positiveIntSchema).min(1).max(50),
  reason: z.string().trim().min(5).max(500),
});

export const demoResetInputSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5)
    .max(300)
    .default("Authorized administrator synthetic dataset reset."),
});
