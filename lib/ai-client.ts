import { z } from "zod";
import {
  checkDailyAiQuota,
  DailyAiQuotaExceededError,
  getDailyAiQuotaStatus,
  incrementDailyAiQuota,
} from "@/lib/ai-quota";

export class AiServiceError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number = 500) {
    super(message);
    this.name = "AiServiceError";
    this.statusCode = statusCode;
  }
}

export function getAiServiceUrl(): string {
  const url = process.env.AI_SERVICE_URL?.trim().replace(/\/+$/, "");
  if (!url) {
    throw new AiServiceError("AI_SERVICE_URL is not configured", 500);
  }
  if (process.env.NODE_ENV === "production" && !url.startsWith("https://")) {
    throw new AiServiceError("AI_SERVICE_URL must use HTTPS in production", 500);
  }
  return url;
}

function getAiServiceSecret(): string {
  const secret = process.env.AI_SERVICE_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new AiServiceError("AI_SERVICE_SECRET is not configured", 500);
    }
    return "dev-ai-secret-assessment-ai-2026";
  }
  return secret;
}

export function mapSafeAiErrorMessage(statusOrError: number | unknown, rawDetail?: string): string {
  let status = 500;
  let detail = rawDetail || "";

  if (typeof statusOrError === "number") {
    status = statusOrError;
  } else if (statusOrError && typeof statusOrError === "object") {
    if ("statusCode" in statusOrError && typeof (statusOrError as any).statusCode === "number") {
      status = (statusOrError as any).statusCode;
    } else if ("status" in statusOrError && typeof (statusOrError as any).status === "number") {
      status = (statusOrError as any).status;
    }
    if ("message" in statusOrError && typeof (statusOrError as any).message === "string") {
      const msg = (statusOrError as any).message;
      if (!detail) detail = msg;
      if (status === 500) {
        if (msg.includes("429")) status = 429;
        else if (msg.includes("402")) status = 402;
        else if (msg.includes("503")) status = 503;
        else if (msg.includes("502")) status = 502;
        else if (msg.includes("504")) status = 504;
      }
    }
  }

  if (detail && detail.includes("daily free AI quota")) {
    return "The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work.";
  }
  if (status === 402) {
    return "The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work.";
  }
  if (status === 429) {
    return "The AI service is experiencing high demand. Please wait a moment before trying again.";
  }
  if (status === 502 || status === 503 || status === 504) {
    return "The AI service is temporarily unavailable. Please try again in a few moments.";
  }
  return "An error occurred while generating questions. Please try again.";
}

const GenerateJdResponseSchema = z.object({
  title: z.string().min(2),
  content: z.string().min(50),
  llmRequestsMade: z.number().int().nonnegative().optional(),
});

const ExtractSkillsResponseSchema = z.object({
  skillIds: z.array(z.string()),
  llmRequestsMade: z.number().int().nonnegative().optional(),
});

const AdminAnalyzeSkillsResponseSchema = z.object({
  matchedSkillIds: z.array(z.string()),
  proposed: z.array(
    z.object({
      name: z.string(),
      reason: z.string(),
    })
  ),
  llmRequestsMade: z.number().int().nonnegative().optional(),
});

export class AdminAiCallError extends AiServiceError {
  llmRequestsMade?: number;
  constructor(message: string, statusCode: number = 500, llmRequestsMade?: number) {
    super(message, statusCode);
    this.name = "AdminAiCallError";
    this.llmRequestsMade = llmRequestsMade;
  }
}

export const GeneratedOptionSchema = z.object({
  text: z.string().min(1),
  isCorrect: z.boolean(),
});

export const GeneratedQuestionSchema = z.object({
  skillId: z.string().min(1),
  question: z.string().min(10),
  options: z.array(GeneratedOptionSchema).length(4),
  explanation: z.string().nullish(),
});

export const GenerateQuestionsResponseSchema = z.object({
  questions: z.array(GeneratedQuestionSchema),
  llmRequestsMade: z.number().int().nonnegative().optional(),
});

export type GeneratedQuestion = z.infer<typeof GeneratedQuestionSchema>;

export const CodingTestCaseGeneratedSchema = z.object({
  name: z.string(),
  input: z.array(z.any()),
  expectedOutput: z.any(),
  visibility: z.enum(["PUBLIC", "HIDDEN"]),
});

export const GeneratedCodingChallengeSchema = z.object({
  title: z.string().min(3),
  problemStatement: z.string().min(20),
  skillId: z.string(),
  difficulty: z.string(),
  language: z.enum(["python", "javascript"]),
  functionName: z.string().min(1),
  starterCode: z.string().min(10),
  constraints: z.string().nullish(),
  testCases: z.array(CodingTestCaseGeneratedSchema).min(4),
  referenceSolution: z.string().min(10),
});

export type GeneratedCodingChallenge = z.infer<typeof GeneratedCodingChallengeSchema>;

export const GenerateCodingChallengesResponseSchema = z.object({
  challenges: z.array(GeneratedCodingChallengeSchema),
  llmRequestsMade: z.number().int().nonnegative().optional(),
});

