import { NextRequest } from "next/server";
import { z } from "zod";
import { getPredictiveAnalyticsData } from "@/analytics/queries";
import { apiJson, apiOptions } from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import { RISK_LEVELS } from "@/validation/schemas";

export const dynamic = "force-dynamic";

const analyticsQuerySchema = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
  medicineId: z.coerce.number().int().positive().optional(),
  detailFacilityId: z.coerce.number().int().positive().optional(),
  detailMedicineId: z.coerce.number().int().positive().optional(),
  severity: z.enum(RISK_LEVELS).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = analyticsQuerySchema.safeParse({
    facilityId: sp.get("facilityId") ?? undefined,
    medicineId: sp.get("medicineId") ?? undefined,
    detailFacilityId: sp.get("detailFacilityId") ?? undefined,
    detailMedicineId: sp.get("detailMedicineId") ?? undefined,
    severity: sp.get("severity") ?? undefined,
    page: sp.get("page") ?? 1,
    pageSize: sp.get("pageSize") ?? 25,
  });

  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid analytics query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const data = await getPredictiveAnalyticsData(parsed.data);
    return apiJson(request, data);
  } catch (error) {
    logError("api_analytics_error", error);
    return apiJson(
      request,
      { error: "Failed to load predictive stockout analytics." },
      500
    );
  }
}
