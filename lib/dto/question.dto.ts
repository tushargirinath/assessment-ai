export interface McqOptionPreviewDTO {
  key: string;
  text: string;
}

export interface McqQuestionPreviewDTO {
  id: string;
  sequence: number;
  kind: "MCQ";
  skillId: string;
  skillName: string;
  text: string;
  difficulty: string;
  options: McqOptionPreviewDTO[];
  markedForReview?: boolean;
}

export interface CodingTestCasePublicDTO {
  name: string;
  input: any;
  expectedOutput: any;
}

export interface CodingQuestionPreviewDTO {
  id: string;
  sequence: number;
  kind: "CODING";
  skillId: string;
  skillName: string;
  title: string;
  difficulty: string;
  language: string;
  problemStatement?: string;
}

export type AssessmentQuestionPreviewDTO = McqQuestionPreviewDTO | CodingQuestionPreviewDTO;

/**
 * Builds a question preview DTO using an explicit whitelist of safe fields (Amendment 8 & Phase 5).
 * Never mutates or deletes fields from the snapshot object.
 * Absolutely guarantees no is_correct, explanation, hidden tests, or referenceSolution leak.
 */
export function buildQuestionPreviewDTO(aq: {
  id: string;
  sequence: number;
  kind?: string;
  skillId: string;
  skill?: { name: string } | null;
  snapshot: any;
  markedForReview?: boolean;
}): AssessmentQuestionPreviewDTO {
  const snap = typeof aq.snapshot === "string" ? JSON.parse(aq.snapshot) : aq.snapshot || {};
  const isCoding = aq.kind === "CODING" || snap.language !== undefined;

  if (isCoding) {
    return {
      id: aq.id,
      sequence: aq.sequence,
      kind: "CODING",
      skillId: aq.skillId,
      skillName: aq.skill?.name || "General",
      title: String(snap.title || "Coding Challenge"),
      difficulty: String(snap.difficulty || "MEDIUM"),
      language: String(snap.language || "javascript"),
      problemStatement: snap.problemStatement ? String(snap.problemStatement) : undefined,
    };
  }

  const rawOptions = Array.isArray(snap.options) ? snap.options : [];

  return {
    id: aq.id,
    sequence: aq.sequence,
    kind: "MCQ",
    skillId: aq.skillId,
    skillName: aq.skill?.name || "General",
    text: String(snap.text || ""),
    difficulty: String(snap.difficulty || "MEDIUM"),
    options: rawOptions.map((opt: any) => ({
      key: String(opt.key || ""),
      text: String(opt.text || ""),
    })),
    markedForReview: Boolean(aq.markedForReview),
  };
}

export interface CodingQuestionTakeDTO {
  id: string;
  sequence: number;
  kind: "CODING";
  skillId: string;
  skillName: string;
  title: string;
  problemStatement: string;
  difficulty: string;
  language: string;
  functionName: string;
  starterCode: string;
  constraints?: string | null;
  publicTestCases: CodingTestCasePublicDTO[];
  savedCode?: string | null;
  submissionResult?: {
    passedCount: number;
    failedCount: number;
    total: number;
    isCorrect: boolean;
  } | null;
  markedForReview?: boolean;
}

/**
 * Builds a sanitized CodingQuestionTakeDTO whitelisting ONLY public fields.
 * Explicitly excludes hidden tests, hidden inputs, expected outputs, and referenceSolution.
 */
export function buildCodingQuestionTakeDTO(
  aq: {
    id: string;
    sequence: number;
    skillId: string;
    skill?: { name: string } | null;
    snapshot: any;
    markedForReview?: boolean;
  },
  savedCode?: string | null,
  submissionResult?: {
    passedCount: number;
    failedCount: number;
    total: number;
    isCorrect: boolean;
  } | null,
  markedForReview?: boolean
): CodingQuestionTakeDTO {
  const snap = typeof aq.snapshot === "string" ? JSON.parse(aq.snapshot) : aq.snapshot || {};
  const allTests = Array.isArray(snap.testCases) ? snap.testCases : [];

  // Whitelist PUBLIC test cases only
  const publicTestCases: CodingTestCasePublicDTO[] = allTests
    .filter((tc: any) => tc.visibility === "PUBLIC")
    .map((tc: any) => {
      let parsedInput = tc.input;
      if (typeof parsedInput === "string") {
        try {
          parsedInput = JSON.parse(parsedInput);
        } catch {
          // keep as string
        }
      }
      let parsedExpected = tc.expectedOutput;
      if (typeof parsedExpected === "string") {
        try {
          parsedExpected = JSON.parse(parsedExpected);
        } catch {
          // keep as string
        }
      }
      return {
        name: String(tc.name || "Test Case"),
        input: parsedInput,
        expectedOutput: parsedExpected,
      };
    });

  return {
    id: aq.id,
    sequence: aq.sequence,
    kind: "CODING",
    skillId: aq.skillId,
    skillName: aq.skill?.name || "General",
    title: String(snap.title || "Coding Challenge"),
    problemStatement: String(snap.problemStatement || ""),
    difficulty: String(snap.difficulty || "MEDIUM"),
    language: String(snap.language || "javascript"),
    functionName: String(snap.functionName || snap.function_name || "solution"),
    starterCode: String(snap.starterCode || snap.starter_code || ""),
    constraints: snap.constraints ? String(snap.constraints) : null,
    publicTestCases,
    savedCode: savedCode || null,
    submissionResult: submissionResult || null,
    markedForReview: Boolean(markedForReview ?? aq.markedForReview),
  };
}

export interface TakeAssessmentResponseDTO {
  assessment: {
    id: string;
    flow: string;
    mode?: string;
    difficulty: string;
    requestedCount: number;
    startedAt: string | null;
    timeLimitSeconds?: number | null;
    deadlineAt?: string | null;
    serverNow: string;
  };
  questions: (McqQuestionPreviewDTO | CodingQuestionTakeDTO)[];
  savedAnswers: Record<string, string>; // questionId -> selectedOptionKey (MCQ) or submittedCode (Coding)
  markedForReview?: Record<string, boolean>; // questionId -> boolean
}

export interface CodingRunResponseDTO {
  results: {
    name: string;
    input: any;
    expectedOutput: any;
    actual: any;
    passed: boolean;
    error: string | null;
    runtimeMs: number;
  }[];
  overallRuntimeMs: number;
}

export interface CodingSubmitResponseDTO {
  passedCount: number;
  failedCount: number;
  total: number;
  isCorrect: boolean;
}

export interface SkillScoreDTO {
  skillId: string;
  skillName: string;
  correct: number;
  total: number;
  percentage: number;
}

export interface AssessmentResultDTO {
  id: string;
  score: number;
  total: number;
  percentage: number;
  completedAt: string;
  skillScores: SkillScoreDTO[];
}
