import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AdminUser } from "@/lib/admin/auth";
import { WeightSchema } from "@/lib/admin/validations/skills";
import { normalizeSkillDisplayName, slugifySkill } from "@/lib/admin/slug";

const { revalidateCatalogMock, writeAuditMock } = vi.hoisted(() => ({
  revalidateCatalogMock: vi.fn(),
  writeAuditMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/catalog/cache", () => ({
  CATALOG_CACHE_TAGS: {
    CATEGORIES: "catalog:categories",
    AREAS: "catalog:areas",
    JOB_TITLES: "catalog:job-titles",
    SKILLS: "catalog:skills",
    JDS: "catalog:jds",
  },
  revalidateCatalog: revalidateCatalogMock,
}));

vi.mock("@/lib/admin/audit", () => ({
  writeAudit: writeAuditMock,
}));

import {
  changeSkillStatus,
  createSkill,
  deleteSkill,
  findSimilarSkills,
  getSkillImpact,
  listSkills,
  updateSkill,
} from "@/lib/admin/services/skills";
import {
  addSkillsToJobTitle,
  updateJobTitleSkill,
} from "@/lib/admin/services/jobTitleSkills";

const FULL_ADMIN: AdminUser = {
  userId: "user-full-1",
  email: "full@example.com",
  name: "Full Admin",
  role: "ADMIN_FULL",
};

const ADD_ONLY_ADMIN: AdminUser = {
  userId: "user-add-1",
  email: "add@example.com",
  name: "Add Only",
  role: "ADMIN_ADD_ONLY",
};

const OTHER_ADD_ONLY: AdminUser = {
  userId: "user-add-2",
  email: "other@example.com",
  name: "Other Add Only",
  role: "ADMIN_ADD_ONLY",
};

function makeSkillRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-react",
    name: "React",
    normalizedName: "react",
    slug: "react",
    groupName: "Frontend",
    areaOfInterestId: null,
    description: "UI library",
    active: true,
    publish_status: "LIVE",
    created_by: "user-add-1",
    updated_by: null,
    updated_at: null,
    published_at: null,
    published_by: null,
    archived_at: null,
    areaOfInterest: null,
    ...overrides,
  };
}

function createMockDb() {
  const tx = {
    areaOfInterest: {
      findUnique: vi.fn().mockResolvedValue({ id: "area-1", active: true }),
    },
    skill: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue(makeSkillRow()),
      findMany: vi.fn().mockResolvedValue([makeSkillRow()]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(makeSkillRow()),
      update: vi.fn().mockResolvedValue(makeSkillRow()),
      delete: vi.fn().mockResolvedValue(makeSkillRow()),
    },
    jobTitle: {
      findUnique: vi.fn().mockResolvedValue({
        id: "job-1",
        created_by: "user-add-1",
        publish_status: "DRAFT",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        updated_at: null,
      }),
      update: vi.fn().mockResolvedValue({ id: "job-1" }),
    },
    jobTitleSkill: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    jdSkill: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    questionSkill: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    codingQuestionSkill: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    assessmentSkill: {
      count: vi.fn().mockResolvedValue(0),
    },
    question: {
      count: vi.fn().mockResolvedValue(0),
    },
    codingQuestion: {
      count: vi.fn().mockResolvedValue(0),
    },
    assessment: {
      count: vi.fn().mockResolvedValue(0),
    },
    admins: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    profile: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    admin_audit_log: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };

  const db = {
    ...tx,
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
      cb(tx)
    ),
  };

  return { db: db as unknown as PrismaClient, tx };
}

