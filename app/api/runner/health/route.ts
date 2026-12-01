import { NextResponse } from "next/server";

export async function GET() {
  const aiServiceUrl = process.env.AI_SERVICE_URL || "http://127.0.0.1:8000";
  try {
    const res = await fetch(`${aiServiceUrl}/health/runner`, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      // Short timeout to avoid blocking
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      return NextResponse.json(
        { ready: false, reason: "Code runner service unavailable" },
        { status: 503 }
      );
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json(
      { ready: false, reason: "Code runner service offline" },
      { status: 503 }
    );
  }
}
