import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getSupplyNetworkMapData } from "@/analytics/queries";
import { getDb } from "@/database";
import { facilities, routeEstimates } from "@/database/schema";
import {
  apiJson,
  apiOptions,
  enforceRateLimit,
  requireAuthorizedUser,
} from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import { estimateRouteWithFallback } from "@/services/routes";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  try {
    const data = await getSupplyNetworkMapData();
    return apiJson(request, data);
  } catch (error) {
    logError("api_routes_get_error", error);
    return apiJson(
      request,
      { error: "Failed to load supply network map routes." },
      500
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorizedUser(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const rateErr = enforceRateLimit(request, "routes_refresh", 10, 60_000);
  if (rateErr) return rateErr;

  try {
    const db = getDb();
    const allFacilities = await db.select().from(facilities);
    const facA = allFacilities.find((f) => f.code === "FAC-A");
    const facB = allFacilities.find((f) => f.code === "FAC-B");

    if (!facA || !facB) {
      return apiJson(
        request,
        { error: "Core facilities not seeded yet." },
        400
      );
    }

    const updated = await estimateRouteWithFallback(
      { latitude: facB.latitude, longitude: facB.longitude },
      { latitude: facA.latitude, longitude: facA.longitude }
    );

    await db
      .update(routeEstimates)
      .set({
        distanceKm: updated.distanceKm.toFixed(2),
        estimatedDurationMinutes: updated.estimatedDurationMinutes,
        source: updated.source,
        computedAt: new Date(),
      })
      .where(
        and(
          eq(routeEstimates.originFacilityId, facB.id),
          eq(routeEstimates.destinationFacilityId, facA.id)
        )
      );

    return apiJson(request, {
      refreshedPair: "FAC-B -> FAC-A",
      route: updated,
    });
  } catch (error) {
    logError("api_routes_post_error", error);
    return apiJson(
      request,
      { error: "Failed to refresh route estimate." },
      500
    );
  }
}
