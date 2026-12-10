import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AdminUser } from "@/lib/admin/auth";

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
  changeJobTitleStatus,
  createJobTitle,
  deleteJobTitle,
  getJobTitleImpact,
  getJobTitleReadiness,
  listJobTitles,
  updateJobTitle,
} from "@/lib/admin/services/jobTitles";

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

function makeParentArea(overrides: Record<string, unknown> = {}) {
  return {
    id: "area-backend",
    categoryId: "cat-tech",
    name: "Backend Engineering",
    slug: "backend-engineering",
    assessmentClassification: "ROLE_BASED",
    publish_status: "LIVE",
    active: true,
    category: {
      id: "cat-tech",
      name: "Technology",
      slug: "technology",
      kind: "JOB_TRACK",
      publish_status: "LIVE",
      active: true,
    },
    ...overrides,
  };
}

function makeJobTitleRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-backend-engineer",
    areaOfInterestId: "area-backend",
    name: "Backend Engineer",
    slug: "backend-engineer",
    assessmentFlow: "BASIC_MCQ",
    description: "Backend systems",
    supportsCodingMode: false,
    active: true,
    publish_status: "DRAFT",
    created_by: "user-add-1",
    updated_by: null,
    updated_at: null,
    published_at: null,
    published_by: null,
    archived_at: null,
    areaOfInterest: makeParentArea(),
    ...overrides,
  };
}

