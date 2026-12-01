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
    return NextResponse.json({ ok: false, rateLimited: true }, { status: 429 });
  }

  const result = await aiClient.warmUp();
  return NextResponse.json({ ok: result.ok });
}
