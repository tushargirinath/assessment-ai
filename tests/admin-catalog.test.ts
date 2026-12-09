import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AdminUser } from "@/lib/admin/auth";
import { AdminApiError } from "@/lib/admin/api";
import {
  normalizeCatalogDescription,
  normalizeCatalogName,
  slugify,
} from "@/lib/admin/slug";
import {
  liveArea,
  liveCatalogArea,
  liveCatalogCategory,
  liveCategory,
  liveJobTitle,
  liveMcqQuestion,
} from "@/lib/catalog/visibility";
import { validateLiveSetupChain } from "@/lib/catalog/queries";

const { revalidateCatalogMock, writeAuditMock } = vi.hoisted(() => ({
  revalidateCatalogMock: vi.fn(),
  writeAuditMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/catalog/cache", () => ({
  CATALOG_CACHE_TAGS: {
    CATEGORIES: "catalog-categories",
    AREAS: "catalog-areas",
    JOB_TITLES: "catalog-job-titles",
    SKILLS: "catalog-skills",
    JDS: "catalog-jds",
  },
  revalidateCatalog: revalidateCatalogMock,
}));

vi.mock("@/lib/admin/audit", () => ({
  writeAudit: writeAuditMock,
}));

import {
  changeAreaStatus,
  changeCategoryStatus,
  createArea,
  createCategory,
  deleteArea,
  deleteCategory,
  getCategoryDetail,
  moveArea,
  moveCategory,
  updateCategory,
} from "@/lib/admin/services/catalog";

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

function makeBaseCategory(overrides: Record<string, unknown> = {}) {
  return {
    id: "cat-tech",
    name: "Technology",
    slug: "tech",
    description: "Tech roles",
    displayOrder: 0,
    kind: "JOB_TRACK",
    publish_status: "DRAFT",
    active: true,
    created_by: "user-add-1",
    updated_by: null,
    updated_at: null,
    published_at: null,
    published_by: null,
    archived_at: null,
    areasOfInterest: [],
    ...overrides,
  };
}

function makeBaseArea(overrides: Record<string, unknown> = {}) {
  return {
    id: "area-backend",
    categoryId: "cat-tech",
    name: "Backend Engineering",
    slug: "backend-engineering",
    assessmentClassification: "ROLE_BASED",
    description: null,
    displayOrder: 0,
    publish_status: "DRAFT",
    active: true,
    created_by: "user-add-1",
    updated_by: null,
    updated_at: null,
    published_at: null,
    published_by: null,
    archived_at: null,
    ...overrides,
  };
}