export const ExecuteCodingResultItemSchema = z.object({
  name: z.string().nullish(),
  passed: z.boolean(),
  actual: z.any().nullish(),
  expected: z.any().nullish(),
  error: z.string().nullish(),
  runtimeMs: z.number(),
});

export type ExecuteCodingResultItem = z.infer<typeof ExecuteCodingResultItemSchema>;

export const ExecuteCodingResponseSchema = z.object({
  results: z.array(ExecuteCodingResultItemSchema),
  overallRuntimeMs: z.number(),
  timedOut: z.boolean().default(false),
  runnerError: z.string().nullish(),
});

export type ExecuteCodingResponse = z.infer<typeof ExecuteCodingResponseSchema>;

export const StrengthItemSchema = z.object({
  skill: z.string(),
  insight: z.string(),
});

export const ImprovementItemSchema = z.object({
  skill: z.string(),
  insight: z.string(),
  focusActions: z.array(z.string()),
});

export const GenerateReportResponseSchema = z.object({
  summary: z.string(),
  strengths: z.array(StrengthItemSchema),
  improvements: z.array(ImprovementItemSchema),
  nextSteps: z.array(z.string()),
  llmRequestsMade: z.number().int().nonnegative().optional(),
});

export type GenerateReportResponse = z.infer<typeof GenerateReportResponseSchema>;

export interface CandidateSkillInput {
  id: string;
  name: string;
  normalizedName: string;
}

const DEFAULT_AI_TIMEOUT_MS = 90_000; // 90s to accommodate free Render cold starts

async function postAiService<T>(
  path: string,
  body: unknown,
  schema: z.ZodType<T, z.ZodTypeDef, any>,
  options: { timeoutMs?: number; usesLlmQuota?: boolean } = {}
): Promise<T> {
  const { timeoutMs = DEFAULT_AI_TIMEOUT_MS, usesLlmQuota = true } = options;

  if (usesLlmQuota) {
    try {
      await checkDailyAiQuota();
    } catch (err) {
      if (err instanceof DailyAiQuotaExceededError) {
        throw new AiServiceError(err.message, 402);
      }
      throw err;
    }
  }

  const baseUrl = getAiServiceUrl();
  const secret = getAiServiceSecret();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AI-Secret": secret,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      let errorDetail = `AI Service responded with status ${res.status}`;
      try {
        const errData = await res.json();
        if (errData.detail) errorDetail = errData.detail;
      } catch {
        // ignore parsing error
      }
      throw new AiServiceError(mapSafeAiErrorMessage(res.status, errorDetail), res.status);
    }

    const json = await res.json();
    const parsed = schema.parse(json);

    if (usesLlmQuota) {
      const headerReqs = Number(res.headers.get("X-LLM-Requests-Made") || 0);
      const bodyReqs =
        parsed && typeof parsed === "object" && "llmRequestsMade" in parsed
          ? Number((parsed as any).llmRequestsMade || 0)
          : 0;
      const requestsMade = Math.max(headerReqs, bodyReqs);
      if (requestsMade > 0) {
        await incrementDailyAiQuota(requestsMade).catch(() => {
          // Do not fail the user request if quota telemetry write fails
        });
      }
    }

    return parsed;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new AiServiceError(
        "Preparing the question generator, this can take up to a minute. Please try again.",
        504
      );
    }
    if (err instanceof AiServiceError) {
      throw err;
    }
    throw new AiServiceError(mapSafeAiErrorMessage(err), 500);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Server-only client for the FastAPI AI microservice.
 * Enforces X-AI-Secret header, HTTPS in production, timeouts, DB quota tracking, and Zod validation.
 */
