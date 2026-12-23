import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getAiServiceUrl } from "@/lib/ai-client";
import { checkUserQuotaReadRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = await checkUserQuotaReadRateLimit(user.id);
  if (!rl.allowed) {
    return rateLimitResponse(rl.resetTimeMs);
  }

  try {
    const aiServiceUrl = getAiServiceUrl();
    const res = await fetch(`${aiServiceUrl}/health/runner`, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return NextResponse.json({ ready: false });
    }

    const data = await res.json();
    return NextResponse.json({ ready: Boolean(data?.ready) });
  } catch {
    return NextResponse.json({ ready: false });
  }
}
