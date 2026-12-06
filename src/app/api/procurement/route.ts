import { NextRequest } from "next/server";
import { z } from "zod";
import { getProcurementPlannerData } from "@/analytics/queries";
import {
  apiJson,
  apiOptions,
  enforceRateLimit,
  requireAuthorizedUser,
} from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import {
  ApprovalWorkflowError,
  generateProcurementDraft,
} from "@/services/approvals";
import {
  PROCUREMENT_URGENCIES,
  procurementDraftInputSchema,
} from "@/validation/schemas";

export const dynamic = "force-dynamic";

const procQuerySchema = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
  medicineId: z.coerce.number().int().positive().optional(),
  urgency: z.enum(PROCUREMENT_URGENCIES).optional(),
});

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = procQuerySchema.safeParse({
    facilityId: sp.get("facilityId") ?? undefined,
    medicineId: sp.get("medicineId") ?? undefined,
    urgency: sp.get("urgency") ?? undefined,
  });

  if (!parsed.success) {
    return apiJson(
      request,
      { error: "Invalid procurement filter parameters." },
      400
    );
  }

  try {
    const data = await getProcurementPlannerData(parsed.data);
    return apiJson(request, data);
  } catch (error) {
    logError("api_procurement_get_error", error);
    return apiJson(
      request,
      { error: "Failed to load procurement recommendations." },
      500
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorizedUser(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const rateErr = enforceRateLimit(request, "procurement_draft", 20, 60_000);
  if (rateErr) return rateErr;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiJson(request, { error: "Invalid JSON payload." }, 400);
  }

  const parsed = procurementDraftInputSchema.safeParse(body);
  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid procurement draft payload.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const result = await generateProcurementDraft({
      recommendationIds: parsed.data.recommendationIds,
      reason: parsed.data.reason,
      actor: auth.user,
    });
    return apiJson(request, result, 200);
  } catch (error) {
    if (error instanceof ApprovalWorkflowError) {
      return apiJson(request, { error: error.message }, error.statusCode);
    }
    logError("api_procurement_post_error", error);
    return apiJson(
      request,
      { error: "Failed to generate simulated procurement draft." },
      500
    );
  }
}
