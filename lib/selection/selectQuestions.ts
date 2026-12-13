import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  liveCodingQuestion,
  liveMcqQuestion,
  liveSkill,
} from "@/lib/catalog/visibility";

export type SelectionDbClient = PrismaClient | Prisma.TransactionClient;

export interface SelectQuestionsInput {
  userId: string;
  flow: "GENERAL" | "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING";
  categoryId: string;
  areaId: string;
  jobTitleId?: string | null;
  finalSkillIds: string[];
  userSelectedSkillIds?: string[];
  jdSkillIds?: string[];
  difficulty: string; // "EASY" | "MEDIUM" | "HARD"
  experienceLevel?: string | null;
  requestedCount: number;
  excludedQuestionIds?: string[];
  kind?: "MCQ" | "CODING";
}

export interface SelectedQuestionOption {
  key: string;
  text: string;
  isCorrect: boolean;
  displayOrder: number;
}

export interface SelectedTestCase {
  id: string;
  name: string | null;
  input: string;
  expectedOutput: string;
  visibility: "PUBLIC" | "HIDDEN";
  displayOrder: number;
}

export interface SelectedQuestionResult {
  libraryQuestionId: string;
  skillId: string;
  difficulty: string;
  // MCQ fields
  questionText?: string;
  explanation?: string | null;
  options?: SelectedQuestionOption[];
  // CODING fields
  title?: string;
  problemStatement?: string;
  language?: string;
  functionName?: string;
  starterCode?: string | null;
  constraints?: string | null;
  testCases?: SelectedTestCase[];
}

export interface SelectionEngineOutput {
  selectedQuestions: SelectedQuestionResult[];
  remainingCount: number;
  libraryQuestionsBySkill: Record<string, number>;
}

/**
 * Shuffles options for AI-generated questions and assigns keys A-D (Amendment 2).
 */
export function shuffleAiQuestionOptions(
  options: { text: string; isCorrect: boolean }[]
): { key: string; text: string; isCorrect: boolean }[] {
  const shuffled = [...options];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const keys = ["A", "B", "C", "D"];
  return shuffled.map((opt, idx) => ({
    key: keys[idx],
    text: opt.text,
    isCorrect: opt.isCorrect,
  }));
}

/**
 * Allocates remaining AI questions across skills with the largest library shortfall (Amendment 3).
 * Skills with zero library questions are prioritized.
 */
export function calculateAiSkillAllocation(
  remainingCount: number,
  finalSkillIds: string[],
  libraryQuestionsBySkill: Record<string, number>
): { skillId: string; count: number }[] {
  if (remainingCount <= 0 || finalSkillIds.length === 0) {
    return [];
  }

  // Track allocation per skill
  const allocation: Record<string, number> = {};
  for (const sid of finalSkillIds) {
    allocation[sid] = 0;
  }

  // Allocate 1 by 1 to skill with lowest current total (library + ai)
  for (let i = 0; i < remainingCount; i++) {
    let minSkill = finalSkillIds[0];
    let minTotal = (libraryQuestionsBySkill[minSkill] || 0) + allocation[minSkill];

    for (let j = 1; j < finalSkillIds.length; j++) {
      const sid = finalSkillIds[j];
      const total = (libraryQuestionsBySkill[sid] || 0) + allocation[sid];
      if (total < minTotal) {
        minTotal = total;
        minSkill = sid;
      }
    }

    allocation[minSkill] += 1;
  }

  return finalSkillIds
    .filter((sid) => allocation[sid] > 0)
    .map((sid) => ({ skillId: sid, count: allocation[sid] }));
}

/**
 * Centralized question selection engine.
 * Implements 30-day rule, tier priorities, round-robin skill allocation, and deduplication.
 */
