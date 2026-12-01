import crypto from "crypto";

/**
 * Generates collision-resistant text IDs for application tables.
 * Follows the pattern `${prefix}_${randomHex}` or standard UUID.
 */
export function generateId(prefix?: string): string {
  const randomBytes = crypto.randomBytes(12).toString("hex");
  if (prefix) {
    return `${prefix}_${randomBytes}`;
  }
  return randomBytes;
}
