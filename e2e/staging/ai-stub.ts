import http from "node:http";
import type { AddressInfo } from "node:net";

export interface AiStubHandle {
  url: string;
  close: () => Promise<void>;
  setMode: (mode: "ok" | "fail") => void;
}

export async function startAiStub(secret: string): Promise<AiStubHandle> {
  let mode: "ok" | "fail" = "ok";

  const server = http.createServer(async (req, res) => {
    const url = (req.url || "/").split("?")[0];
    const method = req.method || "GET";

    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (method === "GET" && url === "/health") {
      return send(200, {
        status: "ok",
        service: "assessment-ai-stub",
        timestamp: new Date().toISOString(),
      });
    }
    if (method === "GET" && url === "/health/ai") {
      return send(200, {
        status: "ok",
        activeModel: "stub-model",
        timestamp: new Date().toISOString(),
      });
    }
    if (method === "GET" && url === "/health/runner") {
      return send(200, { ready: mode === "ok", mode: "stub" });
    }

    const reqSecret = req.headers["x-ai-secret"];
    if (!secret || reqSecret !== secret) {
      return send(401, { detail: "Invalid or missing X-AI-Secret header" });
    }

    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    let payload: Record<string, any> = {};
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      payload = {};
    }

    if (method === "POST" && url === "/__stub/mode") {
      mode = payload.mode === "fail" ? "fail" : "ok";
      return send(200, { mode });
    }

    if (mode === "fail") {
      return send(503, { detail: "AI stub failure mode active" });
    }

    if (method === "POST" && url === "/v1/jd/generate") {
      const jt = String(payload.jobTitle || "Software Engineer");
      return send(200, {
        title: `${jt} - Stubbed JD`,
        content: `We are looking for a ${jt} with strong engineering fundamentals, problem-solving skills, and experience shipping reliable systems in production.`,
        llmRequestsMade: 1,
      });
    }

    if (method === "POST" && url === "/v1/skills/extract") {
      const candidates = Array.isArray(payload.candidateSkills)
        ? payload.candidateSkills
        : [];
      return send(200, {
        skillIds: candidates.slice(0, 3).map((s: { id: string }) => s.id),
        llmRequestsMade: 1,
      });
    }

    if (method === "POST" && url === "/v1/questions/generate") {
      const count = Math.max(1, Math.min(20, Number(payload.count || 1)));
      const skills = Array.isArray(payload.skills) && payload.skills.length > 0
        ? payload.skills
        : [{ id: "skill-python", name: "Python" }];
      const questions = Array.from({ length: count }, (_, i) => {
        const sk = skills[i % skills.length];
        return {
          skillId: sk.id,
          question: `Stubbed AI question ${i + 1} for ${sk.name}: which statement is accurate?`,
          options: [
            { text: "Option A (correct stub answer)", isCorrect: true },
            { text: "Option B (distractor)", isCorrect: false },
            { text: "Option C (distractor)", isCorrect: false },
            { text: "Option D (distractor)", isCorrect: false },
          ],
          explanation: "Stubbed explanation.",
        };
      });
      return send(200, { questions, llmRequestsMade: 1 });
    }

    if (method === "POST" && url === "/v1/coding/generate") {
      const count = Math.max(1, Math.min(5, Number(payload.count || 1)));
      const skills = Array.isArray(payload.skills) && payload.skills.length > 0
        ? payload.skills
        : [{ id: "skill-python", name: "Python" }];
      const challenges = Array.from({ length: count }, (_, i) => ({
        skillId: skills[i % skills.length].id,
        title: `Stubbed Challenge ${i + 1}`,
        problemStatement: "Return the sum of two numbers a and b.",
        difficulty: payload.difficulty || "MEDIUM",
        language: "python",
        functionName: "solve",
        starterCode: "def solve(a, b):\n    return a + b\n",
        constraints: "1 <= a, b <= 100",
        referenceSolution: "def solve(a, b):\n    return a + b\n",
        testCases: [
          { name: "Public 1", input: [1, 2], expectedOutput: 3, visibility: "PUBLIC" },
          { name: "Hidden 1", input: [10, 20], expectedOutput: 30, visibility: "HIDDEN" },
        ],
      }));
      return send(200, { challenges, llmRequestsMade: 1 });
    }

    if (method === "POST" && url === "/v1/report/generate") {
      return send(200, {
        summary: "Stubbed performance summary for staging E2E verification.",
        strengths: [{ skill: "Core", insight: "Solid baseline accuracy." }],
        improvements: [
          {
            skill: "Practice",
            insight: "Continue practicing timed scenarios.",
            focusActions: ["Review edge cases."],
          },
        ],
        nextSteps: ["Attempt a follow-up assessment."],
        llmRequestsMade: 1,
      });
    }

    if (method === "POST" && url === "/v1/coding/execute") {
      const tests = Array.isArray(payload.tests) ? payload.tests : [];
      const code = String(payload.code || "");
      const shouldFail = code.includes("FAIL_TEST");
      return send(200, {
        results: tests.map((t: { name?: string; expectedOutput?: unknown }, idx: number) => ({
          name: t.name || `Test ${idx + 1}`,
          passed: !shouldFail,
          actual: shouldFail ? null : t.expectedOutput,
          expected: t.expectedOutput,
          error: shouldFail ? "Stubbed assertion failure" : null,
          runtimeMs: 4,
        })),
        overallRuntimeMs: 8,
        timedOut: false,
        runnerError: null,
      });
    }

    return send(404, { detail: "Not found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    setMode: (m) => {
      mode = m;
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}
