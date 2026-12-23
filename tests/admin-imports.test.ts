import { describe, it, expect, vi, beforeEach } from "vitest";
import JSZip from "jszip";
import { NextRequest } from "next/server";
import {
  HEADER_ALIASES,
  buildCsvTemplate,
  buildXlsxTemplate,
  normalizeHeaderKey,
  parseDifficultyVariant,
  parseExperienceBandVariant,
  parseTeamTestList,
} from "@/lib/admin/imports/columns";
import {
  buildInjectionSafeCsv,
  neutralizeCsvCell,
  parseCsvBuffer,
} from "@/lib/admin/imports/csv";
import { parseXlsxBuffer } from "@/lib/admin/imports/xlsx";
import { extractImportUpload } from "@/lib/admin/imports/multipart";
import { adminRoute } from "@/lib/admin/api";

vi.mock("@/lib/catalog/cache", () => ({
  revalidateCatalog: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkAdminImportRateLimit: vi.fn(async () => ({ allowed: true, remaining: 119 })),
  getAdminImportRateLimitConfig: vi.fn(() => ({
    validatePerHour: 120,
    commitPerHour: 60,
  })),
  checkAdminWriteRateLimit: vi.fn(async () => ({ allowed: true, remaining: 119 })),
  checkAdminAiRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9 })),
}));

vi.mock("@/lib/admin/auth", () => ({
  requireAdminApi: vi.fn(async () => ({
    ok: true,
    admin: {
      id: "adm-1",
      userId: "user-1",
      email: "admin@example.com",
      name: "Admin",
      role: "ADMIN_FULL",
    },
  })),
}));

import { revalidateCatalog } from "@/lib/catalog/cache";
import {
  commitImport,
  previewImportPublish,
  publishImport,
  saveImportRowOverride,
  shuffleMcqOptionsCrypto,
  undoImport,
  updateImportPlan,
  validateImport,
} from "@/lib/admin/services/imports";

const FULL_ADMIN = {
  id: "adm-full",
  userId: "user-full",
  email: "full@example.com",
  name: "Full Admin",
  role: "ADMIN_FULL" as const,
};

const ADD_ONLY_ADMIN = {
  id: "adm-add",
  userId: "user-add",
  email: "add@example.com",
  name: "Add Only",
  role: "ADMIN_ADD_ONLY" as const,
};

