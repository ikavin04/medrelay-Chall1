import { NextRequest } from "next/server";
import { getMedicinesInventory } from "@/analytics/queries";
import { apiJson, apiOptions } from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import { medicinesQuerySchema } from "@/validation/schemas";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = medicinesQuerySchema.safeParse({
    search: sp.get("search") ?? undefined,
    facilityId: sp.get("facilityId") ?? undefined,
    page: sp.get("page") ?? 1,
    pageSize: sp.get("pageSize") ?? 25,
  });

  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid medicines query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const data = await getMedicinesInventory(parsed.data);
    return apiJson(request, data);
  } catch (error) {
    logError("api_medicines_error", error);
    return apiJson(
      request,
      { error: "Failed to load medicine inventory." },
      500
    );
  }
}
