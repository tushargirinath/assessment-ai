import crypto from "node:crypto";
import { NextResponse } from "next/server";

/**
 * Shared 500 handler for candidate-facing route handlers.
 * Never exposes internal err.message or stack traces to the client,
 * and logs only the context label, error class name, and short errorId.
 */
export function candidateServerError(
  err: unknown,
  contextLabel: string,
  fallbackMessage = "An unexpected error occurred. Please try again."
): NextResponse {
  const errorId = crypto.randomBytes(4).toString("hex");
  const errName = err instanceof Error ? err.name : "UnknownError";
  console.error(`[${contextLabel}] errorId=${errorId} type=${errName}`);
  return NextResponse.json(
    { error: fallbackMessage, errorId },
    { status: 500 }
  );
}
