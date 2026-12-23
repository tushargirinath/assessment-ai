import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { checkCspReportRateLimit } from "@/lib/rate-limit";

const MAX_CSP_BYTES = 4 * 1024;
const ALLOWED_TYPES = new Set([
  "application/csp-report",
  "application/reports+json",
]);

function stripQueryAndFragment(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const trimmed = raw.trim();
  if (trimmed === "inline" || trimmed === "eval" || trimmed === "self" || trimmed === "data") {
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    return `${u.origin}${u.pathname}`;
  } catch {
    return trimmed.split(/[?#]/)[0].slice(0, 200);
  }
}

export async function POST(request: NextRequest) {
  const ct = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_TYPES.has(ct)) {
    return new NextResponse(null, { status: 204 });
  }

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_CSP_BYTES) {
    return new NextResponse(null, { status: 204 });
  }

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const ipHash = crypto.createHash("sha256").update(forwarded).digest("hex").slice(0, 16);
  const rl = checkCspReportRateLimit(ipHash);
  if (!rl.allowed) {
    return new NextResponse(null, { status: 204 });
  }

  try {
    const rawText = await request.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_CSP_BYTES) {
      return new NextResponse(null, { status: 204 });
    }
    const parsed = JSON.parse(rawText);
    const report = parsed?.["csp-report"] ?? parsed?.[0]?.body ?? parsed;
    const directive = String(
      report?.["violated-directive"] || report?.effectiveDirective || "unknown"
    ).slice(0, 120);
    const blockedUri = stripQueryAndFragment(
      report?.["blocked-uri"] ?? report?.blockedURL
    );
    console.info("[csp-report]", { directive, blockedUri });
  } catch {
    // Ignore malformed CSP reports; never fail or store
  }

  return new NextResponse(null, { status: 204 });
}
