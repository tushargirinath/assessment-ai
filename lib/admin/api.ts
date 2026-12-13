import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AdminRole, AdminUser, requireAdminApi } from "@/lib/admin/auth";
import { checkAdminWriteRateLimit } from "@/lib/rate-limit";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface AdminRouteOptions<TBody = unknown> {
  minRole?: AdminRole;
  schema?: z.ZodType<TBody, z.ZodTypeDef, unknown>;
  contentType?: "json" | "multipart";
  maxBodyBytes?: number;
  allowAal1?: boolean;
}

export interface AdminRouteContext<TBody = unknown, TParams = Record<string, string>> {
  request: NextRequest;
  admin: AdminUser;
  body: TBody;
  params: TParams;
}

export class AdminApiError extends Error {
  status: number;
  data?: unknown;
  constructor(message: string, status: number = 400, data?: unknown) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.data = data;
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
export function adminRoute<TBody = unknown, TParams = Record<string, string>>(
  handler: (ctx: AdminRouteContext<TBody, TParams>) => Promise<NextResponse>,
  options: AdminRouteOptions<TBody> = {}
): {
  (request: NextRequest): Promise<NextResponse>;
  (request: NextRequest, routeContext: { params: Promise<TParams> }): Promise<NextResponse>;
} {
  return async (
    request: NextRequest,
    routeContext?: { params: Promise<TParams> }
  ): Promise<NextResponse> => {
    try {
      const auth = await requireAdminApi(options.minRole, {
        allowAal1: options.allowAal1,
      });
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
        const expectedMode = options.contentType ?? "json";

        if (expectedMode === "multipart") {
          if (!contentType.toLowerCase().includes("multipart/form-data")) {
            return NextResponse.json(
              { error: "Content-Type must be multipart/form-data" },
              { status: 400 }
            );
          }
          if (
            options.maxBodyBytes &&
            Number.isFinite(contentLength) &&
            contentLength > options.maxBodyBytes
          ) {
            return NextResponse.json(
              { error: "Uploaded file exceeds maximum allowed size" },
              { status: 413 }
            );
          }
        } else {
          const expectsBody = contentLength > 0 || hasTransferEncoding || Boolean(options.schema);

          if (expectsBody && !contentType.toLowerCase().includes("application/json")) {
            return NextResponse.json(
              { error: "Content-Type must be application/json" },
              { status: 400 }
            );
          }
        }

        const rateCheck = await checkAdminWriteRateLimit(auth.admin.userId);
        if (!rateCheck.allowed) {
          return NextResponse.json(
            { error: "Too many requests. Please wait before trying again." },
            { status: 429 }
          );
        }

        if (options.schema && (options.contentType ?? "json") === "json") {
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

      const resolvedParams = routeContext?.params
        ? await routeContext.params
        : ({} as TParams);

      return await handler({
        request,
        admin: auth.admin,
        body: parsedBody as TBody,
        params: resolvedParams,
      });
    } catch (err) {
      if (err instanceof AdminApiError) {
        return NextResponse.json(
          err.data !== undefined ? { error: err.message, ...(err.data as object) } : { error: err.message },
          { status: err.status }
        );
      }
      console.error("Admin API route error");
      return NextResponse.json(
        { error: "An unexpected error occurred" },
        { status: 500 }
      );
    }
  };
}
