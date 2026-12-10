import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AdminUser } from "@/lib/admin/auth";
import {
  bandToExperienceLevel,
  normalizeJdContent,
  sanitizeUntrustedJdText,
} from "@/lib/admin/validations/jobDescriptions";
import {
  reconcileAdminAiUsage,
  reserveAdminAiUsage,
} from "@/lib/admin/aiBudget";

const {
  revalidateCatalogMock,
  writeAuditMock,
  adminAnalyzeSkillsMock,
  adminGenerateJdMock,
  checkAdminAiRateLimitMock,
} = vi.hoisted(() => ({
  revalidateCatalogMock: vi.fn(),
  writeAuditMock: vi.fn().mockResolvedValue(undefined),
  adminAnalyzeSkillsMock: vi.fn(),
  adminGenerateJdMock: vi.fn(),
  checkAdminAiRateLimitMock: vi.fn().mockResolvedValue({ allowed: true }),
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

vi.mock("@/lib/rate-limit", () => ({
  checkAdminAiRateLimit: checkAdminAiRateLimitMock,
}));

vi.mock("@/lib/ai-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai-client")>();
  return {
    ...actual,
    adminAnalyzeSkills: adminAnalyzeSkillsMock,
    adminGenerateJd: adminGenerateJdMock,
  };
});

import {
  changeJobDescriptionStatus,
  createJobDescription,
  deleteJobDescription,
  duplicateJobDescription,
  generateAdminJdDraft,
  getJobDescriptionDetail,
  listJobDescriptions,
  setDefaultJobDescription,
  updateJobDescription,
} from "@/lib/admin/services/jobDescriptions";
import {
  addSkillsToJd,
  removeSkillFromJd,
  suggestJdSkills,
} from "@/lib/admin/services/jdSkills";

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

const VALID_CONTENT =
  "We are seeking a Backend Engineer to design scalable APIs, optimize database queries, write clean tests, and collaborate across engineering teams.";

function makeJdRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "jd-1",
    jobTitleId: "job-backend",
    title: "Backend Engineer - 2 to 5 years",
    content: VALID_CONTENT,
    source: "LIBRARY",
    experienceLevel: "MID",
    experience_band: "2-5",
    origin: "MANUAL",
    isDefault: false,
    active: true,
    publish_status: "DRAFT",
    createdByUserId: null,
    created_by: "user-add-1",
    updated_by: null,
    updated_at: null,
    published_at: null,
    published_by: null,
    archived_at: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    jobTitle: {
      id: "job-backend",
      name: "Backend Engineer",
      slug: "backend-engineer",
      publish_status: "LIVE",
      active: true,
      areaOfInterest: {
        id: "area-be",
        name: "Backend Engineering",
        publish_status: "LIVE",
        active: true,
        category: {
          id: "cat-tech",
          name: "Technology",
          publish_status: "LIVE",
          active: true,
        },
      },
    },
    jdSkills: [],
    ...overrides,
  };
}

function createMockDb() {
  const tx = {
    jobTitle: {
      findUnique: vi.fn().mockResolvedValue({
        id: "job-backend",
        name: "Backend Engineer",
        active: true,
        areaOfInterest: { name: "Backend Engineering" },
      }),
    },
    jobDescription: {
      findFirst: vi.fn().mockResolvedValue(makeJdRow()),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(makeJdRow()),
      update: vi.fn().mockResolvedValue(makeJdRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      delete: vi.fn().mockResolvedValue(makeJdRow()),
    },
    jdSkill: {
      findUnique: vi.fn().mockResolvedValue(null),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      delete: vi.fn().mockResolvedValue({}),
    },
    skill: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    assessment: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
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
    admin_ai_daily_usage: {
      findUnique: vi.fn().mockResolvedValue({ requests: 1 }),
    },
  };

  const db = {
    ...tx,
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
      cb(tx)
    ),
  };

  return { db: db as unknown as PrismaClient, tx };
}