export const aiClient = {
  async generateJd(params: {
    jobTitle: string;
    area: string;
    experienceLevel: string;
  }): Promise<{ title: string; content: string }> {
    return postAiService("/v1/jd/generate", params, GenerateJdResponseSchema, {
      timeoutMs: 90_000,
      usesLlmQuota: true,
    });
  },

  async extractSkills(params: {
    jdText: string;
    candidateSkills: CandidateSkillInput[];
  }): Promise<{ skillIds: string[] }> {
    return postAiService("/v1/skills/extract", params, ExtractSkillsResponseSchema, {
      timeoutMs: 60_000,
      usesLlmQuota: true,
    });
  },

  async generateQuestions(params: {
    count: number;
    difficulty: string;
    experienceLevel?: string | null;
    jobTitle?: string | null;
    skills: Array<{ id: string; name: string }>;
    existingQuestionTexts?: string[];
  }): Promise<{ questions: GeneratedQuestion[] }> {
    return postAiService("/v1/questions/generate", params, GenerateQuestionsResponseSchema, {
      timeoutMs: 90_000,
      usesLlmQuota: true,
    });
  },

  async executeCoding(params: {
    language: "python" | "javascript";
    code: string;
    functionName: string;
    tests: Array<{ name?: string; input: any; expectedOutput: any }>;
  }): Promise<ExecuteCodingResponse> {
    return postAiService("/v1/coding/execute", params, ExecuteCodingResponseSchema, {
      timeoutMs: 25_000,
      usesLlmQuota: false,
    });
  },

  async generateCodingChallenges(params: {
    count: number;
    difficulty: string;
    experienceLevel?: string | null;
    jobTitle?: string | null;
    skills: Array<{ id: string; name: string }>;
    existingTitles?: string[];
  }): Promise<{ challenges: GeneratedCodingChallenge[] }> {
    return postAiService("/v1/coding/generate", params, GenerateCodingChallengesResponseSchema, {
      timeoutMs: 90_000,
      usesLlmQuota: true,
    });
  },

  async generateReport(params: {
    jobTitle?: string | null;
    area?: string | null;
    difficulty: string;
    experienceLevel?: string | null;
    score: number;
    total: number;
    percentage: number;
    timeTakenSeconds?: number | null;
    skills: Array<{
      skillId: string;
      skillName: string;
      correct: number;
      total: number;
      percentage: number;
    }>;
  }): Promise<GenerateReportResponse> {
    return postAiService("/v1/report/generate", params, GenerateReportResponseSchema, {
      timeoutMs: 60_000,
      usesLlmQuota: true,
    });
  },

  async getQuotaStatus() {
    try {
      return await getDailyAiQuotaStatus();
    } catch {
      return {
        freeTierMode: true,
        requestsToday: 0,
        dailyLimit: 40,
        requestsThisMinute: 0,
        minuteLimit: 15,
        resetAt: "00:00 UTC (5:30 AM IST)",
      };
    }
  },

  async warmUp(): Promise<{ ok: boolean }> {
    try {
      const baseUrl = getAiServiceUrl();
      const res = await fetch(`${baseUrl}/health`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      return { ok: res.ok };
    } catch {
      return { ok: false };
    }
  },
};

async function postAdminAiService<T>(
  path: string,
  body: unknown,
  schema: z.ZodType<T>,
  timeoutMs = 55_000
): Promise<T> {
  const baseUrl = getAiServiceUrl();
  const secret = getAiServiceSecret();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AI-Secret": secret,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timeout);
    const isAbort =
      err instanceof Error && err.name === "AbortError";
    throw new AdminAiCallError(
      isAbort
        ? "The AI service timed out. Please try again."
        : "Unable to reach the AI service right now.",
      503
    );
  }
  clearTimeout(timeout);

  const headerReqsRaw = res.headers.get("X-LLM-Requests-Made");
  const headerReqs =
    headerReqsRaw && /^\d+$/.test(headerReqsRaw)
      ? parseInt(headerReqsRaw, 10)
      : undefined;

  if (!res.ok) {
    throw new AdminAiCallError(
      mapSafeAiErrorMessage(res.status),
      res.status >= 500 ? 502 : res.status,
      headerReqs
    );
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new AdminAiCallError(
      "The AI service returned an invalid response. Please try again.",
      502,
      headerReqs
    );
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new AdminAiCallError(
      "The AI service returned an unexpected response format. Please try again.",
      502,
      headerReqs
    );
  }
  return parsed.data;
}

export async function adminGenerateJd(params: {
  jobTitle: string;
  area: string;
  experienceLevel: "JUNIOR" | "MID" | "SENIOR";
}): Promise<{ title: string; content: string; llmRequestsMade: number }> {
  const data = await postAdminAiService(
    "/v1/jd/generate",
    params,
    GenerateJdResponseSchema
  );
  return {
    title: data.title,
    content: data.content,
    llmRequestsMade: data.llmRequestsMade ?? 1,
  };
}

export async function adminAnalyzeSkills(params: {
  jdText: string;
  candidateSkills: Array<{ id: string; name: string }>;
  maxProposals: number;
}): Promise<{
  matchedSkillIds: string[];
  proposed: Array<{ name: string; reason: string }>;
  llmRequestsMade: number;
}> {
  const data = await postAdminAiService(
    "/v1/admin/skills/analyze",
    params,
    AdminAnalyzeSkillsResponseSchema
  );
  return {
    matchedSkillIds: data.matchedSkillIds,
    proposed: data.proposed,
    llmRequestsMade: data.llmRequestsMade ?? 1,
  };
}

export async function adminGenerateQuestions(params: {
  count: number;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  experienceLevel?: string | null;
  jobTitle?: string | null;
  skills: Array<{ id: string; name: string }>;
  existingQuestionTexts?: string[];
}): Promise<{ questions: GeneratedQuestion[]; llmRequestsMade: number }> {
  const data = await postAdminAiService(
    "/v1/questions/generate",
    params,
    GenerateQuestionsResponseSchema,
    90_000
  );
  return {
    questions: data.questions,
    llmRequestsMade: data.llmRequestsMade ?? 1,
  };
}

export async function adminExecuteCoding(params: {
  language: "python" | "javascript";
  code: string;
  functionName: string;
  tests: Array<{ name?: string; input: unknown; expectedOutput: unknown }>;
}): Promise<ExecuteCodingResponse> {
  const data = await postAdminAiService(
    "/v1/coding/execute",
    params,
    ExecuteCodingResponseSchema,
    25_000
  );
  return {
    ...data,
    timedOut: data.timedOut ?? false,
  };
}
