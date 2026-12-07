import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuditCenterData } from "@/analytics/queries";
import {
  apiJson,
  apiOptions,
  getRequestSessionUser,
} from "@/lib/api-helpers";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = auditQuerySchema.safeParse({
    page: sp.get("page") ?? 1,
    pageSize: sp.get("pageSize") ?? 30,
  });

  if (!parsed.success) {
    return apiJson(request, { error: "Invalid pagination query." }, 400);
  }

  try {
    const sessionUser = await getRequestSessionUser();
    const data = await getAuditCenterData(
      parsed.data.page,
      parsed.data.pageSize,
      sessionUser !== null
    );
    return apiJson(request, data);
  } catch (error) {
    logError("api_audit_error", error);
    return apiJson(request, { error: "Failed to load audit logs." }, 500);
  }
}
