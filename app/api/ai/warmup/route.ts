import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { checkUserWarmupRateLimit } from "@/lib/rate-limit";
import { aiClient } from "@/lib/ai-client";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rateCheck = await checkUserWarmupRateLimit(user.id);
  if (!rateCheck.allowed) {
    const retryAfter = rateCheck.resetTimeMs
      ? Math.max(1, Math.ceil((rateCheck.resetTimeMs - Date.now()) / 1000))
      : 60;
    return NextResponse.json(
      { ok: false, rateLimited: true },
      { status: 429, headers: { "Retry-After": String(retryAfter) } }
    );
  }

  const result = await aiClient.warmUp();
  return NextResponse.json({ ok: result.ok });
}
