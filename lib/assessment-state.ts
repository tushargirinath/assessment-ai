export const ASSESSMENT_STATUSES = [
  "CONFIGURING",
  "GENERATED",
  "PREVIEW",
  "IN_PROGRESS",
  "COMPLETED",
  "ABANDONED",
] as const;

export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

const VALID_TRANSITIONS: Record<AssessmentStatus, readonly AssessmentStatus[]> = {
  CONFIGURING: ["GENERATED", "PREVIEW", "ABANDONED"],
  GENERATED: ["IN_PROGRESS", "ABANDONED"],
  PREVIEW: ["IN_PROGRESS", "ABANDONED"],
  IN_PROGRESS: ["COMPLETED", "ABANDONED"],
  COMPLETED: [],
  ABANDONED: [],
};

export function canTransition(current: string, next: string): boolean {
  const allowed = VALID_TRANSITIONS[current as AssessmentStatus];
  if (!allowed) return false;
  return allowed.includes(next as AssessmentStatus);
}

export function assertValidTransition(current: string, next: string): void {
  if (!canTransition(current, next)) {
    throw new Error(`Invalid status transition from '${current}' to '${next}'`);
  }
}

export function canConfigure(status: string): boolean {
  return status === "CONFIGURING";
}

export function canGenerate(status: string): boolean {
  return status === "CONFIGURING";
}

export function canReplace(status: string): boolean {
  return status === "PREVIEW";
}

export function canStart(status: string): boolean {
  return status === "PREVIEW" || status === "GENERATED";
}

export function canAnswer(status: string): boolean {
  return status === "IN_PROGRESS";
}

export function canSubmit(status: string): boolean {
  return status === "IN_PROGRESS" || status === "COMPLETED"; // Completed allowed for idempotency
}

export function canAbandon(status: string): boolean {
  return status !== "COMPLETED" && status !== "ABANDONED";
}