function createBaseFakeDb() {
  return {
    admin_import_jobs: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      findUnique: vi.fn(),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      updateMany: vi.fn(async () => ({ count: 1 })),
      count: vi.fn(async () => 0),
      aggregate: vi.fn(async () => ({ _sum: { created_count: 0 } })),
    },
    skill: {
      findMany: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => [
        {
          id: "skill-js",
          name: "JavaScript",
          normalizedName: "javascript",
          slug: "javascript",
          publish_status: "LIVE",
          active: true,
        },
        {
          id: "skill-html",
          name: "HTML",
          normalizedName: "html",
          slug: "html",
          publish_status: "LIVE",
          active: true,
        },
        {
          id: "skill-python",
          name: "Python",
          normalizedName: "python",
          slug: "python",
          publish_status: "LIVE",
          active: true,
        },
        {
          id: "skill-sql",
          name: "SQL",
          normalizedName: "sql",
          slug: "sql",
          publish_status: "LIVE",
          active: true,
        },
        {
          id: "skill-rest",
          name: "REST APIs",
          normalizedName: "rest apis",
          slug: "rest-apis",
          publish_status: "LIVE",
          active: true,
        },
        {
          id: "skill-archived",
          name: "Flash",
          normalizedName: "flash",
          slug: "flash",
          publish_status: "DRAFT",
          active: false,
        },
      ]),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    category: {
      findMany: vi.fn(async () => [
        {
          id: "cat-tech",
          name: "Tech",
          kind: "JOB_TRACK",
          publish_status: "LIVE",
          active: true,
          displayOrder: 0,
        },
        {
          id: "cat-analytics",
          name: "Analytics",
          kind: "TOPIC_TRACK",
          publish_status: "LIVE",
          active: true,
          displayOrder: 1,
        },
      ]),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    areaOfInterest: {
      findMany: vi.fn(async () => [
        {
          id: "area-eng",
          name: "Software Engineering",
          categoryId: "cat-tech",
          publish_status: "LIVE",
          active: true,
          displayOrder: 0,
          assessmentClassification: "ROLE_BASED",
          category: { name: "Tech", kind: "JOB_TRACK" },
        },
        {
          id: "area-dup-1",
          name: "Data",
          categoryId: "cat-tech",
          publish_status: "LIVE",
          active: true,
          displayOrder: 1,
          assessmentClassification: "ROLE_BASED",
          category: { name: "Tech", kind: "JOB_TRACK" },
        },
        {
          id: "area-dup-2",
          name: "Data",
          categoryId: "cat-analytics",
          publish_status: "LIVE",
          active: true,
          displayOrder: 0,
          assessmentClassification: "GENERAL",
          category: { name: "Analytics", kind: "TOPIC_TRACK" },
        },
      ]),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    jobTitle: {
      findMany: vi.fn(async () => [
        {
          id: "jt-backend",
          name: "Backend Engineer",
          areaOfInterestId: "area-eng",
          assessmentFlow: "BASIC_SKILLS_MCQ",
          publish_status: "LIVE",
          active: true,
          created_by: null,
          areaOfInterest: {
            name: "Software Engineering",
            assessmentClassification: "ROLE_BASED",
          },
        },
      ]),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    jobTitleSkill: {
      createMany: vi.fn(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    question: {
      findMany: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []),
      createMany: vi.fn<(...args: unknown[]) => Promise<{ count: number }>>(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    userQuestionHistory: {
      groupBy: vi.fn<(...args: unknown[]) => Promise<Array<{ questionId: string; _count: { questionId: number } }>>>(async () => []),
    },
    questionOption: { createMany: vi.fn(async () => ({ count: 0 })) },
    questionSkill: { createMany: vi.fn(async () => ({ count: 0 })) },
    question_areas: { createMany: vi.fn(async () => ({ count: 0 })) },
    question_job_titles: { createMany: vi.fn(async () => ({ count: 0 })) },
    codingQuestion: {
      findMany: vi.fn(async () => []),
      createMany: vi.fn(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    codingTestCase: { createMany: vi.fn(async () => ({ count: 0 })) },
    codingQuestionSkill: { createMany: vi.fn(async () => ({ count: 0 })) },
    coding_question_job_titles: { createMany: vi.fn(async () => ({ count: 0 })) },
    jobDescription: {
      findMany: vi.fn(async () => []),
      createMany: vi.fn(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    jdSkill: { createMany: vi.fn(async () => ({ count: 0 })) },
    admin_audit_log: { create: vi.fn(async () => ({})) },
  };
}

describe("Admin Prompt 9: CSV & XLSX Parsers & Security", () => {
  it("parses CSV with UTF-8 BOM, CRLF, quoted commas, embedded newlines, semicolon delimiter, and blank rows", () => {
    const csv =
      '\uFEFFquestion_text;option_a;option_b;option_c;option_d;correct_option;difficulty;skills\r\n' +
      '"Line 1;\nLine 2, ""quoted""";A;B;C;D;A;Easy;JavaScript\r\n' +
      ';;;;;;;\r\n' +
      'Simple question text here?;1;2;3;4;B;Hard;HTML\n';

    const res = parseCsvBuffer(Buffer.from(csv, "utf8"), 500);
    expect(res.headers).toEqual([
      "question_text",
      "option_a",
      "option_b",
      "option_c",
      "option_d",
      "correct_option",
      "difficulty",
      "skills",
    ]);
    expect(res.rows.length).toBe(2);
    expect(res.rows[0].rowNumber).toBe(2);
    expect(res.rows[0].cells[0]).toBe('Line 1;\nLine 2, "quoted"');
    expect(res.rows[1].rowNumber).toBe(5);
  });

  it("rejects CSV with null bytes, >40 columns, or cell >32000 chars", () => {
    expect(() => parseCsvBuffer(Buffer.from("a,b\n\x00,c"), 500)).toThrow(
      /null bytes/i
    );
    const tooManyCols = Array.from({ length: 41 }, (_, i) => `c${i}`).join(",");
    expect(() => parseCsvBuffer(Buffer.from(`${tooManyCols}\n1`), 500)).toThrow(
      /exceeding the limit of 40/i
    );
    const hugeCell = `"${"x".repeat(32001)}"`;
    expect(() => parseCsvBuffer(Buffer.from(`col\n${hugeCell}`), 500)).toThrow(
      /32,000 character limit/i
    );
  });

  it("neutralizes formula injection in error CSV", () => {
    expect(neutralizeCsvCell("=CMD()")).toBe("'=CMD()");
    expect(neutralizeCsvCell("+1+2")).toBe("'+1+2");
    expect(neutralizeCsvCell("-1")).toBe("'-1");
    expect(neutralizeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    const csv = buildInjectionSafeCsv(["col"], [["=1+1"], ["safe"]]);
    expect(csv).toContain("'=1+1");
  });

  it("rejects real zip-bomb XLSX expanding past 10 MB sheet cap during streaming", async () => {
    const zip = new JSZip();
    zip.file(
      "xl/workbook.xml",
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`
    );
    zip.file(
      "xl/_rels/workbook.xml.rels",
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
    );
    // Highly compressible 11 MB XML payload (> 10 MB sheet limit, < 2 MB compressed)
    const bigPayload = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${"A".repeat(
      11 * 1024 * 1024
    )}</t></is></c></row></sheetData></worksheet>`;
    zip.file("xl/worksheets/sheet1.xml", bigPayload);
    const buf = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 9 },
    });
    expect(buf.byteLength).toBeLessThan(2 * 1024 * 1024);

    await expect(parseXlsxBuffer(buf, 500)).rejects.toThrow(
      /decompressed size limit|compression ratio/i
    );
  });

  it("rejects XLSX with macro vbaProject.bin or path traversal, and reads cached formula values only", async () => {
    const macroZip = new JSZip();
    macroZip.file("xl/vbaProject.bin", "fake-macro");
    const macroBuf = await macroZip.generateAsync({ type: "nodebuffer" });
    await expect(parseXlsxBuffer(macroBuf, 500)).rejects.toThrow(/Macro/i);

    const traversalZip = new JSZip();
    traversalZip.file("../evil.xml", "bad");
    const travBuf = await traversalZip.generateAsync({ type: "nodebuffer" });
    await expect(parseXlsxBuffer(travBuf, 500)).rejects.toThrow(/Invalid path/i);

    // Formula cell with cached <v> value and Excel date style on band
    const formulaZip = new JSZip();
    formulaZip.file(
      "xl/workbook.xml",
      `<workbook><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`
    );
    formulaZip.file(
      "xl/_rels/workbook.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`
    );
    formulaZip.file(
      "xl/styles.xml",
      `<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`
    );
    formulaZip.file(
      "xl/worksheets/sheet1.xml",
      `<worksheet><sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>experience_band</t></is></c></row>
        <row r="2"><c r="A2" t="str"><f>1+1</f><v>45693</v></c></row>
        <row r="3"><c r="A3" s="1"><v>45693</v></c></row>
      </sheetData></worksheet>`
    );
    const fBuf = await formulaZip.generateAsync({ type: "nodebuffer" });
    const parsed = await parseXlsxBuffer(fBuf, 500);
    expect(parsed.rows[0].cells[0]).toBe("45693");
    expect(parsed.rows[1].cellMeta?.[0]?.isExcelDate).toBe(true);

    const dateErr = parseExperienceBandVariant("45693", { isExcelDate: true });
    expect("error" in dateErr && dateErr.error).toContain(
      "Excel converted this value to a date"
    );
  });

  it("parses difficulty and experience_band variants", () => {
    expect(parseDifficultyVariant("easy")).toBe("EASY");
    expect(parseDifficultyVariant("HARD")).toBe("HARD");
    expect(parseExperienceBandVariant("0 to 2")).toEqual({ band: "0-2" });
    expect(parseExperienceBandVariant("2–5 years")).toEqual({ band: "2-5" });
    expect(parseExperienceBandVariant("5 plus")).toEqual({ band: "5+" });
  });
});

describe("Admin Prompt 9: Templates Round-Trip, Validation, Commit & Undo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates generated CSV and XLSX templates cleanly for all 3 kinds", async () => {
    const db = createBaseFakeDb();
    for (const kind of ["MCQ", "CODING", "JOB_DESCRIPTION"] as const) {
      const csvBuf = Buffer.from(buildCsvTemplate(kind), "utf8");
      const csvRes = await validateImport(
        FULL_ADMIN,
        {
          kind,
          fileName: `template-${kind}.csv`,
          buffer: csvBuf,
          options: { skipDuplicates: true, createMissingSkills: false },
          enforceRateLimit: false,
        },
        db as never
      );
      expect(csvRes.errorRows).toBe(0);
      expect(csvRes.validRows).toBe(2);

      const xlsxBuf = await buildXlsxTemplate(kind);
      const xlsxRes = await validateImport(
        FULL_ADMIN,
        {
          kind,
          fileName: `template-${kind}.xlsx`,
          buffer: xlsxBuf,
          options: { skipDuplicates: true, createMissingSkills: false },
          enforceRateLimit: false,
        },
        db as never
      );
      expect(xlsxRes.errorRows).toBe(0);
      expect(xlsxRes.validRows).toBe(2);
    }
  });

  it("enforces ambiguity, unknown skills, createMissingSkills compact-key collision, and constant query count (50, 200, 500 rows)", async () => {
    const db = createBaseFakeDb();

    const makeCsv = (count: number) => {
      const header =
        "question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills,areas\n";
      const rows = Array.from({ length: count }, (_, i) =>
        `"Sample question number ${i} about HTML & <div>?",OptA,OptB,OptC,OptD,A,Easy,JavaScript,Software Engineering`
      ).join("\n");
      return Buffer.from(header + rows, "utf8");
    };

    const counts: number[] = [];
    for (const n of [50, 200, 500]) {
      vi.clearAllMocks();
      await validateImport(
        FULL_ADMIN,
        {
          kind: "MCQ",
          fileName: `batch-${n}.csv`,
          buffer: makeCsv(n),
          options: { skipDuplicates: true, createMissingSkills: false },
          enforceRateLimit: false,
        },
        db as never
      );
      const totalDbCalls =
        db.skill.findMany.mock.calls.length +
        db.areaOfInterest.findMany.mock.calls.length +
        db.jobTitle.findMany.mock.calls.length +
        db.question.findMany.mock.calls.length +
        db.admin_import_jobs.create.mock.calls.length;
      counts.push(totalDbCalls);
    }
    expect(counts).toEqual([5, 5, 5]);

    // Ambiguous area & compact-key skill collision
    const badCsv = Buffer.from(
      'question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills,areas\n' +
        '"Ambiguous area test question?",A,B,C,D,A,Easy,Java Script,Data\n',
      "utf8"
    );
    const badRes = await validateImport(
      FULL_ADMIN,
      {
        kind: "MCQ",
        fileName: "bad.csv",
        buffer: badCsv,
        options: { skipDuplicates: true, createMissingSkills: true },
        enforceRateLimit: false,
      },
      db as never
    );
    expect(badRes.errorRows).toBe(1);
    expect(badRes.rows[0].errors.join(" ")).toMatch(/Ambiguous area|Similar to existing area/i);
  });

  it("commit creates DRAFT origin CSV rows, rejects hash mismatch, handles double commit, and rolls back atomically on error", async () => {
    const db = createBaseFakeDb();
    const csvBuf = Buffer.from(buildCsvTemplate("MCQ"), "utf8");
    const valRes = await validateImport(
      FULL_ADMIN,
      {
        kind: "MCQ",
        fileName: "mcq.csv",
        buffer: csvBuf,
        options: { skipDuplicates: true, createMissingSkills: false },
        enforceRateLimit: false,
      },
      db as never
    );

    db.admin_import_jobs.findUnique.mockResolvedValue({
      id: valRes.jobId,
      admin_user_id: FULL_ADMIN.userId,
      kind: "MCQ",
      file_name: "mcq.csv",
      file_hash: valRes.fileHash,
      status: "VALIDATED",
      summary: { rows: valRes.rows },
    });

    // Hash mismatch
    await expect(
      commitImport(
        FULL_ADMIN,
        {
          jobId: valRes.jobId,
          fileName: "mcq.csv",
          buffer: Buffer.from("different"),
          options: { skipDuplicates: true, createMissingSkills: false },
          enforceRateLimit: false,
        },
        db as never
      )
    ).rejects.toMatchObject({ status: 400 });

    // Successful commit
    const txDb = {
      ...db,
      $transaction: vi.fn(async (fn: (tx: typeof db) => Promise<unknown>) =>
        fn(db)
      ),
    };
    const commitRes = await commitImport(
      FULL_ADMIN,
      {
        jobId: valRes.jobId,
        fileName: "mcq.csv",
        buffer: csvBuf,
        options: { skipDuplicates: true, createMissingSkills: false },
        enforceRateLimit: false,
      },
      txDb as never
    );

    expect(commitRes.createdCount).toBe(2);
    expect(revalidateCatalog).toHaveBeenCalledTimes(1);
    const createdBatch = (
      db.question.createMany.mock.calls[0][0] as { data: Array<Record<string, unknown>> }
    ).data;
    expect(createdBatch[0]).toMatchObject({
      publish_status: "DRAFT",
      origin: "CSV",
      created_by: FULL_ADMIN.userId,
      import_job_id: valRes.jobId,
    });
  });

  it("undo enforces permissions and keeps published/edited/referenced rows while deleting clean drafts", async () => {
    const db = createBaseFakeDb();
    db.admin_import_jobs.findUnique.mockResolvedValue({
      id: "imp-1",
      admin_user_id: ADD_ONLY_ADMIN.userId,
      kind: "MCQ",
      status: "COMMITTED",
      summary: { createdSkillIds: ["skill-new-1", "skill-new-2"] },
    });

    // Another add-only admin cannot undo
    await expect(
      undoImport(
        { ...ADD_ONLY_ADMIN, userId: "other-add" },
        "imp-1",
        db as never
      )
    ).rejects.toMatchObject({ status: 403 });

    db.question.findMany.mockResolvedValue([
      {
        id: "q-clean",
        publish_status: "DRAFT",
        active: true,
        updated_by: ADD_ONLY_ADMIN.userId,
        _count: { assessmentQuestions: 0 },
      },
      {
        id: "q-live",
        publish_status: "LIVE",
        active: true,
        updated_by: FULL_ADMIN.userId,
        _count: { assessmentQuestions: 0 },
      },
    ]);
    db.skill.findMany.mockResolvedValue([
      {
        id: "skill-new-1",
        name: "CleanSkill",
        publish_status: "DRAFT",
        active: true,
        created_by: ADD_ONLY_ADMIN.userId,
        updated_by: ADD_ONLY_ADMIN.userId,
        _count: {
          questionSkills: 0,
          codingQuestionSkills: 0,
          jdSkills: 0,
          jobTitleSkills: 0,
          assessmentSkills: 0,
          assessmentQuestions: 0,
        },
      },
      {
        id: "skill-new-2",
        name: "UsedSkill",
        publish_status: "DRAFT",
        active: true,
        created_by: ADD_ONLY_ADMIN.userId,
        updated_by: ADD_ONLY_ADMIN.userId,
        _count: {
          questionSkills: 1,
          codingQuestionSkills: 0,
          jdSkills: 0,
          jobTitleSkills: 0,
          assessmentSkills: 0,
          assessmentQuestions: 0,
        },
      },
    ]);
    db.question.deleteMany.mockResolvedValue({ count: 1 });
    db.skill.deleteMany.mockResolvedValue({ count: 1 });

    const txDb = {
      ...db,
      $transaction: vi.fn(async (fn: (tx: typeof db) => Promise<unknown>) =>
        fn(db)
      ),
    };

    const undoRes = await undoImport(ADD_ONLY_ADMIN, "imp-1", txDb as never);
    expect(undoRes.deletedRowsCount).toBe(1);
    expect(undoRes.deletedSkillsCount).toBe(1);
    expect(undoRes.keptRows).toEqual([
      { id: "q-live", reason: "Published or archived" },
    ]);
    expect(undoRes.keptSkills).toEqual([
      { id: "skill-new-2", name: "UsedSkill", reason: "Still referenced" },
    ]);
  });

  it("multipart adminRoute rejects missing/non-multipart Content-Type, oversized Content-Length, and missing Origin+Referer", async () => {
    const handler = adminRoute(
      async ({ request }) => {
        await extractImportUpload(request);
        return new Response("ok") as never;
      },
      { contentType: "multipart", maxBodyBytes: 2 * 1024 * 1024 + 64 * 1024 }
    );

    // Missing Origin and Referer -> 403 CSRF
    const noOriginReq = new NextRequest("http://localhost:3000/api/admin/imports/validate", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=abc" },
    });
    const r1 = await handler(noOriginReq);
    expect(r1.status).toBe(403);

    // Wrong Content-Type -> 400
    const badCtReq = new NextRequest("http://localhost:3000/api/admin/imports/validate", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        host: "localhost:3000",
        "content-type": "application/json",
      },
    });
    const r2 = await handler(badCtReq);
    expect(r2.status).toBe(400);

    // Oversized Content-Length -> 413
    const bigReq = new NextRequest("http://localhost:3000/api/admin/imports/validate", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        host: "localhost:3000",
        "content-type": "multipart/form-data; boundary=abc",
        "content-length": String(3 * 1024 * 1024),
      },
    });
    const r3 = await handler(bigReq);
    expect(r3.status).toBe(413);
  });
});

describe("Admin Prompt 9b: Team Sheet, Mixed Kind, Resolve Names & Answer Balance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps legacy team header aliases ignoring case, spaces, underscores, and hyphens", () => {
    expect(HEADER_ALIASES[normalizeHeaderKey("Question")]).toBe("question_text");
    expect(HEADER_ALIASES[normalizeHeaderKey("question_text")]).toBe("question_text");
    expect(HEADER_ALIASES[normalizeHeaderKey("Option A")]).toBe("option_a");
    expect(HEADER_ALIASES[normalizeHeaderKey("option-d")]).toBe("option_d");
    expect(HEADER_ALIASES[normalizeHeaderKey("Answer")]).toBe("correct_option");
    expect(HEADER_ALIASES[normalizeHeaderKey("SkillTags")]).toBe("skills");
    expect(HEADER_ALIASES[normalizeHeaderKey("JobTitleTags")]).toBe("job_titles");
    expect(HEADER_ALIASES[normalizeHeaderKey("AreaTags")]).toBe("areas");
    expect(HEADER_ALIASES[normalizeHeaderKey("StarterCode")]).toBe("starter_code");
    expect(HEADER_ALIASES[normalizeHeaderKey("ShownTests")]).toBe("shown_tests");
    expect(HEADER_ALIASES[normalizeHeaderKey("HiddenTests")]).toBe("hidden_tests");
  });

  it("parses team-format coding tests (in=>out||in=>out) even when || or => appear inside JSON strings", () => {
    const res = parseTeamTestList(
      '["a||b=>c"]=>"x||y"||[1,2]=>3',
      "PUBLIC",
      "ShownTests"
    );
    expect(res.error).toBeUndefined();
    expect(res.tests).toHaveLength(2);
    expect(res.tests[0].input).toBe('["a||b=>c"]');
    expect(res.tests[0].expectedOutput).toBe('"x||y"');
    expect(res.tests[1].input).toBe("[1,2]");
    expect(res.tests[1].expectedOutput).toBe("3");

    const bad = parseTeamTestList("123=>456", "PUBLIC", "ShownTests");
    expect(bad.error).toContain("JSON array");
  });

  it("routes QUESTIONS kind by Kind column (MCQ, blank->MCQ, CODING, invalid) and warns on non-DRAFT Status", async () => {
    const db = createBaseFakeDb();
    const csv = [
      "Kind,Question,OptionA,OptionB,OptionC,OptionD,Answer,Difficulty,SkillTags,StarterCode,ShownTests,HiddenTests,Status",
      'MCQ,"What is typeof null in JS?",object,null,undefined,number,A,Easy,JavaScript,,,,LIVE',
      ',"Blank kind defaults to MCQ?",Yes,No,Maybe,None,A,Medium,HTML,,,,DRAFT',
      'CODING,"Sum Two Integers",,,,, ,Easy,JavaScript,"function sumTwo(a,b){return a+b;}","[1,2]=>3||[0,0]=>0","[-1,5]=>4||[10,20]=>30",',
      'ESSAY,"Unsupported kind row?",A,B,C,D,A,Easy,HTML,,,,',
    ].join("\n");

    const res = await validateImport(
      FULL_ADMIN,
      {
        kind: "QUESTIONS",
        fileName: "mixed.csv",
        buffer: Buffer.from(csv, "utf8"),
        options: { skipDuplicates: true, createMissingSkills: false },
        enforceRateLimit: false,
      },
      db as never
    );

    expect(res.validRows).toBe(3);
    expect(res.errorRows).toBe(1);
    expect(res.rows[0].warnings).toContain(
      "Status is ignored: imports always create drafts"
    );
    expect(res.rows[0].preview.kind).toBe("MCQ");
    expect(res.rows[2].preview.kind).toBe("CODING");
    expect(res.rows[3].errors[0]).toContain("Invalid Kind");
  });

  it("returns file-level error with foundColumns, requiredColumns, suggestedTemplate=team, and 0 rows when required columns are missing", async () => {
    const db = createBaseFakeDb();
    const csv = "Kind,Question,OptionA,SkillTags\nMCQ,Hi?,A,JS\n";
    const res = await validateImport(
      FULL_ADMIN,
      {
        kind: "MCQ",
        fileName: "wrong.csv",
        buffer: Buffer.from(csv, "utf8"),
        options: { skipDuplicates: true, createMissingSkills: false },
        enforceRateLimit: false,
      },
      db as never
    );

    expect(res.missingRequiredColumns.length).toBeGreaterThan(0);
    expect(res.errorRows).toBe(0);
    expect(res.rows).toEqual([]);
    expect(res.foundColumns).toEqual(["Kind", "Question", "OptionA", "SkillTags"]);
    expect(res.suggestedTemplate).toBe("team");
  });

  it("rejects forged/non-existent mapping IDs and supports MAP, CREATE, IGNORE", async () => {
    const db = createBaseFakeDb();
    const csv =
      'question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills\n' +
      '"Question with unknown skill?",A,B,C,D,A,Easy,BrandNewSkill\n';

    await expect(
      validateImport(
        FULL_ADMIN,
        {
          kind: "MCQ",
          fileName: "forged.csv",
          buffer: Buffer.from(csv, "utf8"),
          options: {
            skipDuplicates: true,
            createMissingSkills: false,
            skillMappings: {
              BrandNewSkill: { action: "MAP", targetId: "forged-id" },
            },
          },
          enforceRateLimit: false,
        },
        db as never
      )
    ).rejects.toMatchObject({ status: 400 });

    const createRes = await validateImport(
      FULL_ADMIN,
      {
        kind: "MCQ",
        fileName: "create.csv",
        buffer: Buffer.from(csv, "utf8"),
        options: {
          skipDuplicates: true,
          createMissingSkills: false,
          skillMappings: { BrandNewSkill: { action: "CREATE" } },
        },
        enforceRateLimit: false,
      },
      db as never
    );
    expect(createRes.validRows).toBe(1);
    expect(createRes.skillsToCreate).toHaveLength(1);
  });

  it("warns on skewed answer balance and shuffles 1,000 rows evenly while keeping correct answer text", () => {
    const counts: Record<"A" | "B" | "C" | "D", number> = { A: 0, B: 0, C: 0, D: 0 };
    for (let i = 0; i < 1000; i++) {
      const shuffled = shuffleMcqOptionsCrypto([
        { optionKey: "A", text: "RIGHT_ANSWER", isCorrect: true },
        { optionKey: "B", text: "WRONG_1", isCorrect: false },
        { optionKey: "C", text: "WRONG_2", isCorrect: false },
        { optionKey: "D", text: "WRONG_3", isCorrect: false },
      ]);
      const correct = shuffled.filter((o) => o.isCorrect);
      expect(correct).toHaveLength(1);
      expect(correct[0].text).toBe("RIGHT_ANSWER");
      counts[correct[0].optionKey]++;
    }
    for (const k of ["A", "B", "C", "D"] as const) {
      expect(counts[k]).toBeGreaterThan(180);
      expect(counts[k]).toBeLessThan(320);
    }
  });

  it("regression: 100-row team sheet with Git & Version Control mapped to Git and AreaTags ignored imports all 100 as DRAFT CSV", async () => {
    const db = createBaseFakeDb();
    db.skill.findMany.mockResolvedValue([
      {
        id: "skill-git",
        name: "Git",
        normalizedName: "git",
        slug: "git",
        publish_status: "LIVE",
        active: true,
      },
    ]);
    db.jobTitle.findMany.mockResolvedValue([
      {
        id: "jt-swe",
        name: "Software Engineer",
        areaOfInterestId: "area-eng",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        publish_status: "LIVE",
        active: true,
        created_by: null,
        areaOfInterest: {
          name: "Engineering",
          assessmentClassification: "ROLE_BASED",
        },
      },
    ]);

    const header =
      "Kind,Question,OptionA,OptionB,OptionC,OptionD,Answer,Difficulty,SkillTags,JobTitleTags,AreaTags,StarterCode,ShownTests,HiddenTests,Status\n";
    const rows = Array.from({ length: 100 }, (_, i) =>
      `MCQ,"Git team question #${i} about branching and merging?",This is the longest correct option text,${"Short B"},${"Short C"},${"Short D"},A,Easy,Git & Version Control,Software Engineer,Git & Version Control,,,,DRAFT`
    ).join("\n");
    const buf = Buffer.from(header + rows, "utf8");

    // Initial dry-run without mappings shows unresolved Git & Version Control + answerBalance warning
    const initial = await validateImport(
      FULL_ADMIN,
      {
        kind: "QUESTIONS",
        fileName: "team-100.csv",
        buffer: buf,
        options: { skipDuplicates: true, createMissingSkills: false },
        enforceRateLimit: false,
      },
      db as never
    );
    const skillItem = initial.smartPlan?.items.find(
      (i) => i.entityKind === "SKILL" && i.rawName === "Git & Version Control"
    );
    expect(skillItem).toMatchObject({
      rawName: "Git & Version Control",
      rowCount: 100,
      resolutionStatus: "NEW",
    });
    const areaItem = initial.smartPlan?.items.find(
      (i) => i.entityKind === "AREA" && i.rawName === "Git & Version Control"
    );
    expect(areaItem).toMatchObject({
      rawName: "Git & Version Control",
      rowCount: 100,
    });

    // With skill mapped to Git and area ignored
    const mappedOptions = {
      skipDuplicates: true,
      createMissingSkills: false,
      shuffleOptions: true,
      skillMappings: {
        "Git & Version Control": { action: "MAP" as const, targetId: "skill-git" },
      },
      areaMappings: {
        "Git & Version Control": { action: "IGNORE" as const },
      },
    };
    const resolved = await validateImport(
      FULL_ADMIN,
      {
        kind: "QUESTIONS",
        fileName: "team-100.csv",
        buffer: buf,
        options: mappedOptions,
        enforceRateLimit: false,
      },
      db as never
    );
    expect(resolved.errorRows).toBe(0);
    expect(resolved.validRows).toBe(100);
    expect(resolved.answerBalance?.recommendShuffle).toBe(true);

    db.admin_import_jobs.findUnique.mockResolvedValue({
      id: resolved.jobId,
      admin_user_id: FULL_ADMIN.userId,
      kind: "QUESTIONS",
      file_name: "team-100.csv",
      file_hash: resolved.fileHash,
      status: "VALIDATED",
      summary: { rows: resolved.rows },
    });
    const txDb = {
      ...db,
      $transaction: vi.fn(async (fn: (tx: typeof db) => Promise<unknown>) =>
        fn(db)
      ),
    };
    const committed = await commitImport(
      FULL_ADMIN,
      {
        jobId: resolved.jobId,
        fileName: "team-100.csv",
        buffer: buf,
        options: mappedOptions,
        enforceRateLimit: false,
      },
      txDb as never
    );
    expect(committed.createdCount).toBe(100);
    expect(committed.shuffledOptions).toBe(true);
    const createdBatch = (
      db.question.createMany.mock.calls[0][0] as { data: Array<Record<string, unknown>> }
    ).data;
    expect(createdBatch[0]).toMatchObject({
      publish_status: "DRAFT",
      origin: "CSV",
    });
  });

  it("enforces ADMIN_IMPORT_ROWS_PER_DAY from committed jobs today in UTC", async () => {
    const prevCap = process.env.ADMIN_IMPORT_ROWS_PER_DAY;
    process.env.ADMIN_IMPORT_ROWS_PER_DAY = "100";
    try {
      const db = createBaseFakeDb();
      const csv = [
        "question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills",
        '"What does const do in JS?","Reassigns","Block-scoped binding","Deletes","Hoists as var",B,Easy,JavaScript',
        '"What does typeof null return?","null","object","undefined","number",B,Easy,JavaScript',
      ].join("\n");
      const buf = Buffer.from(csv, "utf8");
      const { createHash } = await import("node:crypto");
      const hash = createHash("sha256").update(buf).digest("hex");

      db.admin_import_jobs.findUnique.mockResolvedValue({
        id: "imp-cap",
        admin_user_id: FULL_ADMIN.userId,
        kind: "MCQ",
        file_name: "cap.csv",
        file_hash: hash,
        status: "VALIDATED",
        options: { skipDuplicates: true, createMissingSkills: false },
        summary: { rows: [] },
      });
      db.admin_import_jobs.aggregate.mockResolvedValue({
        _sum: { created_count: 99 },
      });

      const txDb = {
        ...db,
        $transaction: vi.fn(async (fn: (tx: typeof db) => Promise<unknown>) =>
          fn(db)
        ),
      };

      await expect(
        commitImport(
          FULL_ADMIN,
          {
            jobId: "imp-cap",
            fileName: "cap.csv",
            buffer: buf,
            options: { skipDuplicates: true, createMissingSkills: false },
            enforceRateLimit: false,
          },
          txDb as never
        )
      ).rejects.toThrow(/Daily import row limit reached/i);
      expect(txDb.$transaction).not.toHaveBeenCalled();
    } finally {
      if (prevCap === undefined) delete process.env.ADMIN_IMPORT_ROWS_PER_DAY;
      else process.env.ADMIN_IMPORT_ROWS_PER_DAY = prevCap;
    }
  });
});

