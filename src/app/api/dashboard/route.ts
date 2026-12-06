import { NextRequest } from "next/server";
import { getDashboardData } from "@/analytics/queries";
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
    dateFrom: sp.get("dateFrom") ?? undefined,
    dateTo: sp.get("dateTo") ?? undefined,
  });

  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid dashboard filter parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const data = await getDashboardData(parsed.data);
    return apiJson(request, data);
  } catch (error) {
    logError("api_dashboard_error", error);
    return apiJson(
      request,
      { error: "Failed to load dashboard supply intelligence." },
      500
    );
  }
}
