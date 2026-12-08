import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AdminRole, AdminUser, requireAdminApi } from "@/lib/admin/auth";
import { checkAdminWriteRateLimit } from "@/lib/rate-limit";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface AdminRouteOptions<TBody = unknown> {
  minRole?: AdminRole;
  schema?: z.ZodType<TBody>;
}

export interface AdminRouteContext<TBody = unknown> {
  request: NextRequest;
  admin: AdminUser;
  body: TBody;
}

export class AdminApiError extends Error {
  status: number;
  constructor(message: string, status: number = 400) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
  }
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * Verifies CSRF Origin / Referer on mutating admin requests.
 * Rejects requests whose Origin (or Referer fallback) does not match the request host's origin.
 */
export function verifyAdminCsrfOrigin(request: NextRequest): boolean {
  const hostHeader =
    request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!hostHeader) {
    return false;
  }

  const forwardedProto = request.headers.get("x-forwarded-proto");
  let expectedProtocol = forwardedProto ? forwardedProto.split(",")[0].trim() : "";
  if (!expectedProtocol) {
    try {
      expectedProtocol = new URL(request.url).protocol.replace(":", "");
    } catch {
      expectedProtocol = process.env.NODE_ENV === "production" ? "https" : "http";
    }
  }
  const expectedOrigin = `${expectedProtocol}://${hostHeader.split(",")[0].trim()}`;

  const rawOrigin = request.headers.get("origin");
  const rawReferer = request.headers.get("referer");
  const candidate = rawOrigin || rawReferer;
  if (!candidate) {
    return false;
  }

  try {
    const parsedCandidate = new URL(candidate);
    const parsedExpected = new URL(expectedOrigin);

    if (
      process.env.NODE_ENV === "production" &&
      isLocalHostname(parsedCandidate.hostname)
    ) {
      return false;
    }

    return parsedCandidate.origin === parsedExpected.origin;
  } catch {
    return false;
  }
}

/**
 * Standardized wrapper for /api/admin/* route handlers.
 * Enforces:
 * - Server-side authentication & role verification (requireAdminApi)
 * - CSRF Origin/Referer + JSON Content-Type check on write methods
 * - Database-backed per-admin write rate limiting (120 writes / 10 min)
 * - Optional Zod body parsing
 * - Safe generic JSON errors (never leaks Prisma, provider, or stack details)
 */
export function adminRoute<TBody = unknown>(
  handler: (ctx: AdminRouteContext<TBody>) => Promise<NextResponse>,
  options: AdminRouteOptions<TBody> = {}
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    try {
      const auth = await requireAdminApi(options.minRole);
      if (!auth.ok) {
        return auth.response;
      }

      const method = request.method.toUpperCase();
      let parsedBody: unknown = undefined;

      if (WRITE_METHODS.has(method)) {
        if (!verifyAdminCsrfOrigin(request)) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const contentLength = Number(request.headers.get("content-length") || "0");
        const hasTransferEncoding = Boolean(request.headers.get("transfer-encoding"));
        const contentType = request.headers.get("content-type") || "";
        const expectsBody = contentLength > 0 || hasTransferEncoding || Boolean(options.schema);

        if (expectsBody && !contentType.toLowerCase().includes("application/json")) {
          return NextResponse.json(
            { error: "Content-Type must be application/json" },
            { status: 400 }
          );
        }

        const rateCheck = await checkAdminWriteRateLimit(auth.admin.userId);
        if (!rateCheck.allowed) {
          return NextResponse.json(
            { error: "Too many requests. Please wait before trying again." },
            { status: 429 }
          );
        }

        if (options.schema) {
          let rawJson: unknown;
          try {
            rawJson = await request.json();
          } catch {
            return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
          }
          const validation = options.schema.safeParse(rawJson);
          if (!validation.success) {
            return NextResponse.json(
              { error: "Invalid request payload" },
              { status: 400 }
            );
          }
          parsedBody = validation.data;
        }
      }

      return await handler({
        request,
        admin: auth.admin,
        body: parsedBody as TBody,
      });
    } catch (err) {
      if (err instanceof AdminApiError) {
        return NextResponse.json({ error: err.message }, { status: err.status });
      }
      console.error("Admin API route error");
      return NextResponse.json(
        { error: "An unexpected error occurred" },
        { status: 500 }
      );
    }
  };
}
