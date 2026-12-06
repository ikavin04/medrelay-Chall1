import { NextRequest } from "next/server";
import { z } from "zod";
import { getExpiryIntelligenceData } from "@/analytics/queries";
import { apiJson, apiOptions } from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import { EXPIRY_RISK_WINDOWS } from "@/validation/schemas";

export const dynamic = "force-dynamic";

const expiryQuerySchema = z.object({
  facilityId: z.coerce.number().int().positive().optional(),
  medicineId: z.coerce.number().int().positive().optional(),
  window: z.enum(EXPIRY_RISK_WINDOWS).optional(),
});

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = expiryQuerySchema.safeParse({
    facilityId: sp.get("facilityId") ?? undefined,
    medicineId: sp.get("medicineId") ?? undefined,
    window: sp.get("window") ?? undefined,
  });

  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid expiry query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const data = await getExpiryIntelligenceData(parsed.data);
    return apiJson(request, data);
  } catch (error) {
    logError("api_expiry_error", error);
    return apiJson(
      request,
      { error: "Failed to load expiry intelligence." },
      500
    );
  }
}