export async function selectQuestions(
  input: SelectQuestionsInput,
  db: SelectionDbClient = prisma
): Promise<SelectionEngineOutput> {
  const {
    userId,
    flow,
    areaId,
    jobTitleId,
    finalSkillIds,
    userSelectedSkillIds = [],
    jdSkillIds = [],
    difficulty,
    requestedCount,
    excludedQuestionIds = [],
    kind = (flow === "CODING" ? "CODING" : "MCQ"),
  } = input;

  const excludedSet = new Set<string>(excludedQuestionIds);

  // Resolve active final skills if not provided (LIVE skills only)
  let activeFinalSkillIds = [...finalSkillIds];
  if (activeFinalSkillIds.length === 0) {
    if (jobTitleId) {
      const jtSkills = await db.jobTitleSkill.findMany({
        where: {
          jobTitleId,
          skill: { is: liveSkill },
        },
        select: { skillId: true },
      });
      activeFinalSkillIds = jtSkills.map((s) => s.skillId);
    }
    if (activeFinalSkillIds.length === 0 && areaId) {
      const areaSkills = await db.skill.findMany({
        where: { areaOfInterestId: areaId, ...liveSkill },
        select: { id: true },
      });
      activeFinalSkillIds = areaSkills.map((s) => s.id);
    }
  }

  // 1. Fetch user question history for 30-day rule lookup
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const userHistory = await db.userQuestionHistory.findMany({
    where: {
      userId,
      questionKind: kind,
    },
    select: {
      questionId: true,
      lastResult: true,
      lastCorrectAt: true,
    },
  });

  const historyMap = new Map<string, { lastResult: string; lastCorrectAt: Date | null }>();
  for (const h of userHistory) {
    historyMap.set(h.questionId, {
      lastResult: h.lastResult,
      lastCorrectAt: h.lastCorrectAt,
    });
  }

  // 2. Query candidate questions from database (LIVE + at least one LIVE skill; link tables only)
  let candidateQuestions: any[] = [];

  if (kind === "CODING") {
    // Flow 4 in CODING mode: Query LIVE coding questions linked to LIVE final skills
    candidateQuestions = await db.codingQuestion.findMany({
      where: {
        difficulty,
        ...liveCodingQuestion,
        id: { notIn: Array.from(excludedSet) },
        codingQuestionSkills: {
          some: {
            skillId: { in: activeFinalSkillIds },
            skill: { is: liveSkill },
          },
        },
      },
      select: {
        id: true,
        difficulty: true,
        title: true,
        problemStatement: true,
        language: true,
        functionName: true,
        starterCode: true,
        constraints: true,
        testCases: {
          orderBy: { displayOrder: "asc" },
          select: {
            id: true,
            name: true,
            input: true,
            expectedOutput: true,
            visibility: true,
            displayOrder: true,
          },
        },
        codingQuestionSkills: {
          where: {
            skill: { is: liveSkill },
          },
          select: {
            skillId: true,
            skill: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });
  } else if (flow === "GENERAL") {
    // Flow 1: Filter via question_areas link table, difficulty, and LIVE + LIVE skill
    candidateQuestions = await db.question.findMany({
      where: {
        difficulty,
        ...liveMcqQuestion,
        id: { notIn: Array.from(excludedSet) },
        question_areas: {
          some: {
            area_of_interest_id: areaId,
          },
        },
      },
      include: {
        questionOptions: {
          orderBy: { displayOrder: "asc" },
        },
        questionSkills: {
          where: {
            skill: { is: liveSkill },
          },
          include: { skill: true },
        },
      },
    });
  } else {
    // Flows 2-4: Filter by LIVE skills and difficulty (with question_job_titles / question_areas link-table fallbacks)
    candidateQuestions = await db.question.findMany({
      where: {
        difficulty,
        ...liveMcqQuestion,
        id: { notIn: Array.from(excludedSet) },
        OR: [
          {
            questionSkills: {
              some: {
                skillId: { in: activeFinalSkillIds },
                skill: { is: liveSkill },
              },
            },
          },
          ...(jobTitleId
            ? [
                {
                  question_job_titles: {
                    some: { job_title_id: jobTitleId },
                  },
                },
              ]
            : []),
          ...(areaId
            ? [
                {
                  question_areas: {
                    some: { area_of_interest_id: areaId },
                  },
                },
              ]
            : []),
        ],
      },
      include: {
        questionOptions: {
          orderBy: { displayOrder: "asc" },
        },
        questionSkills: {
          where: {
            skill: { is: liveSkill },
          },
          include: { skill: true },
        },
        ...(jobTitleId
          ? {
              question_job_titles: {
                where: { job_title_id: jobTitleId },
                select: { job_title_id: true },
              },
            }
          : {}),
      },
    });
  }

  // 3. Classify candidate questions into Tier 1 (Never Attempted) vs Tier 2 (Incorrect/Older)
  // and discard questions answered correctly in the last 30 days
  interface RankedCandidate {
    question: any;
    tier: number; // 1 = Never attempted, 2 = Incorrect, 3 = Correct > 30 days ago
    skillId: string;
    skillPriority: number; // 1 = user-selected, 2 = jd, 3 = other
    jobTitleBonus: number; // 1 if matches jobTitleId, 0 otherwise
  }

  const eligibleCandidates: RankedCandidate[] = [];

  for (const q of candidateQuestions) {
    // 30-day rule check
    const hist = historyMap.get(q.id);
    if (hist && hist.lastCorrectAt && hist.lastCorrectAt > thirtyDaysAgo) {
      // Excluded: answered correctly within the last 30 days
      continue;
    }

    let tier = 1;
    if (hist) {
      if (hist.lastResult === "INCORRECT") {
        tier = 2;
      } else {
        tier = 3; // Answered correctly but > 30 days ago
      }
    }

    // Require at least one LIVE skill on every eligible question
    const rawLiveSkills = q.codingQuestionSkills || q.questionSkills || [];
    if (rawLiveSkills.length === 0) {
      continue;
    }

    // Determine skillId and priority
    let assignedSkillId = "";
    let skillPriority = 4;

    if (flow === "GENERAL") {
      assignedSkillId = rawLiveSkills[0].skillId;
      skillPriority = 1;
    } else {
      // Find matching skills between question and activeFinalSkillIds
      const qSkillIds = rawLiveSkills.map((qs: any) => qs.skillId);
      const matchingSkills = activeFinalSkillIds.filter((sid) => qSkillIds.includes(sid));

      if (matchingSkills.length > 0) {
        // Check user-selected priority first
        const userSelectedMatch = matchingSkills.find((sid) => userSelectedSkillIds.includes(sid));
        if (userSelectedMatch) {
          assignedSkillId = userSelectedMatch;
          skillPriority = 1;
        } else {
          const jdMatch = matchingSkills.find((sid) => jdSkillIds.includes(sid));
          if (jdMatch) {
            assignedSkillId = jdMatch;
            skillPriority = 2;
          } else {
            assignedSkillId = matchingSkills[0];
            skillPriority = 3;
          }
        }
      } else {
        // Fallback candidate from same role or area of interest
        assignedSkillId = activeFinalSkillIds[0] || q.questionSkills?.[0]?.skillId || "general-skill";
        skillPriority = 4;
      }
    }

    const jobTitleBonus =
      jobTitleId &&
      Array.isArray(q.question_job_titles) &&
      q.question_job_titles.some((qj: any) => qj.job_title_id === jobTitleId)
        ? 1
        : 0;

    eligibleCandidates.push({
      question: q,
      tier,
      skillId: assignedSkillId,
      skillPriority,
      jobTitleBonus,
    });
  }

  // 4. Group by assigned skillId and sort each group by tier asc, skillPriority asc, jobTitleBonus desc
  const candidatesBySkill = new Map<string, RankedCandidate[]>();

  const targetSkills =
    flow === "GENERAL"
      ? Array.from(new Set(eligibleCandidates.map((c) => c.skillId)))
      : activeFinalSkillIds.length > 0
      ? activeFinalSkillIds
      : Array.from(new Set(eligibleCandidates.map((c) => c.skillId)));

  for (const sid of targetSkills) {
    candidatesBySkill.set(sid, []);
  }

  for (const cand of eligibleCandidates) {
    const list = candidatesBySkill.get(cand.skillId) || [];
    list.push(cand);
    candidatesBySkill.set(cand.skillId, list);
  }

  for (const [sid, list] of candidatesBySkill.entries()) {
    list.sort((a, b) => {
      // Tier 1 > Tier 2 > Tier 3
      if (a.tier !== b.tier) return a.tier - b.tier;
      // Skill priority
      if (a.skillPriority !== b.skillPriority) return a.skillPriority - b.skillPriority;
      // Job title tie-breaker
      if (a.jobTitleBonus !== b.jobTitleBonus) return b.jobTitleBonus - a.jobTitleBonus;
      // Deterministic fallback by id
      return a.question.id.localeCompare(b.question.id);
    });
  }

  // 5. Round-Robin Selection across skills up to requestedCount
  const selectedQuestions: SelectedQuestionResult[] = [];
  const libraryQuestionsBySkill: Record<string, number> = {};
  for (const sid of finalSkillIds) {
    libraryQuestionsBySkill[sid] = 0;
  }

  const selectedIds = new Set<string>();
  let hasMore = true;

  while (selectedQuestions.length < requestedCount && hasMore) {
    let pickedInThisRound = false;

    for (const sid of targetSkills) {
      if (selectedQuestions.length >= requestedCount) break;

      const list = candidatesBySkill.get(sid) || [];
      // Pick first unselected
      while (list.length > 0) {
        const cand = list.shift()!;
        if (!selectedIds.has(cand.question.id)) {
          selectedIds.add(cand.question.id);
          pickedInThisRound = true;

          if (kind === "CODING") {
            selectedQuestions.push({
              libraryQuestionId: cand.question.id,
              skillId: cand.skillId,
              difficulty: cand.question.difficulty,
              title: cand.question.title,
              problemStatement: cand.question.problemStatement,
              language: cand.question.language,
              functionName: cand.question.functionName,
              starterCode: cand.question.starterCode,
              constraints: cand.question.constraints,
              testCases: (cand.question.testCases || []).map((tc: any) => ({
                id: tc.id,
                name: tc.name,
                input: tc.input,
                expectedOutput: tc.expectedOutput,
                visibility: tc.visibility as "PUBLIC" | "HIDDEN",
                displayOrder: tc.displayOrder,
              })),
            });
          } else {
            selectedQuestions.push({
              libraryQuestionId: cand.question.id,
              skillId: cand.skillId,
              questionText: cand.question.questionText,
              difficulty: cand.question.difficulty,
              explanation: cand.question.explanation,
              options: cand.question.questionOptions.map((opt: any) => ({
                key: opt.optionKey,
                text: opt.text,
                isCorrect: opt.isCorrect,
                displayOrder: opt.displayOrder,
              })),
            });
          }

          libraryQuestionsBySkill[cand.skillId] = (libraryQuestionsBySkill[cand.skillId] || 0) + 1;
          break;
        }
      }
    }

    if (!pickedInThisRound) {
      hasMore = false;
    }
  }

  const remainingCount = Math.max(0, requestedCount - selectedQuestions.length);

  return {
    selectedQuestions,
    remainingCount,
    libraryQuestionsBySkill,
  };
}
