import { NextRequest } from "next/server";
import { getFacilitiesOverview } from "@/analytics/queries";
import { apiJson, apiOptions } from "@/lib/api-helpers";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  try {
    const items = await getFacilitiesOverview();
    return apiJson(request, { items });
  } catch (error) {
    logError("api_facilities_error", error);
    return apiJson(request, { error: "Failed to load facilities." }, 500);
  }
}
