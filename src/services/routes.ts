import { logWarn } from "@/lib/logger";

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface ComputedRouteResult {
  distanceKm: number;
  estimatedDurationMinutes: number;
  source: "google_routes_api" | "simulated_fallback";
}

const EARTH_RADIUS_KM = 6371;
const ROAD_TORTUOSITY_FACTOR = 1.28;
const AVERAGE_COURIER_SPEED_KMH = 52;
const DISPATCH_PREP_MINUTES = 15;
const ROUTES_TIMEOUT_MS = 5000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Deterministic Haversine + road-tortuosity fallback for inter-facility route estimation.
 * Explicitly tagged as simulated_fallback (never misrepresented as live traffic).
 */
export function computeSimulatedRoute(
  origin: GeoPoint,
  destination: GeoPoint
): ComputedRouteResult {
  const dLat = toRadians(destination.latitude - origin.latitude);
  const dLon = toRadians(destination.longitude - origin.longitude);
  const lat1 = toRadians(origin.latitude);
  const lat2 = toRadians(destination.latitude);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  const straightKm = EARTH_RADIUS_KM * c;
  const roadKm = Math.max(1, Math.round(straightKm * ROAD_TORTUOSITY_FACTOR * 100) / 100);
  const travelMinutes = Math.ceil((roadKm / AVERAGE_COURIER_SPEED_KMH) * 60);

  return {
    distanceKm: roadKm,
    estimatedDurationMinutes: travelMinutes + DISPATCH_PREP_MINUTES,
    source: "simulated_fallback",
  };
}

/**
 * Calls Google Maps Routes API v2 server-side when GOOGLE_MAPS_API_KEY is configured,
 * falling back cleanly to deterministic simulated route estimates on missing key or error.
 */
export async function estimateRouteWithFallback(
  origin: GeoPoint,
  destination: GeoPoint,
  apiKey?: string
): Promise<ComputedRouteResult> {
  const resolvedKey =
    apiKey !== undefined ? apiKey : process.env.GOOGLE_MAPS_API_KEY;
  if (!resolvedKey || resolvedKey.trim().length === 0) {
    return computeSimulatedRoute(origin, destination);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROUTES_TIMEOUT_MS);

  try {
    const response = await fetch(
      "https://routes.googleapis.com/directions/v2:computeRoutes",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": resolvedKey,
          "X-Goog-FieldMask": "routes.duration,routes.distanceMeters",
        },
        body: JSON.stringify({
          origin: {
            location: {
              latLng: {
                latitude: origin.latitude,
                longitude: origin.longitude,
              },
            },
          },
          destination: {
            location: {
              latLng: {
                latitude: destination.latitude,
                longitude: destination.longitude,
              },
            },
          },
          travelMode: "DRIVE",
        }),
        signal: controller.signal,
      }
    );

    if (!response.ok) {
      throw new Error(`Routes API HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      routes?: Array<{ duration?: string; distanceMeters?: number }>;
    };
    const route = data.routes?.[0];
    if (!route?.duration || typeof route.distanceMeters !== "number") {
      throw new Error("Routes API returned incomplete route payload");
    }

    const seconds = Number(route.duration.replace(/s$/, ""));
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new Error("Invalid duration format from Routes API");
    }

    return {
      distanceKm: Math.round((route.distanceMeters / 1000) * 100) / 100,
      estimatedDurationMinutes: Math.max(1, Math.ceil(seconds / 60)),
      source: "google_routes_api",
    };
  } catch (error) {
    logWarn("google_routes_api_fallback_triggered", {
      reason: error instanceof Error ? error.message : "unknown",
    });
    return computeSimulatedRoute(origin, destination);
  } finally {
    clearTimeout(timer);
  }
}
