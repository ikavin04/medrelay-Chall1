import { z } from "zod";

export const aiTaskTypeSchema = z.enum([
  "stockout_explanation",
  "expiry_summary",
  "donor_selection",
  "transfer_vs_procurement",
  "executive_report",
  "inventory_qa",
]);

export type AiTaskType = z.infer<typeof aiTaskTypeSchema>;

export const aiStructuredExplanationSchema = z.object({
  summary: z.string().min(10).max(1000),
  mainShortageReason: z.string().min(5).max(600),
  impact: z.string().min(5).max(600),
  recommendedAction: z.string().min(5).max(600),
  alternativeAction: z.string().min(5).max(600),
  supportingFacts: z.array(z.string().min(3).max(400)).min(1).max(8),
  limitations: z.array(z.string().min(3).max(400)).min(1).max(6),
});

export type AiStructuredExplanation = z.infer<
  typeof aiStructuredExplanationSchema
>;

export interface AiDecisionResponse extends AiStructuredExplanation {
  taskType: AiTaskType;
  source: "gemini_api" | "deterministic_fallback";
  model: string;
  cached: boolean;
  disclaimer: string;
  generatedAt: string;
}

export const aiQueryRequestSchema = z.object({
  taskType: aiTaskTypeSchema,
  facilityId: z.number().int().positive().optional(),
  medicineId: z.number().int().positive().optional(),
  proposalId: z.number().int().positive().optional(),
  question: z.string().trim().min(3).max(500).optional(),
});
