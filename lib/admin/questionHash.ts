import { createHash } from "node:crypto";
import type { CodingLanguage } from "@/lib/admin/dto/questions";

/**
 * Deterministic SHA-256 verification hash over language, functionName, referenceSolution,
 * and ordered canonical test cases. Unchanged by starterCode/title/constraints/links edits.
 */
export function computeCodingVerificationHash(params: {
  language: CodingLanguage;
  functionName: string;
  referenceSolution: string;
  testCases: Array<{
    name?: string | null;
    input: string;
    expectedOutput: string;
    visibility: "PUBLIC" | "HIDDEN";
    displayOrder: number;
  }>;
}): string {
  const ordered = [...params.testCases]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((tc) => ({
      name: tc.name ?? null,
      input: tc.input,
      expectedOutput: tc.expectedOutput,
      visibility: tc.visibility,
      displayOrder: tc.displayOrder,
    }));

  const payload = JSON.stringify({
    language: params.language,
    functionName: params.functionName,
    referenceSolution: params.referenceSolution.replace(/\r\n/g, "\n"),
    testCases: ordered,
  });

  return createHash("sha256").update(payload).digest("hex");
}