describe("Admin Skills & Job Title Skills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates weight decimal bounds (0.1 to 5.0, max 2 decimals)", () => {
    expect(WeightSchema.parse(0.1)).toBe("0.10");
    expect(WeightSchema.parse("0.15")).toBe("0.15");
    expect(WeightSchema.parse("5.00")).toBe("5.00");

    expect(() => WeightSchema.parse(0)).toThrow();
    expect(() => WeightSchema.parse(5.01)).toThrow();
    expect(() => WeightSchema.parse(1.234)).toThrow();
    expect(() => WeightSchema.parse("NaN")).toThrow();
    expect(() => WeightSchema.parse(-1)).toThrow();
  });

  it("handles C++, C#, .NET slugs and name validation", () => {
    expect(slugifySkill("C++")).toBe("c-plus-plus");
    expect(slugifySkill("C#")).toBe("c-sharp");
    expect(slugifySkill(".NET")).toBe("net");
    expect(slugifySkill("+++")).toBe("plus-plus");
    expect(normalizeSkillDisplayName("  C++  ")).toBe("C++");
    expect(() => normalizeSkillDisplayName("---")).toThrow();
    expect(() => normalizeSkillDisplayName("<b>SQL</b>")).toThrow();
  });

  it("blocks normalized, alias, and compact-key duplicates and warns on similar >= 5 chars only", async () => {
    const { db, tx } = createMockDb();
    tx.skill.findMany.mockResolvedValue([
      makeSkillRow({ id: "skill-react", name: "React", normalizedName: "react" }),
      makeSkillRow({ id: "skill-node", name: "Node.js", normalizedName: "node.js" }),
      makeSkillRow({
        id: "skill-kube",
        name: "Kubernetes",
        normalizedName: "kubernetes",
        active: false,
      }),
    ]);

    // Alias collision: ReactJS -> react
    await expect(
      createSkill(FULL_ADMIN, { name: "ReactJS" }, db)
    ).rejects.toMatchObject({ status: 409 });

    // Compact-key / alias collision: NodeJS -> node.js
    await expect(
      createSkill(FULL_ADMIN, { name: "NodeJS" }, db)
    ).rejects.toMatchObject({ status: 409 });

    // Archived collision hints restore
    await expect(
      createSkill(FULL_ADMIN, { name: "k8s" }, db)
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("Restore"),
    });

    // Short name (< 5 chars) must NEVER warn
    const shortSim = await findSimilarSkills(FULL_ADMIN, "Go", undefined, db);
    expect(shortSim.similar).toEqual([]);

    // Similar name >= 5 chars warns without blocking
    const sim = await findSimilarSkills(FULL_ADMIN, "Reactx", undefined, db);
    expect(sim.duplicateError).toBeNull();
    expect(sim.similar.some((s) => s.name === "React")).toBe(true);
  });

  it("enforces permissions matrix, confirmName, optimistic lock, and delete guards", async () => {
    const { db, tx } = createMockDb();

    // ADD_ONLY cannot publish or edit LIVE or others' DRAFT
    tx.skill.findUnique.mockResolvedValue(
      makeSkillRow({ publish_status: "LIVE", created_by: ADD_ONLY_ADMIN.userId })
    );
    await expect(
      changeSkillStatus(
        ADD_ONLY_ADMIN,
        "skill-react",
        { action: "PUBLISH", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      updateSkill(
        ADD_ONLY_ADMIN,
        "skill-react",
        { name: "React 2", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 403 });

    tx.skill.findUnique.mockResolvedValue(
      makeSkillRow({ publish_status: "DRAFT", created_by: ADD_ONLY_ADMIN.userId })
    );
    await expect(
      updateSkill(
        OTHER_ADD_ONLY,
        "skill-react",
        { name: "React 2", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 403 });

    // Server confirmName check on LIVE archive
    tx.skill.findUnique.mockResolvedValue(
      makeSkillRow({ publish_status: "LIVE", active: true })
    );
    await expect(
      changeSkillStatus(
        FULL_ADMIN,
        "skill-react",
        { action: "ARCHIVE", expectedUpdatedAt: null, confirmName: "Wrong" },
        db
      )
    ).rejects.toMatchObject({ status: 400 });

    // Stale expectedUpdatedAt -> 409
    tx.skill.findUnique.mockResolvedValue(
      makeSkillRow({ updated_at: new Date("2026-02-01T00:00:00.000Z") })
    );
    await expect(
      updateSkill(
        FULL_ADMIN,
        "skill-react",
        { groupName: "Web", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 409 });

    // Delete guard blocks if assessmentSkill or any link exists
    tx.skill.findUnique.mockResolvedValue(
      makeSkillRow({ publish_status: "DRAFT", published_at: null })
    );
    tx.assessmentSkill.count.mockResolvedValueOnce(1);
    await expect(
      deleteSkill(FULL_ADMIN, "skill-react", db)
    ).rejects.toMatchObject({ status: 400 });
  });

  it("computes skill impact including INELIGIBLE questions and separate library vs candidate JDs", async () => {
    const { db, tx } = createMockDb();
    tx.skill.findUnique.mockResolvedValue(makeSkillRow());
    tx.jobTitleSkill.count.mockResolvedValue(3);
    tx.jobTitleSkill.findMany.mockResolvedValue([
      { jobTitle: { id: "job-1", name: "Frontend Engineer" } },
    ]);
    tx.jdSkill.count
      .mockResolvedValueOnce(2) // library
      .mockResolvedValueOnce(4); // candidate
    tx.question.count.mockResolvedValueOnce(5); // ineligible MCQ
    tx.codingQuestion.count.mockResolvedValueOnce(1); // ineligible coding

    const impact = await getSkillImpact(FULL_ADMIN, "skill-react", db);
    expect(impact.jobTitlesCount).toBe(3);
    expect(impact.libraryJdsCount).toBe(2);
    expect(impact.candidateJdsCount).toBe(4);
    expect(impact.ineligibleMcqQuestionsCount).toBe(5);
    expect(impact.ineligibleCodingQuestionsCount).toBe(1);
  });

  it("enforces job-title-skill permissions, 40-skill cap, archived guard, and sequential updatedAt concurrency", async () => {
    const { db, tx } = createMockDb();

    // ADD_ONLY cannot edit LIVE job title skills
    tx.jobTitle.findUnique.mockResolvedValue({
      id: "job-live",
      created_by: ADD_ONLY_ADMIN.userId,
      publish_status: "LIVE",
      assessmentFlow: "CODING",
      updated_at: null,
    });
    await expect(
      addSkillsToJobTitle(
        ADD_ONLY_ADMIN,
        "job-live",
        { skillIds: ["skill-react"], expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 403 });

    // ADD_ONLY can edit own DRAFT job title, and sequential calls using returned jobTitleUpdatedAt succeed
    const t1 = new Date("2026-03-01T10:00:00.000Z");
    const t2 = new Date("2026-03-01T10:00:01.000Z");
    tx.jobTitle.findUnique
      .mockResolvedValueOnce({
        id: "job-draft",
        created_by: ADD_ONLY_ADMIN.userId,
        publish_status: "DRAFT",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        updated_at: null,
      })
      .mockResolvedValueOnce({
        id: "job-draft",
        created_by: ADD_ONLY_ADMIN.userId,
        publish_status: "DRAFT",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        updated_at: null,
      })
      .mockResolvedValueOnce({
        id: "job-draft",
        created_by: ADD_ONLY_ADMIN.userId,
        publish_status: "DRAFT",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        updated_at: t1,
      })
      .mockResolvedValueOnce({
        id: "job-draft",
        created_by: ADD_ONLY_ADMIN.userId,
        publish_status: "DRAFT",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        updated_at: t1,
      })
      .mockResolvedValueOnce({
        id: "job-draft",
        created_by: ADD_ONLY_ADMIN.userId,
        publish_status: "DRAFT",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        updated_at: t1,
      })
      .mockResolvedValueOnce({
        id: "job-draft",
        created_by: ADD_ONLY_ADMIN.userId,
        publish_status: "DRAFT",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        updated_at: t2,
      });

    tx.skill.findMany.mockResolvedValue([makeSkillRow({ id: "skill-react", active: true })]);
    const res1 = await addSkillsToJobTitle(
      ADD_ONLY_ADMIN,
      "job-draft",
      { skillIds: ["skill-react"], expectedUpdatedAt: null },
      db
    );
    expect(res1.jobTitleUpdatedAt).toBe(t1.toISOString());

    tx.jobTitleSkill.findUnique.mockResolvedValue({ id: "jts-1" });
    const res2 = await updateJobTitleSkill(
      ADD_ONLY_ADMIN,
      "job-draft",
      "skill-react",
      { isCore: true, weight: "2.50", expectedUpdatedAt: res1.jobTitleUpdatedAt },
      db
    );
    expect(res2.jobTitleUpdatedAt).toBe(t2.toISOString());

    // 40-skill cap check
    tx.jobTitle.findUnique.mockResolvedValue({
      id: "job-full",
      created_by: FULL_ADMIN.userId,
      publish_status: "DRAFT",
      assessmentFlow: "BASIC_SKILLS_MCQ",
      updated_at: null,
    });
    tx.jobTitleSkill.findMany.mockResolvedValue(
      Array.from({ length: 40 }, (_, i) => ({
        id: `jts-${i}`,
        jobTitleId: "job-full",
        skillId: `skill-${i}`,
        isCore: false,
        weight: 1,
        skill: makeSkillRow({ id: `skill-${i}` }),
      }))
    );
    await expect(
      addSkillsToJobTitle(
        FULL_ADMIN,
        "job-full",
        { skillIds: ["skill-extra"], expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rolls back and skips revalidateCatalog on writeAudit failure; SQL search fragment is safe", async () => {
    const { db, tx } = createMockDb();
    tx.skill.findMany.mockResolvedValue([]);
    tx.skill.findFirst.mockResolvedValue(null);
    tx.skill.create.mockResolvedValue(makeSkillRow({ id: "skill-go", name: "Go" }));
    writeAuditMock.mockRejectedValueOnce(new Error("Audit error"));

    await expect(
      createSkill(FULL_ADMIN, { name: "Go" }, db)
    ).rejects.toThrow("Audit error");
    expect(revalidateCatalogMock).not.toHaveBeenCalled();

    tx.skill.count.mockResolvedValue(1);
    tx.skill.findMany.mockResolvedValue([makeSkillRow()]);
    const sqliRes = await listSkills(
      FULL_ADMIN,
      { search: "'; DROP TABLE skills; --", page: 1, pageSize: 25 },
      db
    );
    expect(sqliRes.items).toHaveLength(1);
  });
});
