import { NextRequest } from "next/server";
import { z } from "zod";
import { getRedistributionPlannerData } from "@/analytics/queries";
import {
  apiJson,
  apiOptions,
  enforceRateLimit,
  requireAuthorizedUser,
} from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import {
  ApprovalWorkflowError,
  processTransferProposalDecision,
} from "@/services/approvals";
import {
  TRANSFER_STATUSES,
  transferDecisionInputSchema,
} from "@/validation/schemas";

export const dynamic = "force-dynamic";

const redistributionQuerySchema = z.object({
  status: z.enum(TRANSFER_STATUSES).optional(),
  medicineId: z.coerce.number().int().positive().optional(),
});

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = redistributionQuerySchema.safeParse({
    status: sp.get("status") ?? undefined,
    medicineId: sp.get("medicineId") ?? undefined,
  });

  if (!parsed.success) {
    return apiJson(
      request,
      { error: "Invalid redistribution filter parameters." },
      400
    );
  }

  try {
    const data = await getRedistributionPlannerData(parsed.data);
    return apiJson(request, data);
  } catch (error) {
    logError("api_redistribution_get_error", error);
    return apiJson(
      request,
      { error: "Failed to load redistribution proposals." },
      500
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorizedUser(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const rateErr = enforceRateLimit(request, "redistribution_decide", 30, 60_000);
  if (rateErr) return rateErr;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiJson(request, { error: "Invalid JSON payload." }, 400);
  }

  const parsed = transferDecisionInputSchema.safeParse(body);
  if (!parsed.success || !parsed.data.proposalId) {
    return apiJson(
      request,
      {
        error: "Invalid transfer decision payload (proposalId, action, reason required).",
        details: parsed.success ? {} : parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const result = await processTransferProposalDecision({
      proposalId: parsed.data.proposalId,
      action: parsed.data.action,
      modifiedQuantity: parsed.data.modifiedQuantity,
      reason: parsed.data.reason,
      actor: auth.user,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    return apiJson(request, result, 200);
  } catch (error) {
    if (error instanceof ApprovalWorkflowError) {
      return apiJson(request, { error: error.message }, error.statusCode);
    }
    logError("api_redistribution_post_error", error);
    return apiJson(
      request,
      { error: "Failed to process transfer proposal decision." },
      500
    );
  }
}
