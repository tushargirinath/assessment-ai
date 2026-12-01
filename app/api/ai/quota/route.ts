import { NextResponse } from "next/server";
import { aiClient } from "@/lib/ai-client";

export async function GET() {
  try {
    const quota = await aiClient.getQuotaStatus();
    return NextResponse.json(quota);
  } catch (err: any) {
    return NextResponse.json(
      {
        freeTierMode: true,
        requestsToday: 0,
        dailyLimit: 40,
        requestsThisMinute: 0,
        minuteLimit: 15,
        resetAt: "00:00 UTC (5:30 AM IST)",
      },
      { status: 200 }
    );
  }
}
