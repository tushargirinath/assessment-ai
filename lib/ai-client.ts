import { z } from "zod";

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || "http://localhost:8000";
const AI_SERVICE_SECRET = process.env.AI_SERVICE_SECRET || "dev-ai-secret-assessment-ai-2026";

export class AiServiceError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number = 500) {
    super(message);
    this.name = "AiServiceError";
    this.statusCode = statusCode;
  }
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
});

const ExtractSkillsResponseSchema = z.object({
  skillIds: z.array(z.string()),
});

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
});

export type GenerateReportResponse = z.infer<typeof GenerateReportResponseSchema>;

export interface CandidateSkillInput {
  id: string;
  name: string;
  normalizedName: string;
}

/**
 * Server-only client for the FastAPI AI microservice.
 * Enforces X-AI-Secret header, timeouts, typed error handling, and Zod response validation.
 */
export const aiClient = {
  /**
   * Generates a Job Description via FastAPI /v1/jd/generate.
   */
  async generateJd(params: {
    jobTitle: string;
    area: string;
    experienceLevel: string;
  }): Promise<{ title: string; content: string }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);

    try {
      const res = await fetch(`${AI_SERVICE_URL}/v1/jd/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Secret": AI_SERVICE_SECRET,
        },
        body: JSON.stringify(params),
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
      return GenerateJdResponseSchema.parse(json);
    } catch (err: any) {
      if (err.name === "AbortError") {
        throw new AiServiceError("AI Service request timed out after 35 seconds", 504);
      }
      if (err instanceof AiServiceError) {
        throw err;
      }
      throw new AiServiceError(`Failed to communicate with AI Service: ${err?.message || "Unknown error"}`, 500);
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Extracts skills from JD text via FastAPI /v1/skills/extract.
   */
  async extractSkills(params: {
    jdText: string;
    candidateSkills: CandidateSkillInput[];
  }): Promise<{ skillIds: string[] }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);

    try {
      const res = await fetch(`${AI_SERVICE_URL}/v1/skills/extract`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Secret": AI_SERVICE_SECRET,
        },
        body: JSON.stringify(params),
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
      return ExtractSkillsResponseSchema.parse(json);
    } catch (err: any) {
      if (err.name === "AbortError") {
        throw new AiServiceError("AI Service request timed out after 35 seconds", 504);
      }
      if (err instanceof AiServiceError) {
        throw err;
      }
      throw new AiServiceError(`Failed to communicate with AI Service: ${err?.message || "Unknown error"}`, 500);
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Generates MCQ assessment questions via FastAPI /v1/questions/generate.
   */
  async generateQuestions(params: {
    count: number;
    difficulty: string;
    experienceLevel?: string | null;
    jobTitle?: string | null;
    skills: { id: string; name: string }[];
    existingQuestionTexts?: string[];
  }): Promise<{ questions: GeneratedQuestion[] }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);

    try {
      const res = await fetch(`${AI_SERVICE_URL}/v1/questions/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Secret": AI_SERVICE_SECRET,
        },
        body: JSON.stringify(params),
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
      return GenerateQuestionsResponseSchema.parse(json);
    } catch (err: any) {
      if (err.name === "AbortError") {
        throw new AiServiceError("AI Service request timed out after 45 seconds", 504);
      }
      if (err instanceof AiServiceError) {
        throw err;
      }
      throw new AiServiceError(`Failed to communicate with AI Service: ${err?.message || "Unknown error"}`, 500);
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Executes code against test cases via FastAPI /v1/coding/execute.
   */
  async executeCoding(params: {
    language: string;
    code: string;
    functionName: string;
    tests: { name?: string | null; input: any; expectedOutput: any }[];
  }): Promise<ExecuteCodingResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);

    try {
      const res = await fetch(`${AI_SERVICE_URL}/v1/coding/execute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Secret": AI_SERVICE_SECRET,
        },
        body: JSON.stringify(params),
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
      return ExecuteCodingResponseSchema.parse(json);
    } catch (err: any) {
      if (err.name === "AbortError") {
        throw new AiServiceError("AI Service execution timed out after 25 seconds", 504);
      }
      if (err instanceof AiServiceError) {
        throw err;
      }
      throw new AiServiceError(`Failed to communicate with AI Service: ${err?.message || "Unknown error"}`, 500);
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Generates coding challenges via FastAPI /v1/coding/generate.
   */
  async generateCodingChallenges(params: {
    count: number;
    difficulty: string;
    experienceLevel?: string | null;
    jobTitle?: string | null;
    skills: { id: string; name: string }[];
    existingTitles?: string[];
  }): Promise<{ challenges: GeneratedCodingChallenge[] }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);

    try {
      const res = await fetch(`${AI_SERVICE_URL}/v1/coding/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Secret": AI_SERVICE_SECRET,
        },
        body: JSON.stringify(params),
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
      return GenerateCodingChallengesResponseSchema.parse(json);
    } catch (err: any) {
      if (err.name === "AbortError") {
        throw new AiServiceError("AI Service request timed out after 45 seconds", 504);
      }
      if (err instanceof AiServiceError) {
        throw err;
      }
      throw new AiServiceError(`Failed to communicate with AI Service: ${err?.message || "Unknown error"}`, 500);
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Generates executive candidate report based strictly on aggregates via FastAPI /v1/report/generate.
   */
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
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);

    try {
      const res = await fetch(`${AI_SERVICE_URL}/v1/report/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Secret": AI_SERVICE_SECRET,
        },
        body: JSON.stringify(params),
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
      return GenerateReportResponseSchema.parse(json);
    } catch (err: any) {
      if (err.name === "AbortError") {
        throw new AiServiceError("AI Service request timed out after 20 seconds", 504);
      }
      if (err instanceof AiServiceError) {
        throw err;
      }
      throw new AiServiceError(
        `Failed to communicate with AI Service: ${err?.message || "Unknown error"}`,
        500
      );
    } finally {
      clearTimeout(timeout);
    }
  },

  /**
   * Fetches safe diagnostic quota status without exposing secrets or API keys.
   */
  async getQuotaStatus(): Promise<{
    freeTierMode: boolean;
    requestsToday: number;
    dailyLimit: number;
    requestsThisMinute: number;
    minuteLimit: number;
    resetAt: string;
    activeModel?: string;
  }> {
    try {
      const res = await fetch(`${AI_SERVICE_URL}/health/ai`, {
        cache: "no-store",
      });
      if (!res.ok) {
        return {
          freeTierMode: true,
          requestsToday: 0,
          dailyLimit: 40,
          requestsThisMinute: 0,
          minuteLimit: 15,
          resetAt: "00:00 UTC (5:30 AM IST)",
        };
      }
      return await res.json();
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
};