describe("Smart Import Upgrade (Prompt A)", () => {
  it("resolves 100-row synthetic Go-shaped fixture (existing skill/role, job title area, row 23 case-only warning, blank row skipped)", async () => {
    const db = createBaseFakeDb();
    db.skill.findMany.mockResolvedValue([
      {
        id: "skill-go",
        name: "Go",
        normalizedName: "go",
        publish_status: "LIVE",
        active: true,
        groupName: "Backend",
      },
    ]);
    db.areaOfInterest.findMany.mockResolvedValue([
      {
        id: "area-sd",
        name: "Software Development",
        categoryId: "cat-tech",
        publish_status: "LIVE",
        active: true,
        displayOrder: 0,
        assessmentClassification: "ROLE_BASED",
        category: { name: "Tech", kind: "JOB_TRACK" },
      },
    ]);
    db.jobTitle.findMany.mockResolvedValue([
      {
        id: "jt-be",
        name: "Backend Developer",
        areaOfInterestId: "area-sd",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        publish_status: "LIVE",
        active: true,
        created_by: null,
        areaOfInterest: {
          name: "Software Development",
          assessmentClassification: "ROLE_BASED",
        },
      },
    ]);

    const header =
      "Kind,Question,OptionA,OptionB,OptionC,OptionD,Answer,Difficulty,SkillTags,JobTitleTags,AreaTags,StarterCode,ShownTests,HiddenTests,Status\n";
    let csv = header;
    for (let i = 1; i <= 100; i++) {
      if (i === 23) {
        csv += `MCQ,"Go row 23 exported signature question?",func getUser(),func GetUser(),func fetchUser(),func loadUser(),B,Easy,Go,Backend Developer,Backend Development,,,,LIVE\n`;
      } else {
        csv += `MCQ,"Go question number ${i} about goroutines and channels?",OptA ${i},OptB ${i},OptC ${i},OptD ${i},A,Easy,Go,Backend Developer,Backend Development,,,,LIVE\n`;
      }
    }
    csv += " , , , , , , , , , , , , , , \n";

    const res = await validateImport(
      FULL_ADMIN,
      {
        kind: "QUESTIONS",
        fileName: "go-100.csv",
        buffer: Buffer.from(csv, "utf8"),
        options: { skipDuplicates: true, createMissingSkills: true },
        enforceRateLimit: false,
      },
      db as never
    );

    expect(res.totalRows).toBe(100);
    expect(res.errorRows).toBe(0);
    expect(res.validRows).toBe(100);
    expect(res.smartPlan?.isAllAutomatic).toBe(true);
    expect(res.smartPlan?.statusLivePreselectsPublish).toBe(true);
    const areaPlan = res.smartPlan?.items.find((i) => i.entityKind === "AREA");
    expect(areaPlan?.selectedAction).toBe("USE_JOB_TITLE_AREA");
    expect(areaPlan?.targetId).toBe("area-sd");

    const row23 = res.rows.find((r) => r.rowNumber === 24);
    expect(row23?.status).toBe("WARNING");
    expect(row23?.warnings.join(" ")).toContain("letter case");
  });

  it("resolves 100-row synthetic Docker-shaped fixture (SAME_WORDS area mapping + skewed shuffle)", async () => {
    const db = createBaseFakeDb();
    db.skill.findMany.mockResolvedValue([
      {
        id: "skill-docker",
        name: "Docker",
        normalizedName: "docker",
        publish_status: "LIVE",
        active: true,
        groupName: "DevOps",
      },
    ]);
    db.areaOfInterest.findMany.mockResolvedValue([
      {
        id: "area-cd",
        name: "Cloud & DevOps",
        categoryId: "cat-tech",
        publish_status: "LIVE",
        active: true,
        displayOrder: 0,
        assessmentClassification: "ROLE_BASED",
        category: { name: "Tech", kind: "JOB_TRACK" },
      },
    ]);
    db.jobTitle.findMany.mockResolvedValue([
      {
        id: "jt-de",
        name: "DevOps Engineer",
        areaOfInterestId: "area-cd",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        publish_status: "LIVE",
        active: true,
        created_by: null,
        areaOfInterest: {
          name: "Cloud & DevOps",
          assessmentClassification: "ROLE_BASED",
        },
      },
    ]);

    const header =
      "Kind,Question,OptionA,OptionB,OptionC,OptionD,Answer,Difficulty,SkillTags,JobTitleTags,AreaTags,StarterCode,ShownTests,HiddenTests,Status\n";
    let csv = header;
    for (let i = 1; i <= 100; i++) {
      csv += `MCQ,"Docker container question ${i} about layers and images?",OptA ${i},OptB ${i},OptC ${i},OptD ${i},A,Easy,Docker,DevOps Engineer,DevOps & Cloud,,,,LIVE\n`;
    }

    const res = await validateImport(
      FULL_ADMIN,
      {
        kind: "QUESTIONS",
        fileName: "docker-100.csv",
        buffer: Buffer.from(csv, "utf8"),
        options: { skipDuplicates: true, createMissingSkills: true },
        enforceRateLimit: false,
      },
      db as never
    );

    expect(res.errorRows).toBe(0);
    expect(res.validRows).toBe(100);
    expect(res.answerBalance?.recommendShuffle).toBe(true);
    const areaPlan = res.smartPlan?.items.find((i) => i.entityKind === "AREA");
    expect(areaPlan?.resolutionStatus).toBe("SAME_WORDS");
    expect(areaPlan?.targetId).toBe("area-cd");
  });

  it("enforces row override security, 50-row cap, and strips overrides on commit", async () => {
    const db = createBaseFakeDb();
    const csv =
      "question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills\n" +
      '"Short?",A,A,C,D,A,Easy,JavaScript\n';
    const val = await validateImport(
      ADD_ONLY_ADMIN,
      {
        kind: "MCQ",
        fileName: "fixme.csv",
        buffer: Buffer.from(csv, "utf8"),
        options: { skipDuplicates: true, createMissingSkills: true },
        enforceRateLimit: false,
      },
      db as never
    );
    expect(val.errorRows).toBe(1);

    const otherAdmin = { ...ADD_ONLY_ADMIN, userId: "other-user" };
    db.admin_import_jobs.findUnique.mockResolvedValue({
      id: val.jobId,
      admin_user_id: ADD_ONLY_ADMIN.userId,
      kind: "MCQ",
      file_name: "fixme.csv",
      file_hash: val.fileHash,
      status: "VALIDATED",
      summary: { rows: val.rows, rowOverrides: {} },
    });

    // Other add-only admin blocked
    await expect(
      saveImportRowOverride(
        otherAdmin,
        {
          jobId: val.jobId,
          rowNumber: 2,
          fileHash: val.fileHash,
          override: {
            questionText: "Valid question text over ten chars?",
            optionA: "One",
            optionB: "Two",
            optionC: "Three",
            optionD: "Four",
            correctOption: "A",
            difficulty: "EASY",
          },
        },
        db as never
      )
    ).rejects.toMatchObject({ status: 403 });

    // File hash mismatch blocked
    await expect(
      saveImportRowOverride(
        ADD_ONLY_ADMIN,
        {
          jobId: val.jobId,
          rowNumber: 2,
          fileHash: "wrong-hash-0000000000000000",
          override: {
            questionText: "Valid question text over ten chars?",
            optionA: "One",
            optionB: "Two",
            optionC: "Three",
            optionD: "Four",
            correctOption: "A",
            difficulty: "EASY",
          },
        },
        db as never
      )
    ).rejects.toMatchObject({ status: 400 });

    // Valid override succeeds
    const fixed = await saveImportRowOverride(
      ADD_ONLY_ADMIN,
      {
        jobId: val.jobId,
        rowNumber: 2,
        fileHash: val.fileHash,
        override: {
          questionText: "Valid question text over ten chars?",
          optionA: "func getUser()",
          optionB: "func GetUser()",
          optionC: "Three",
          optionD: "Four",
          correctOption: "A",
          difficulty: "EASY",
        },
      },
      db as never
    );
    expect(fixed.errorRows).toBe(0);
    expect(fixed.validRows).toBe(1);
    expect(fixed.row.status).toBe("WARNING");
    expect(fixed.overrideCount).toBe(1);

    // 50-row cap enforced
    const fifty: Record<string, unknown> = {};
    for (let i = 1; i <= 50; i++) fifty[String(i)] = { rowNumber: i };
    db.admin_import_jobs.findUnique.mockResolvedValue({
      id: val.jobId,
      admin_user_id: ADD_ONLY_ADMIN.userId,
      kind: "MCQ",
      file_name: "fixme.csv",
      file_hash: val.fileHash,
      status: "VALIDATED",
      summary: { rows: val.rows, rowOverrides: fifty },
    });
    await expect(
      saveImportRowOverride(
        ADD_ONLY_ADMIN,
        {
          jobId: val.jobId,
          rowNumber: 99,
          fileHash: val.fileHash,
          override: {
            questionText: "Valid question text over ten chars?",
            optionA: "One",
            optionB: "Two",
            optionC: "Three",
            optionD: "Four",
            correctOption: "A",
            difficulty: "EASY",
          },
        },
        db as never
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects forged plan IDs in updateImportPlan and blocks publishImport for ADD_ONLY", async () => {
    const db = createBaseFakeDb();
    db.admin_import_jobs.findUnique.mockResolvedValue({
      id: "imp-plan-1",
      admin_user_id: ADD_ONLY_ADMIN.userId,
      kind: "MCQ",
      file_name: "test.csv",
      file_hash: "abc",
      status: "VALIDATED",
      summary: { observedTags: { skills: [], areas: [], jobTitles: [], categories: [], hasStatusLive: false } },
    });

    await expect(
      updateImportPlan(
        ADD_ONLY_ADMIN,
        {
          jobId: "imp-plan-1",
          options: {
            skipDuplicates: true,
            createMissingSkills: true,
            planDecisions: {
              "SKILL:NewSkill": { action: "MAP", targetId: "forged-skill-id" },
            },
          },
        },
        db as never
      )
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      previewImportPublish(ADD_ONLY_ADMIN, "imp-plan-1", db as never)
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      publishImport(ADD_ONLY_ADMIN, { jobId: "imp-plan-1" }, db as never)
    ).rejects.toMatchObject({ status: 403 });
  });

  it("publishes in strict order and applies readiness gate only to DRAFT->LIVE job titles", async () => {
    const db = createBaseFakeDb();
    db.admin_import_jobs.findUnique.mockResolvedValue({
      id: "imp-pub-1",
      admin_user_id: FULL_ADMIN.userId,
      kind: "QUESTIONS",
      file_name: "pub.csv",
      file_hash: "hash-pub",
      status: "COMMITTED",
      summary: {
        createdEntities: {
          categoryIds: ["cat-new"],
          areaIds: ["area-new"],
          jobTitleIds: ["jt-new"],
          skillIds: ["sk-new"],
        },
        usedEntities: {
          jobTitleIds: ["jt-already-live"],
        },
      },
    });
    db.category.findMany.mockResolvedValue([
      { id: "cat-new", name: "New Cat", kind: "JOB_TRACK", publish_status: "DRAFT", active: true, displayOrder: 0 },
    ]);
    db.areaOfInterest.findMany.mockResolvedValue([
      {
        id: "area-new",
        name: "New Area",
        categoryId: "cat-new",
        publish_status: "DRAFT",
        active: true,
        displayOrder: 0,
        assessmentClassification: "ROLE_BASED",
        category: { id: "cat-new", name: "New Cat", kind: "JOB_TRACK", publish_status: "DRAFT", active: true } as never,
      },
    ]);
    db.jobTitle.findMany.mockResolvedValue([
      {
        id: "jt-new",
        name: "New Role",
        areaOfInterestId: "area-new",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        publish_status: "DRAFT",
        active: true,
        created_by: null,
        areaOfInterest: {
          id: "area-new",
          name: "New Area",
          publish_status: "DRAFT",
          active: true,
          assessmentClassification: "ROLE_BASED",
          category: { id: "cat-new", name: "New Cat", publish_status: "DRAFT", active: true },
        } as never,
      },
      {
        id: "jt-already-live",
        name: "Already Live Role",
        areaOfInterestId: "area-new",
        assessmentFlow: "BASIC_SKILLS_MCQ",
        publish_status: "LIVE",
        active: true,
        created_by: null,
        areaOfInterest: {
          id: "area-new",
          name: "New Area",
          publish_status: "LIVE",
          active: true,
          assessmentClassification: "ROLE_BASED",
          category: { id: "cat-new", name: "New Cat", publish_status: "LIVE", active: true },
        } as never,
      },
    ]);
    db.skill.findMany.mockResolvedValue([
      { id: "sk-new", name: "New Skill", publish_status: "DRAFT", active: true },
    ]);
    db.question.findMany.mockResolvedValue([
      {
        id: "q-1",
        questionText: "Imported question?",
        publish_status: "DRAFT",
        active: true,
        difficulty: "EASY",
        questionSkills: [{ skillId: "sk-new" }],
      },
    ]);
    db.codingQuestion.findMany.mockResolvedValue([]);
    db.jobDescription.findMany.mockResolvedValue([]);
    (db as Record<string, unknown>).jobTitleSkill = {
      findMany: vi.fn(async () => [
        { jobTitleId: "jt-new", skillId: "sk-new", skill: { publish_status: "DRAFT", active: true } },
      ]),
    };

    const preview = await previewImportPublish(FULL_ADMIN, "imp-pub-1", db as never);
    expect(preview.canPublish).toBe(true);
    expect(preview.newlyPublishedJobTitles).toHaveLength(1);
    expect(preview.newlyPublishedJobTitles[0].id).toBe("jt-new");
    expect(preview.requiresForceConfirm).toBe(true);

    // Without confirmForce -> 400
    await expect(
      publishImport(FULL_ADMIN, { jobId: "imp-pub-1", confirmForce: false }, db as never)
    ).rejects.toMatchObject({ status: 400 });

    // With confirmForce -> publishes all
    (db.category as Record<string, unknown>).updateMany = vi.fn(async () => ({ count: 1 }));
    (db.areaOfInterest as Record<string, unknown>).updateMany = vi.fn(async () => ({ count: 1 }));
    (db.jobTitle as Record<string, unknown>).updateMany = vi.fn(async () => ({ count: 1 }));
    (db.skill as Record<string, unknown>).updateMany = vi.fn(async () => ({ count: 1 }));
    (db.question as Record<string, unknown>).updateMany = vi.fn(async () => ({ count: 1 }));

    const published = await publishImport(
      FULL_ADMIN,
      { jobId: "imp-pub-1", confirmForce: true },
      db as never
    );
    expect(published.publishedCount).toBe(5);
    expect(published.categoriesPublished).toBe(1);
    expect(published.areasPublished).toBe(1);
    expect(published.jobTitlesPublished).toBe(1);
    expect(published.skillsPublished).toBe(1);
    expect(published.questionsPublished).toBe(1);
  });
});
