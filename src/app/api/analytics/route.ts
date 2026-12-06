import { NextRequest } from "next/server";
import { getPredictiveAnalyticsData } from "@/analytics/queries";
import { apiJson, apiOptions } from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import { dashboardFilterSchema } from "@/validation/schemas";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = dashboardFilterSchema.safeParse({
    facilityId: sp.get("facilityId") ?? undefined,
    medicineId: sp.get("medicineId") ?? undefined,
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