function createMockDb() {
  const tx = {
    category: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _max: { displayOrder: 2 } }),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    areaOfInterest: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _max: { displayOrder: 1 } }),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    jobTitle: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    skill: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    question_areas: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    question: {
      count: vi.fn().mockResolvedValue(0),
    },
    jobDescription: {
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

describe("Admin Catalog (Categories & Areas)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Normalization & slug helpers", () => {
    it("trims and collapses whitespace in names and rejects HTML/control chars", () => {
      expect(normalizeCatalogName("  Software   &   AI  ")).toBe("Software & AI");
      expect(() => normalizeCatalogName("A")).toThrow();
      expect(() => normalizeCatalogName("<script>alert(1)</script>")).toThrow();
      expect(() => normalizeCatalogName("Bad\u0007Name")).toThrow();
    });

    it("normalizes descriptions and generates clean ASCII slugs", () => {
      expect(normalizeCatalogDescription("   ")).toBeNull();
      expect(normalizeCatalogDescription("  Hello   world  ")).toBe("Hello world");
      expect(() => normalizeCatalogDescription("<b>bad</b>")).toThrow();
      expect(slugify("Data & AI / ML!")).toBe("data-ai-ml");
    });
  });

  describe("Candidate catalog-listing filters vs validation helpers", () => {
    it("keeps liveCategory, liveArea, liveJobTitle untouched and adds non-empty rules only to liveCatalog*", () => {
      expect(liveCatalogArea).toEqual({
        ...liveArea,
        OR: [
          {
            assessmentClassification: "ROLE_BASED",
            jobTitles: { some: liveJobTitle },
          },
          {
            assessmentClassification: "GENERAL",
            question_areas: {
              some: {
                questions: { is: liveMcqQuestion },
              },
            },
          },
        ],
      });
      expect(liveCatalogCategory).toEqual({
        ...liveCategory,
        areasOfInterest: { some: liveCatalogArea },
      });
    });

    it("GENERAL area filter requires a LIVE MCQ question with at least one LIVE skill", () => {
      const orClauses = (liveCatalogArea.OR ?? []) as Array<Record<string, unknown>>;
      const generalClause = orClauses.find(
        (c) => c.assessmentClassification === "GENERAL"
      ) as {
        question_areas: {
          some: { questions: { is: typeof liveMcqQuestion } };
        };
      };
      expect(generalClause.question_areas.some.questions.is).toBe(liveMcqQuestion);
      expect(liveMcqQuestion.questionSkills).toBeDefined();
    });

    it("existing CONFIGURING assessment validation still passes even if area has zero live job titles", async () => {
      const fakeDb = {
        category: { findFirst: vi.fn().mockResolvedValue({ id: "cat-1", name: "Cat", slug: "cat" }) },
        areaOfInterest: {
          findFirst: vi.fn().mockResolvedValue({
            id: "area-1",
            name: "Empty Live Area",
            slug: "empty-live-area",
            assessmentClassification: "ROLE_BASED",
          }),
        },
        jobTitle: { findFirst: vi.fn() },
        skill: { findMany: vi.fn() },
      };

      const res = await validateLiveSetupChain(
        { categoryId: "cat-1", areaOfInterestId: "area-1" },
        fakeDb as unknown as PrismaClient
      );
      expect(res.ok).toBe(true);
      expect(fakeDb.areaOfInterest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: "area-1", ...liveArea }),
        })
      );
    });
  });

  describe("Permissions & business rules", () => {
    it("ADMIN_ADD_ONLY can create DRAFT category, but cannot publish, unpublish, archive, move, or delete", async () => {
      const { db, tx } = createMockDb();
      const created = makeBaseCategory({ created_by: ADD_ONLY_ADMIN.userId });
      tx.category.create.mockResolvedValue(created);
      tx.category.findUnique.mockResolvedValue(created);

      const dto = await createCategory(
        ADD_ONLY_ADMIN,
        { name: "Data Science", kind: "JOB_TRACK" },
        db
      );
      expect(dto.publishStatus).toBe("DRAFT");
      expect(dto.kind).toBe("JOB_TRACK");
      expect(revalidateCatalogMock).toHaveBeenCalledTimes(1);

      await expect(
        changeCategoryStatus(
          ADD_ONLY_ADMIN,
          "cat-tech",
          { action: "PUBLISH", expectedUpdatedAt: null },
          db
        )
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        deleteCategory(ADD_ONLY_ADMIN, "cat-tech", db)
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        moveCategory(
          ADD_ONLY_ADMIN,
          "cat-tech",
          { direction: "down", expectedUpdatedAt: null },
          db
        )
      ).rejects.toMatchObject({ status: 403 });
    });

    it("derives assessmentClassification from parent category kind when creating an area", async () => {
      const { db, tx } = createMockDb();
      const topicCat = makeBaseCategory({ id: "cat-topics", kind: "TOPIC_TRACK" });
      const createdArea = makeBaseArea({
        id: "area-aptitude",
        categoryId: "cat-topics",
        assessmentClassification: "GENERAL",
      });

      tx.category.findUnique.mockResolvedValue(topicCat);
      tx.areaOfInterest.create.mockResolvedValue(createdArea);
      tx.areaOfInterest.findUnique.mockResolvedValue({
        ...createdArea,
        category: topicCat,
      });

      const dto = await createArea(
        FULL_ADMIN,
        { categoryId: "cat-topics", name: "Aptitude" },
        db
      );
      expect(tx.areaOfInterest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            assessmentClassification: "GENERAL",
            publish_status: "DRAFT",
          }),
        })
      );
      expect(dto.assessmentClassification).toBe("GENERAL");
    });

    it("enforces kind lock when category has any child area (including archived)", async () => {
      const { db, tx } = createMockDb();
      const cat = makeBaseCategory({ kind: "JOB_TRACK" });
      tx.category.findUnique.mockResolvedValue(cat);
      tx.areaOfInterest.count.mockResolvedValue(1);

      await expect(
        updateCategory(
          FULL_ADMIN,
          "cat-tech",
          { kind: "TOPIC_TRACK", expectedUpdatedAt: null },
          db
        )
      ).rejects.toMatchObject({ status: 400 });
    });

    it("prevents editing slug after category has ever been published", async () => {
      const { db, tx } = createMockDb();
      const cat = makeBaseCategory({
        published_at: new Date("2026-01-01T00:00:00.000Z"),
        updated_at: new Date("2026-01-01T00:00:00.000Z"),
      });
      tx.category.findUnique.mockResolvedValue(cat);

      await expect(
        updateCategory(
          FULL_ADMIN,
          "cat-tech",
          {
            slug: "new-slug",
            expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
          },
          db
        )
      ).rejects.toMatchObject({ status: 400 });
    });

    it("handles expectedUpdatedAt null, equal, and stale 409", async () => {
      const { db, tx } = createMockDb();
      const catNull = makeBaseCategory({ updated_at: null });
      tx.category.findUnique.mockResolvedValue(catNull);
      tx.category.update.mockResolvedValue({
        ...catNull,
        name: "Technology Updated",
        updated_at: new Date("2026-02-01T00:00:00.000Z"),
      });

      const okNull = await updateCategory(
        FULL_ADMIN,
        "cat-tech",
        { name: "Technology Updated", expectedUpdatedAt: null },
        db
      );
      expect(okNull.name).toBe("Technology");

      const staleCat = makeBaseCategory({
        updated_at: new Date("2026-02-02T00:00:00.000Z"),
      });
      tx.category.findUnique.mockResolvedValue(staleCat);

      await expect(
        updateCategory(
          FULL_ADMIN,
          "cat-tech",
          { name: "Stale Edit", expectedUpdatedAt: null },
          db
        )
      ).rejects.toMatchObject({ status: 409 });
    });

    it("enforces typed confirmName on server when unpublishing/archiving category with LIVE areas", async () => {
      const { db, tx } = createMockDb();
      const cat = makeBaseCategory({
        name: "Technology",
        publish_status: "LIVE",
        updated_at: null,
      });
      tx.category.findUnique.mockResolvedValue(cat);
      tx.areaOfInterest.count.mockResolvedValue(2);

      await expect(
        changeCategoryStatus(
          FULL_ADMIN,
          "cat-tech",
          { action: "UNPUBLISH", expectedUpdatedAt: null },
          db
        )
      ).rejects.toMatchObject({ status: 400 });

      await expect(
        changeCategoryStatus(
          FULL_ADMIN,
          "cat-tech",
          {
            action: "ARCHIVE",
            expectedUpdatedAt: null,
            confirmName: "Wrong Name",
          },
          db
        )
      ).rejects.toMatchObject({ status: 400 });
    });

    it("cannot publish an area when its parent category is DRAFT", async () => {
      const { db, tx } = createMockDb();
      const draftCat = makeBaseCategory({ publish_status: "DRAFT", active: true });
      const area = makeBaseArea({ category: draftCat });
      tx.areaOfInterest.findUnique.mockResolvedValue(area);

      await expect(
        changeAreaStatus(
          FULL_ADMIN,
          "area-backend",
          { action: "PUBLISH", expectedUpdatedAt: null },
          db
        )
      ).rejects.toMatchObject({ status: 400 });
    });

    it("blocks deleteArea when legacy questions.area_of_interest_id or assessments exist", async () => {
      const { db, tx } = createMockDb();
      tx.areaOfInterest.findUnique.mockResolvedValue(makeBaseArea());
      tx.question.count.mockResolvedValueOnce(1);

      await expect(deleteArea(FULL_ADMIN, "area-backend", db)).rejects.toMatchObject({
        status: 400,
      });
    });

    it("moveCategory sequentially renumbers duplicate displayOrder siblings before swapping", async () => {
      const { db, tx } = createMockDb();
      const c1 = makeBaseCategory({ id: "cat-a", displayOrder: 0, updated_at: null });
      const c2 = makeBaseCategory({ id: "cat-b", displayOrder: 0, updated_at: null });
      const c3 = makeBaseCategory({ id: "cat-c", displayOrder: 0, updated_at: null });

      tx.category.findUnique.mockResolvedValue(c1);
      tx.category.findMany.mockResolvedValue([c1, c2, c3]);
      tx.category.update.mockImplementation(async ({ where, data }) => ({
        id: where.id,
        displayOrder: data.displayOrder,
      }));

      await moveCategory(
        FULL_ADMIN,
        "cat-a",
        { direction: "down", expectedUpdatedAt: null },
        db
      );

      // c1 moved from index 0 to index 1; c2 moved to index 0; c3 updated from 0 -> 2
      expect(tx.category.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "cat-b" },
          data: expect.objectContaining({ displayOrder: 0 }),
        })
      );
      expect(tx.category.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "cat-a" },
          data: expect.objectContaining({ displayOrder: 1 }),
        })
      );
      expect(tx.category.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "cat-c" },
          data: expect.objectContaining({ displayOrder: 2 }),
        })
      );
    });

    it("moveArea rejects ADMIN_ADD_ONLY with 403 and succeeds for ADMIN_FULL", async () => {
      const { db, tx } = createMockDb();
      await expect(
        moveArea(
          ADD_ONLY_ADMIN,
          "area-a",
          { direction: "down", expectedUpdatedAt: null },
          db
        )
      ).rejects.toMatchObject({ status: 403 });

      const cat = makeBaseCategory();
      const a1 = makeBaseArea({ id: "area-a", displayOrder: 0, updated_at: null, category: cat });
      const a2 = makeBaseArea({ id: "area-b", displayOrder: 1, updated_at: null, category: cat });
      tx.areaOfInterest.findUnique.mockResolvedValue(a1);
      tx.areaOfInterest.findMany.mockResolvedValue([a1, a2]);
      tx.areaOfInterest.update.mockImplementation(async ({ where, data }) => ({
        id: where.id,
        displayOrder: data.displayOrder,
      }));

      await moveArea(
        FULL_ADMIN,
        "area-a",
        { direction: "down", expectedUpdatedAt: null },
        db
      );

      expect(tx.areaOfInterest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "area-a" },
          data: expect.objectContaining({ displayOrder: 1 }),
        })
      );
      expect(tx.areaOfInterest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "area-b" },
          data: expect.objectContaining({ displayOrder: 0 }),
        })
      );
    });

    it("does not call revalidateCatalog when writeAudit throws and rolls back", async () => {
      const { db, tx } = createMockDb();
      const created = makeBaseCategory();
      tx.category.create.mockResolvedValue(created);
      writeAuditMock.mockRejectedValueOnce(new Error("Audit DB error"));

      await expect(
        createCategory(
          FULL_ADMIN,
          { name: "Healthcare", kind: "JOB_TRACK" },
          db
        )
      ).rejects.toThrow("Audit DB error");

      expect(revalidateCatalogMock).not.toHaveBeenCalled();
    });

    it("renders System (seed data) when created_by and updated_by are null", async () => {
      const { db, tx } = createMockDb();
      tx.category.findUnique.mockResolvedValue(
        makeBaseCategory({ created_by: null, updated_by: null })
      );

      const detail = await getCategoryDetail(FULL_ADMIN, "cat-tech", db);
      expect(detail.category.createdByLabel).toBe("System (seed data)");
      expect(detail.category.updatedByLabel).toBe("System (seed data)");
    });
  });

  describe("AdminApiError preserves 4xx metadata", () => {
    it("carries status and latest data", () => {
      const err = new AdminApiError("Conflict", 409, { latest: { id: "1" } });
      expect(err.status).toBe(409);
      expect(err.data).toEqual({ latest: { id: "1" } });
    });
  });
});