function createMockDb() {
  const tx = {
    areaOfInterest: {
      findUnique: vi.fn().mockResolvedValue(makeParentArea()),
    },
    jobTitle: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue(makeJobTitleRow()),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(makeJobTitleRow()),
      update: vi.fn().mockResolvedValue(makeJobTitleRow()),
      delete: vi.fn().mockResolvedValue(makeJobTitleRow()),
    },
    jobTitleSkill: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    jobDescription: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    question_job_titles: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    coding_question_job_titles: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    question: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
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

describe("Admin Job Titles Service & Rules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("derives supportsCodingMode from assessmentFlow and creates as DRAFT with job-<slug>", async () => {
    const { db, tx } = createMockDb();
    const createdRow = makeJobTitleRow({
      id: "job-systems-engineer",
      name: "Systems Engineer",
      slug: "systems-engineer",
      assessmentFlow: "CODING",
      supportsCodingMode: true,
    });
    tx.jobTitle.create.mockResolvedValue(createdRow);
    tx.jobTitle.findUnique.mockResolvedValue(createdRow);

    const dto = await createJobTitle(
      ADD_ONLY_ADMIN,
      {
        areaOfInterestId: "area-backend",
        name: "  Systems   Engineer ",
        assessmentFlow: "CODING",
      },
      db
    );

    expect(tx.jobTitle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          id: "job-systems-engineer",
          slug: "systems-engineer",
          assessmentFlow: "CODING",
          supportsCodingMode: true,
          publish_status: "DRAFT",
          created_by: ADD_ONLY_ADMIN.userId,
        }),
      })
    );
    expect(dto.supportsCodingMode).toBe(true);
    expect(revalidateCatalogMock).toHaveBeenCalledTimes(1);
  });

  it("rejects creating job title under GENERAL (TOPIC_TRACK) or archived area", async () => {
    const { db, tx } = createMockDb();
    tx.areaOfInterest.findUnique.mockResolvedValue(
      makeParentArea({
        assessmentClassification: "GENERAL",
        category: { kind: "TOPIC_TRACK", publish_status: "LIVE", active: true },
      })
    );

    await expect(
      createJobTitle(
        FULL_ADMIN,
        {
          areaOfInterestId: "area-aptitude",
          name: "Aptitude Specialist",
          assessmentFlow: "BASIC_MCQ",
        },
        db
      )
    ).rejects.toMatchObject({ status: 400 });

    tx.areaOfInterest.findUnique.mockResolvedValue(
      makeParentArea({ active: false })
    );

    await expect(
      createJobTitle(
        FULL_ADMIN,
        {
          areaOfInterestId: "area-backend",
          name: "Archived Area Role",
          assessmentFlow: "BASIC_MCQ",
        },
        db
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("enforces flow-change and edit permissions for ADD_ONLY vs FULL_ADMIN", async () => {
    const { db, tx } = createMockDb();

    // ADD_ONLY can change flow on own DRAFT
    const ownDraft = makeJobTitleRow({
      created_by: ADD_ONLY_ADMIN.userId,
      publish_status: "DRAFT",
      updated_at: null,
    });
    tx.jobTitle.findUnique.mockResolvedValue(ownDraft);
    tx.jobTitle.update.mockResolvedValue({
      ...ownDraft,
      assessmentFlow: "CODING",
      supportsCodingMode: true,
    });

    await updateJobTitle(
      ADD_ONLY_ADMIN,
      ownDraft.id,
      { assessmentFlow: "CODING", expectedUpdatedAt: null },
      db
    );
    expect(tx.jobTitle.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assessmentFlow: "CODING",
          supportsCodingMode: true,
        }),
      })
    );

    // ADD_ONLY cannot edit another admin's DRAFT
    tx.jobTitle.findUnique.mockResolvedValue(
      makeJobTitleRow({ created_by: ADD_ONLY_ADMIN.userId, publish_status: "DRAFT" })
    );
    await expect(
      updateJobTitle(
        OTHER_ADD_ONLY,
        "job-backend-engineer",
        { name: "Renamed", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 403 });

    // ADD_ONLY cannot change flow on LIVE title
    tx.jobTitle.findUnique.mockResolvedValue(
      makeJobTitleRow({ created_by: ADD_ONLY_ADMIN.userId, publish_status: "LIVE" })
    );
    await expect(
      updateJobTitle(
        ADD_ONLY_ADMIN,
        "job-backend-engineer",
        { assessmentFlow: "CODING", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 403 });

    // FULL_ADMIN can change flow on LIVE title
    await updateJobTitle(
      FULL_ADMIN,
      "job-backend-engineer",
      { assessmentFlow: "BASIC_SKILLS_MCQ", expectedUpdatedAt: null },
      db
    );
    expect(tx.jobTitle.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assessmentFlow: "BASIC_SKILLS_MCQ",
          supportsCodingMode: false,
        }),
      })
    );
  });

  it("blocks slug edit after publish and enforces optimistic locking including null", async () => {
    const { db, tx } = createMockDb();
    tx.jobTitle.findUnique.mockResolvedValue(
      makeJobTitleRow({
        published_at: new Date("2026-01-01T00:00:00.000Z"),
        updated_at: new Date("2026-01-01T00:00:00.000Z"),
      })
    );

    await expect(
      updateJobTitle(
        FULL_ADMIN,
        "job-backend-engineer",
        {
          slug: "changed-slug",
          expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        db
      )
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      updateJobTitle(
        FULL_ADMIN,
        "job-backend-engineer",
        { name: "Stale", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 409 });
  });

  it("blocks PUBLISH when parent area is not LIVE and reports readiness warnings", async () => {
    const { db, tx } = createMockDb();
    tx.jobTitle.findUnique.mockResolvedValue(
      makeJobTitleRow({
        assessmentFlow: "CODING",
        areaOfInterest: makeParentArea({ publish_status: "DRAFT" }),
      })
    );

    const readiness = await getJobTitleReadiness(
      FULL_ADMIN,
      "job-backend-engineer",
      "CODING",
      db
    );
    expect(readiness.canPublish).toBe(false);
    expect(readiness.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        "PARENT_NOT_LIVE",
        "NO_SKILLS",
        "NO_LIBRARY_JD",
        "NO_LIVE_MCQS",
        "NO_LIVE_CODING",
      ])
    );

    await expect(
      changeJobTitleStatus(
        FULL_ADMIN,
        "job-backend-engineer",
        { action: "PUBLISH", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("enforces server-side confirmName on UNPUBLISH/ARCHIVE and clear RESTORE message", async () => {
    const { db, tx } = createMockDb();
    tx.jobTitle.findUnique.mockResolvedValue(
      makeJobTitleRow({ publish_status: "LIVE", active: true })
    );

    await expect(
      changeJobTitleStatus(
        FULL_ADMIN,
        "job-backend-engineer",
        { action: "ARCHIVE", expectedUpdatedAt: null, confirmName: "Wrong" },
        db
      )
    ).rejects.toMatchObject({ status: 400 });

    // RESTORE blocked when parent area is archived
    tx.jobTitle.findUnique.mockResolvedValue(
      makeJobTitleRow({
        active: false,
        publish_status: "DRAFT",
        areaOfInterest: makeParentArea({ name: "Backend Engineering", active: false }),
      })
    );
    await expect(
      changeJobTitleStatus(
        FULL_ADMIN,
        "job-backend-engineer",
        { action: "RESTORE", expectedUpdatedAt: null },
        db
      )
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Backend Engineering"),
    });

    // RESTORE succeeds when area is active and sets DRAFT + active=true + archived_at=null
    tx.jobTitle.findUnique.mockResolvedValue(
      makeJobTitleRow({ active: false, publish_status: "DRAFT" })
    );
    await changeJobTitleStatus(
      FULL_ADMIN,
      "job-backend-engineer",
      { action: "RESTORE", expectedUpdatedAt: null },
      db
    );
    expect(tx.jobTitle.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          active: true,
          publish_status: "DRAFT",
          archived_at: null,
        }),
      })
    );
  });

  it("delete guard includes private candidate JDs and impact separates library vs candidate JDs", async () => {
    const { db, tx } = createMockDb();
    tx.jobTitle.findUnique.mockResolvedValue(makeJobTitleRow());

    tx.jobDescription.count
      .mockResolvedValueOnce(1) // library
      .mockResolvedValueOnce(2); // candidate private

    const impact = await getJobTitleImpact(FULL_ADMIN, "job-backend-engineer", db);
    expect(impact.libraryJdsCount).toBe(1);
    expect(impact.candidateJdsCount).toBe(2);

    // Delete blocked when even 1 private candidate JD exists
    tx.jobDescription.count.mockResolvedValueOnce(1);
    await expect(
      deleteJobTitle(ADD_ONLY_ADMIN, "job-backend-engineer", db)
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rolls back and skips revalidateCatalog when writeAudit fails", async () => {
    const { db, tx } = createMockDb();
    tx.jobTitle.create.mockResolvedValue(makeJobTitleRow());
    writeAuditMock.mockRejectedValueOnce(new Error("Audit failure"));

    await expect(
      createJobTitle(
        FULL_ADMIN,
        {
          areaOfInterestId: "area-backend",
          name: "SRE",
          assessmentFlow: "BASIC_MCQ",
        },
        db
      )
    ).rejects.toThrow("Audit failure");

    expect(revalidateCatalogMock).not.toHaveBeenCalled();
  });

  it("validates list pagination, search length, SQL injection safety, and constant query count", async () => {
    const { db, tx } = createMockDb();

    await expect(
      listJobTitles(FULL_ADMIN, { pageSize: 101 }, db)
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      listJobTitles(FULL_ADMIN, { page: 0 }, db)
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      listJobTitles(FULL_ADMIN, { search: "a".repeat(81) }, db)
    ).rejects.toMatchObject({ status: 400 });

    tx.areaOfInterest.findUnique.mockResolvedValueOnce(
      makeParentArea({ assessmentClassification: "GENERAL" })
    );
    await expect(
      listJobTitles(FULL_ADMIN, { areaId: "area-aptitude" }, db)
    ).rejects.toMatchObject({ status: 400 });

    // SQL fragment search string is safely parameterized and never throws
    tx.jobTitle.count.mockResolvedValue(2);
    tx.jobTitle.findMany.mockResolvedValue([makeJobTitleRow()]);
    const sqliResult = await listJobTitles(
      FULL_ADMIN,
      { search: "'; DROP TABLE job_titles; --", page: 1, pageSize: 25 },
      db
    );
    expect(sqliResult.items).toHaveLength(1);
    expect(tx.jobTitle.findMany).toHaveBeenCalledTimes(1);
    expect(tx.jobTitleSkill.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.jobDescription.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.question_job_titles.groupBy).toHaveBeenCalledTimes(1);
    expect(tx.coding_question_job_titles.groupBy).toHaveBeenCalledTimes(1);
  });
});
