import { NextRequest } from "next/server";
import { buildVerifiedSupplyContext } from "@/ai/context";
import { aiQueryRequestSchema } from "@/ai/schemas";
import { generateAiDecisionExplanation } from "@/ai/service";
import { getDb } from "@/database";
import {
  apiJson,
  apiOptions,
  enforceRateLimit,
  getClientKey,
  getRequestSessionUser,
  parseBoundedJson,
  verifySameOriginRequest,
} from "@/lib/api-helpers";
import { logError } from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const MAX_AI_BODY_BYTES = 4096;

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function POST(request: NextRequest) {
  const csrfErr = verifySameOriginRequest(request);
  if (csrfErr) return csrfErr;

  const sessionUser = await getRequestSessionUser();
  let rateErr: ReturnType<typeof enforceRateLimit> = null;
  if (sessionUser) {
    const authDecision = checkRateLimit(
      `ai_auth:${sessionUser.userId}`,
      15,
      60_000
    );
    if (!authDecision.allowed) {
      rateErr = apiJson(
        request,
        {
          error: "Rate limit exceeded. Please wait before retrying.",
          retryAfterSeconds: authDecision.retryAfterSeconds,
        },
        429
      );
    }
  } else {
    rateErr = enforceRateLimit(request, "ai_anon_ip", 6, 60_000);
  }
  if (rateErr) return rateErr;

  const bounded = await parseBoundedJson(request, MAX_AI_BODY_BYTES);
  if (!bounded.ok) return bounded.response;

  const parsed = aiQueryRequestSchema.safeParse(bounded.data);
  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid AI query request.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const context = await buildVerifiedSupplyContext(getDb(), {
      facilityId: parsed.data.facilityId,
      medicineId: parsed.data.medicineId,
      proposalId: parsed.data.proposalId,
    });

    const isPresetUnauthenticated =
      sessionUser === null &&
      !parsed.data.question &&
      !parsed.data.facilityId &&
      !parsed.data.medicineId &&
      !parsed.data.proposalId;

    const allowLiveGemini = sessionUser !== null || isPresetUnauthenticated;
    const clientIpKey = getClientKey(request);

    const explanation = await generateAiDecisionExplanation({
      taskType: parsed.data.taskType,
      context,
      question: parsed.data.question,
      allowLiveGemini,
      canConsumeLiveBudget:
        sessionUser !== null
          ? undefined
          : () =>
              checkRateLimit(`ai_anon_gemini:${clientIpKey}`, 8, 300_000)
                .allowed &&
              checkRateLimit("ai_anon_gemini_global", 20, 300_000).allowed,
      deterministicReason: !allowLiveGemini
        ? "Guest custom Q&A and parameter overrides run in verified deterministic mode to prevent unauthenticated Gemini quota abuse."
        : undefined,
    });

    return apiJson(request, explanation);
  } catch (error) {
    logError("api_ai_error", error);
    return apiJson(
      request,
      { error: "Failed to generate AI decision explanation." },
      500
    );
  }
}
