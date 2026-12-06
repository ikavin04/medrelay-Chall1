import { NextRequest } from "next/server";
import { resetAndSeedSyntheticDataset } from "@/database/seed";
import {
  apiJson,
  apiOptions,
  enforceRateLimit,
  requireAuthorizedUser,
} from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import { demoResetInputSchema } from "@/validation/schemas";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorizedUser(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const rateErr = enforceRateLimit(request, "demo_reset", 10, 60_000);
  if (rateErr) return rateErr;

  let body: unknown = {};
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      body = JSON.parse(text);
    }
  } catch {
    return apiJson(request, { error: "Invalid JSON payload." }, 400);
  }

  const parsed = demoResetInputSchema.safeParse(body);
  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid reset request.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const result = await resetAndSeedSyntheticDataset({
      actorUserId: auth.user.userId,
      reason: parsed.data.reason,
    });
    return apiJson(request, {
      reset: true,
      result,
    });
  } catch (error) {
    logError("api_demo_reset_error", error);
    return apiJson(
      request,
      { error: "Failed to reset synthetic demonstration data." },
      500
    );
  }
}
