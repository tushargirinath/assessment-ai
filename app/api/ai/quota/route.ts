import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDailyAiQuotaStatus } from "@/lib/ai-quota";
import { checkUserQuotaReadRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { candidateServerError } from "@/lib/api-error";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rl = await checkUserQuotaReadRateLimit(user.id);
    if (!rl.allowed) {
      return rateLimitResponse(rl.resetTimeMs);
    }

    const quota = await getDailyAiQuotaStatus();
    return NextResponse.json(quota);
  } catch (err) {
    return candidateServerError(err, "GET /api/ai/quota");
  }
}