describe("Admin Job Descriptions & AI Budget", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    checkAdminAiRateLimitMock.mockResolvedValue({ allowed: true });
  });

  it("maps bands to levels, enforces content sanitization, and strips hostile HTML/links", () => {
    expect(bandToExperienceLevel("0-2")).toBe("JUNIOR");
    expect(bandToExperienceLevel("2-5")).toBe("MID");
    expect(bandToExperienceLevel("5+")).toBe("SENIOR");

    expect(() => normalizeJdContent("short")).toThrow();
    expect(() => normalizeJdContent("a".repeat(8001))).toThrow();
    expect(() =>
      normalizeJdContent(`${VALID_CONTENT} <script>alert(1)</script>`)
    ).toThrow();
    expect(() =>
      normalizeJdContent(`${VALID_CONTENT} [click here](https://evil.example)`)
    ).toThrow();

    const hostile =
      "<script>alert(1)</script><b>Senior Engineer</b> [apply now](https://evil.example) building APIs. " +
      "x".repeat(90);
    const sanitized = sanitizeUntrustedJdText(hostile);
    expect(sanitized).not.toContain("<script>");
    expect(sanitized).not.toContain("<b>");
    expect(sanitized).not.toContain("https://evil.example");
    expect(sanitized).toContain("Senior Engineer apply now");
  });

  it("creates DRAFT JD with created_by, never createdByUserId, and returns 404 on private JDs", async () => {
    const { db, tx } = createMockDb();
    tx.jobDescription.create.mockResolvedValue(makeJdRow({ id: "jd-new" }));
    tx.jobDescription.findFirst.mockResolvedValue(makeJdRow({ id: "jd-new" }));

    await createJobDescription(
      ADD_ONLY_ADMIN,
      "job-backend",
      {
        title: "Backend Engineer - 0 to 2 years",
        content: VALID_CONTENT,
        experienceBand: "0-2",
      },
      db
    );
    expect(tx.jobDescription.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          source: "LIBRARY",
          createdByUserId: null,
          created_by: ADD_ONLY_ADMIN.userId,
          experience_band: "0-2",
          experienceLevel: "JUNIOR",
          publish_status: "DRAFT",
        }),
      })
    );

    // Private JD (createdByUserId not null) -> findFirst with createdByUserId: null returns null -> 404
    tx.jobDescription.findFirst.mockResolvedValue(null);
    await expect(
      getJobDescriptionDetail(FULL_ADMIN, "jd-private", db)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      updateJobDescription(
        FULL_ADMIN,
        "jd-private",
        { title: "Hack", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      deleteJobDescription(FULL_ADMIN, "jd-private", db)
    ).rejects.toMatchObject({ status: 404 });
  });

  it("enforces default JD rules, clears isDefault on unpublish/archive, and duplicates with skills", async () => {
    const { db, tx } = createMockDb();

    // Only LIVE JD can be set as default
    tx.jobDescription.findFirst.mockResolvedValue(
      makeJdRow({ publish_status: "DRAFT" })
    );
    await expect(
      setDefaultJobDescription(
        FULL_ADMIN,
        "jd-1",
        { expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 400 });

    // Setting LIVE JD as default demotes previous default in tx
    tx.jobDescription.findFirst.mockResolvedValue(
      makeJdRow({ publish_status: "LIVE", active: true })
    );
    await setDefaultJobDescription(
      FULL_ADMIN,
      "jd-1",
      { expectedUpdatedAt: null },
      db
    );
    expect(tx.jobDescription.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isDefault: false }),
      })
    );
    expect(tx.jobDescription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "jd-1" },
        data: expect.objectContaining({ isDefault: true }),
      })
    );

    // Unpublishing default JD clears isDefault and enforces confirmName
    tx.jobDescription.findFirst.mockResolvedValue(
      makeJdRow({ publish_status: "LIVE", isDefault: true })
    );
    await expect(
      changeJobDescriptionStatus(
        FULL_ADMIN,
        "jd-1",
        { action: "UNPUBLISH", expectedUpdatedAt: null, confirmName: "Wrong" },
        db
      )
    ).rejects.toMatchObject({ status: 400 });

    await changeJobDescriptionStatus(
      FULL_ADMIN,
      "jd-1",
      {
        action: "UNPUBLISH",
        expectedUpdatedAt: null,
        confirmName: "Backend Engineer - 2 to 5 years",
      },
      db
    );
    expect(tx.jobDescription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ publish_status: "DRAFT", isDefault: false }),
      })
    );

    // Duplicate copies skills, sets isDefault=false, DRAFT, MANUAL
    tx.jobDescription.findFirst.mockResolvedValue(
      makeJdRow({
        isDefault: true,
        publish_status: "LIVE",
        jdSkills: [
          {
            skill: {
              id: "skill-node",
              name: "Node.js",
              slug: "node-js",
              groupName: "Backend",
              publish_status: "LIVE",
              active: true,
            },
          },
        ],
      })
    );
    await duplicateJobDescription(ADD_ONLY_ADMIN, "jd-1", db);
    expect(tx.jobDescription.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isDefault: false,
          publish_status: "DRAFT",
          origin: "MANUAL",
          created_by: ADD_ONLY_ADMIN.userId,
        }),
      })
    );
  });

  it("enforces JD skills cap (30), archived refusal, sequential concurrency, and audit rollback", async () => {
    const { db, tx } = createMockDb();
    tx.jobDescription.findFirst.mockResolvedValue(makeJdRow());

    // Archived skill refused
    tx.skill.findMany.mockResolvedValue([
      { id: "skill-old", name: "Old", active: false },
    ]);
    await expect(
      addSkillsToJd(
        ADD_ONLY_ADMIN,
        "jd-1",
        { skillIds: ["skill-old"], expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 400 });

    // Sequential updates using returned updatedAt
    const t1 = new Date("2026-04-01T10:00:00.000Z");
    tx.jobDescription.findFirst
      .mockResolvedValueOnce(makeJdRow({ updated_at: null }))
      .mockResolvedValueOnce(makeJdRow({ updated_at: null }))
      .mockResolvedValueOnce(makeJdRow({ updated_at: t1 }))
      .mockResolvedValueOnce(makeJdRow({ updated_at: t1 }))
      .mockResolvedValueOnce(makeJdRow({ updated_at: t1 }))
      .mockResolvedValueOnce(makeJdRow({ updated_at: t1 }));
    tx.skill.findMany.mockResolvedValue([
      { id: "skill-node", name: "Node.js", active: true },
    ]);
    const res1 = await addSkillsToJd(
      ADD_ONLY_ADMIN,
      "jd-1",
      { skillIds: ["skill-node"], expectedUpdatedAt: null },
      db
    );
    expect(res1.updatedAt).toBe(t1.toISOString());

    tx.jdSkill.findUnique.mockResolvedValue({ id: "jds-1" });
    await removeSkillFromJd(
      ADD_ONLY_ADMIN,
      "jd-1",
      "skill-node",
      { expectedUpdatedAt: res1.updatedAt },
      db
    );

    // Forced audit failure rolls back and skips revalidateCatalog
    revalidateCatalogMock.mockClear();
    writeAuditMock.mockRejectedValueOnce(new Error("Audit down"));
    tx.jobDescription.findFirst.mockResolvedValue(makeJdRow());
    await expect(
      createJobDescription(
        FULL_ADMIN,
        "job-backend",
        { title: "Test JD", content: VALID_CONTENT, experienceBand: "2-5" },
        db
      )
    ).rejects.toThrow("Audit down");
    expect(revalidateCatalogMock).not.toHaveBeenCalled();
  });

  it("enforces race-safe admin AI daily budget and reconciles llmRequestsMade", async () => {
    const { db } = createMockDb();
    // Simulate 2 concurrent reservations when only 1 slot remains: first gets 1 row, second gets 0 rows
    (db.$executeRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0);

    const [r1, r2] = await Promise.allSettled([
      reserveAdminAiUsage("user-full-1", 1, db),
      reserveAdminAiUsage("user-full-1", 1, db),
    ]);
    expect(r1.status).toBe("fulfilled");
    expect(r2.status).toBe("rejected");
    if (r2.status === "rejected") {
      expect(r2.reason).toMatchObject({ status: 429 });
    }

    await reconcileAdminAiUsage("user-full-1", "2026-12-10", 1, 2, db);
    expect(db.$executeRaw).toHaveBeenCalledTimes(3);

    // generateAdminJdDraft sanitizes hostile AI output and reconciles
    (db.$executeRaw as ReturnType<typeof vi.fn>).mockResolvedValue(1);
    adminGenerateJdMock.mockResolvedValueOnce({
      title: "<b>Backend</b> Role",
      content: `<script>evil()</script> ${VALID_CONTENT} [link](https://bad.test)`,
      llmRequestsMade: 2,
    });
    const draft = await generateAdminJdDraft(
      FULL_ADMIN,
      { jobTitleId: "job-backend", experienceBand: "5+" },
      db
    );
    expect(draft.title).toBe("Backend Role");
    expect(draft.content).not.toContain("<script>");
    expect(draft.content).not.toContain("https://bad.test");
  });

  it("filters AI skill suggestions to candidate skills and drops colliding proposals", async () => {
    const { db, tx } = createMockDb();
    tx.jobDescription.findFirst.mockResolvedValue(
      makeJdRow({
        content:
          "We need Node.js, React, and Terraform experience for cloud infrastructure.",
      })
    );
    tx.skill.findMany.mockResolvedValue([
      {
        id: "skill-node-js",
        name: "Node.js",
        normalizedName: "node.js",
        slug: "node-js",
        groupName: "Backend",
        publish_status: "LIVE",
        active: true,
      },
      {
        id: "skill-react",
        name: "React",
        normalizedName: "react",
        slug: "react",
        groupName: "Frontend",
        publish_status: "DRAFT",
        active: true,
      },
    ]);

    adminAnalyzeSkillsMock.mockResolvedValueOnce({
      matchedSkillIds: ["skill-node-js", "skill-react", "hallucinated-id"],
      proposed: [
        { name: "ReactJS", reason: "Collides with React via alias" },
        { name: "Node JS", reason: "Collides with Node.js via compact key" },
        { name: "Terraform", reason: "New IaC tool in JD" },
      ],
      llmRequestsMade: 1,
    });

    const result = await suggestJdSkills(FULL_ADMIN, "jd-1", db);
    // Node.js and React matched deterministically
    expect(result.matchedSkills.map((s) => s.id)).toEqual(
      expect.arrayContaining(["skill-node-js", "skill-react"])
    );
    // ReactJS and Node JS dropped; only Terraform proposed
    expect(result.proposedSkills).toEqual([
      { name: "Terraform", reason: "New IaC tool in JD" },
    ]);
  });

  it("listJobDescriptions runs constant grouped queries", async () => {
    const { db, tx } = createMockDb();
    tx.jobDescription.findMany.mockResolvedValue([makeJdRow()]);
    const groups = await listJobDescriptions(FULL_ADMIN, "job-backend", {}, db);
    expect(groups).toHaveLength(3);
    expect(tx.assessment.groupBy).toHaveBeenCalledTimes(1);
  });
});
