import JSZip from "jszip";
import Papa from "papaparse";
import type { ImportKind } from "@/lib/admin/dto/imports";
import type { ExperienceBand } from "@/lib/admin/dto/jobDescriptions";
import type { QuestionDifficulty } from "@/lib/admin/dto/questions";
import { DIFFICULTY_LABELS, EXPERIENCE_BAND_LABELS } from "@/lib/labels";

export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_MULTIPART_OVERHEAD_BYTES = 64 * 1024; // 64 KB
export const MAX_MULTIPART_BODY_BYTES =
  MAX_IMPORT_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES;
export const MAX_COLUMNS = 40;
export const MAX_CELL_CHARS = 32_000;
export const MAX_IMPORT_ROWS: Record<ImportKind, number> = {
  MCQ: 500,
  CODING: 200,
  JOB_DESCRIPTION: 500,
  QUESTIONS: 500,
};
export const MAX_CODING_ROWS_IN_MIXED = 200;
export const MAX_CREATED_SKILLS_PER_IMPORT = 500;
export const MAX_AI_JD_ROWS_PER_IMPORT = 25;

export interface ImportColumnSpec {
  key: string;
  teamHeader?: string;
  required: boolean;
  description: string;
  limits: string;
  allowedValues: string;
  isTextFormatted?: boolean;
}

/**
 * Normalizes a spreadsheet header for alias matching (case-insensitive,
 * ignoring spaces, underscores, and hyphens).
 */
export function normalizeHeaderKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

export const HEADER_ALIASES: Record<string, string> = {
  // MCQ / Question canonical & legacy team headers
  questiontext: "question_text",
  question: "question_text",
  optiona: "option_a",
  optionb: "option_b",
  optionc: "option_c",
  optiond: "option_d",
  correctoption: "correct_option",
  answer: "correct_option",
  difficulty: "difficulty",
  explanation: "explanation",
  skills: "skills",
  skilltags: "skills",
  areas: "areas",
  areatags: "areas",
  jobtitles: "job_titles",
  jobtitletags: "job_titles",
  externalref: "external_ref",
  kind: "kind",
  status: "status",
  // Coding canonical & legacy team headers
  title: "title",
  problemstatement: "problem_statement",
  language: "language",
  functionname: "function_name",
  startercode: "starter_code",
  constraints: "constraints",
  tests: "tests",
  showntests: "shown_tests",
  hiddentests: "hidden_tests",
  referencesolution: "reference_solution",
  // JD canonical headers
  jobtitle: "job_title",
  experienceband: "experience_band",
  content: "content",
  // Smart import optional metadata headers
  category: "category",
  categorytag: "category",
  assessmenttype: "assessment_type",
  assessmentflow: "assessment_type",
  skillgroup: "skill_group",
  groupname: "skill_group",
};

export const IMPORT_COLUMN_SPECS: Record<ImportKind, ImportColumnSpec[]> = {
  MCQ: [
    {
      key: "question_text",
      required: true,
      description: "Plain-text question stem (angle brackets like <div> are preserved safely).",
      limits: "10 to 1000 characters",
      allowedValues: "Plain text; unique normalized text",
    },
    {
      key: "option_a",
      required: true,
      description: "Answer option A.",
      limits: "1 to 300 characters",
      allowedValues: "Distinct from B, C, D (case-only difference is a warning)",
    },
    {
      key: "option_b",
      required: true,
      description: "Answer option B.",
      limits: "1 to 300 characters",
      allowedValues: "Distinct from A, C, D (case-only difference is a warning)",
    },
    {
      key: "option_c",
      required: true,
      description: "Answer option C.",
      limits: "1 to 300 characters",
      allowedValues: "Distinct from A, B, D (case-only difference is a warning)",
    },
    {
      key: "option_d",
      required: true,
      description: "Answer option D.",
      limits: "1 to 300 characters",
      allowedValues: "Distinct from A, B, C (case-only difference is a warning)",
    },
    {
      key: "correct_option",
      required: true,
      description: "Which option is correct.",
      limits: "1 character",
      allowedValues: "A, B, C, or D (any case)",
    },
    {
      key: "difficulty",
      required: true,
      description: "Question difficulty.",
      limits: "Enum",
      allowedValues: Object.values(DIFFICULTY_LABELS).join(", "),
    },
    {
      key: "explanation",
      required: false,
      description: "Optional explanation shown after completion.",
      limits: "Up to 1000 characters",
      allowedValues: "Plain text",
    },
    {
      key: "skills",
      required: true,
      description: "Skill names separated by |.",
      limits: "1 to 10 skills",
      allowedValues: "Existing non-archived skill names or aliases",
    },
    {
      key: "areas",
      required: false,
      description: 'Optional area names separated by | ("Category > Area" or unique area name).',
      limits: "0 to 5 areas",
      allowedValues: "Existing non-archived areas",
    },
    {
      key: "job_titles",
      required: false,
      description: 'Optional job titles separated by | ("Area > Job title" or unique job title name).',
      limits: "0 to 10 job titles",
      allowedValues: "Existing non-archived ROLE_BASED job titles",
    },
    {
      key: "external_ref",
      required: false,
      description: "Optional tracing ID (unique within the file).",
      limits: "Up to 100 characters",
      allowedValues: "Any plain-text identifier",
    },
  ],
  CODING: [
    {
      key: "title",
      required: true,
      description: "Short problem title.",
      limits: "3 to 120 characters",
      allowedValues: "Plain text",
    },
    {
      key: "problem_statement",
      required: true,
      description: "Full problem description.",
      limits: "20 to 4000 characters",
      allowedValues: "Plain text",
    },
    {
      key: "language",
      required: true,
      description: "Programming language.",
      limits: "Enum",
      allowedValues: "javascript, python",
    },
    {
      key: "function_name",
      required: true,
      description: "Target function name.",
      limits: "1 to 60 characters",
      allowedValues: "Valid identifier for language",
    },
    {
      key: "starter_code",
      required: false,
      description: "Optional starter code template.",
      limits: "Up to 4000 characters",
      allowedValues: "Plain text",
    },
    {
      key: "constraints",
      required: false,
      description: "Optional complexity/input constraints.",
      limits: "Up to 500 characters",
      allowedValues: "Plain text",
    },
    {
      key: "difficulty",
      required: true,
      description: "Problem difficulty.",
      limits: "Enum",
      allowedValues: Object.values(DIFFICULTY_LABELS).join(", "),
    },
    {
      key: "skills",
      required: true,
      description: "Skill names separated by |.",
      limits: "1 to 10 skills",
      allowedValues: "Existing non-archived skill names or aliases",
    },
    {
      key: "job_titles",
      required: false,
      description: 'Optional job titles separated by | ("Area > Job title" or unique name).',
      limits: "0 to 10 job titles",
      allowedValues: "Existing non-archived ROLE_BASED job titles",
    },
    {
      key: "tests",
      required: true,
      description: "JSON array of test cases ({name, input (array), expected_output, visibility PUBLIC|HIDDEN}).",
      limits: "4 to 30 test cases; min 2 PUBLIC and 2 HIDDEN",
      allowedValues: "Valid JSON array (or ShownTests + HiddenTests)",
    },
    {
      key: "reference_solution",
      required: false,
      description: "Optional reference solution (admin-only; Go Live still requires verification).",
      limits: "Up to 6000 characters",
      allowedValues: "Plain text",
    },
    {
      key: "external_ref",
      required: false,
      description: "Optional tracing ID (unique within the file).",
      limits: "Up to 100 characters",
      allowedValues: "Any plain-text identifier",
    },
  ],
  JOB_DESCRIPTION: [
    {
      key: "job_title",
      required: true,
      description: 'Target job title ("Area > Job title" or unique name). Optional if pre-selected.',
      limits: "1 job title",
      allowedValues: "Existing non-archived ROLE_BASED job title",
    },
    {
      key: "experience_band",
      required: true,
      description: "Experience band (format column as text so Excel does not convert 2-5 to a date).",
      limits: "Enum",
      allowedValues: Object.values(EXPERIENCE_BAND_LABELS).join(", "),
      isTextFormatted: true,
    },
    {
      key: "title",
      required: false,
      description: 'Optional JD title (defaults to "<Job title> - <band label>").',
      limits: "2 to 120 characters",
      allowedValues: "Plain text (no HTML or markdown links)",
    },
    {
      key: "content",
      required: true,
      description: "Plain-text job description content.",
      limits: "100 to 8000 characters",
      allowedValues: "Plain text (no HTML tags or markdown links)",
    },
    {
      key: "skills",
      required: false,
      description: "Optional skill names separated by | (if empty, matched automatically from content).",
      limits: "0 to 30 skills",
      allowedValues: "Existing non-archived skill names or aliases",
    },
    {
      key: "external_ref",
      required: false,
      description: "Optional tracing ID (unique within the file).",
      limits: "Up to 100 characters",
      allowedValues: "Any plain-text identifier",
    },
  ],
  QUESTIONS: [
    {
      key: "kind",
      teamHeader: "Kind",
      required: false,
      description: "Row type: MCQ or CODING (blank defaults to MCQ).",
      limits: "Enum",
      allowedValues: "MCQ, CODING, or blank",
    },
    {
      key: "question_text",
      teamHeader: "Question",
      required: true,
      description: "MCQ stem (10-1000 chars) or Coding title/statement.",
      limits: "MCQ 10-1000 chars; Coding title 3-120 chars",
      allowedValues: "Plain text",
    },
    {
      key: "option_a",
      teamHeader: "OptionA",
      required: false,
      description: "MCQ option A (required for MCQ rows).",
      limits: "1 to 300 characters",
      allowedValues: "Plain text",
    },
    {
      key: "option_b",
      teamHeader: "OptionB",
      required: false,
      description: "MCQ option B (required for MCQ rows).",
      limits: "1 to 300 characters",
      allowedValues: "Plain text",
    },
    {
      key: "option_c",
      teamHeader: "OptionC",
      required: false,
      description: "MCQ option C (required for MCQ rows).",
      limits: "1 to 300 characters",
      allowedValues: "Plain text",
    },
    {
      key: "option_d",
      teamHeader: "OptionD",
      required: false,
      description: "MCQ option D (required for MCQ rows).",
      limits: "1 to 300 characters",
      allowedValues: "Plain text",
    },
    {
      key: "correct_option",
      teamHeader: "Answer",
      required: false,
      description: "Correct MCQ option (A, B, C, or D).",
      limits: "1 character",
      allowedValues: "A, B, C, or D",
    },
    {
      key: "difficulty",
      teamHeader: "Difficulty",
      required: true,
      description: "Question difficulty.",
      limits: "Enum",
      allowedValues: Object.values(DIFFICULTY_LABELS).join(", "),
    },
    {
      key: "skills",
      teamHeader: "SkillTags",
      required: true,
      description: "Skill names separated by |.",
      limits: "1 to 10 skills",
      allowedValues: "Existing non-archived skills or aliases",
    },
    {
      key: "job_titles",
      teamHeader: "JobTitleTags",
      required: false,
      description: "Optional job titles separated by |.",
      limits: "0 to 10 job titles",
      allowedValues: "Existing non-archived ROLE_BASED job titles",
    },
    {
      key: "areas",
      teamHeader: "AreaTags",
      required: false,
      description: "Optional areas separated by | (MCQ rows).",
      limits: "0 to 5 areas",
      allowedValues: "Existing non-archived areas",
    },
    {
      key: "starter_code",
      teamHeader: "StarterCode",
      required: false,
      description: "Coding starter code (Coding rows).",
      limits: "Up to 4000 characters",
      allowedValues: "Plain text",
    },
    {
      key: "shown_tests",
      teamHeader: "ShownTests",
      required: false,
      description: "Public coding tests formatted as [arg1,arg2]=>expected||[arg3,arg4]=>expected2 (min 2).",
      limits: "At least 2 PUBLIC tests for Coding rows",
      allowedValues: "in=>out||in=>out (JSON array => JSON)",
    },
    {
      key: "hidden_tests",
      teamHeader: "HiddenTests",
      required: false,
      description: "Hidden coding tests formatted as [arg1,arg2]=>expected||[arg3,arg4]=>expected2 (min 2).",
      limits: "At least 2 HIDDEN tests for Coding rows",
      allowedValues: "in=>out||in=>out (JSON array => JSON)",
    },
    {
      key: "status",
      teamHeader: "Status",
      required: false,
      description: "Optional status (always imported as Draft; non-Draft values produce a warning).",
      limits: "Text",
      allowedValues: "DRAFT or blank",
    },
  ],
};

export const TEMPLATE_EXAMPLES: Record<ImportKind, Array<Record<string, string>>> = {
  MCQ: [
    {
      question_text: "Which HTTP status code indicates a resource was successfully created?",
      option_a: "200 OK",
      option_b: "201 Created",
      option_c: "204 No Content",
      option_d: "400 Bad Request",
      correct_option: "B",
      difficulty: "Easy",
      explanation: "201 Created indicates that the request succeeded and a new resource was created.",
      skills: "REST APIs",
      areas: "",
      job_titles: "",
      external_ref: "mcq-ex-1",
    },
    {
      question_text: "What does the <div> element represent in HTML5?",
      option_a: "A generic flow container",
      option_b: "A navigation landmark",
      option_c: "An inline text emphasis",
      option_d: "A table cell",
      correct_option: "A",
      difficulty: "Medium",
      explanation: "<div> is a generic container with no semantic meaning.",
      skills: "HTML",
      areas: "",
      job_titles: "",
      external_ref: "mcq-ex-2",
    },
  ],
  CODING: [
    {
      title: "Sum Two Integers",
      problem_statement: "Given two integers a and b, return their sum as an integer.",
      language: "javascript",
      function_name: "sumTwo",
      starter_code: "function sumTwo(a, b) {\n  return 0;\n}",
      constraints: "-10^9 <= a, b <= 10^9",
      difficulty: "Easy",
      skills: "JavaScript",
      job_titles: "",
      tests: JSON.stringify([
        { name: "Positive", input: [2, 3], expected_output: 5, visibility: "PUBLIC" },
        { name: "Zeros", input: [0, 0], expected_output: 0, visibility: "PUBLIC" },
        { name: "Negative", input: [-4, 10], expected_output: 6, visibility: "HIDDEN" },
        { name: "Large", input: [1000, 2000], expected_output: 3000, visibility: "HIDDEN" },
      ]),
      reference_solution: "function sumTwo(a, b) { return a + b; }",
      external_ref: "coding-ex-1",
    },
    {
      title: "Reverse String",
      problem_statement: "Given a string s, return a new string with its characters in reverse order.",
      language: "python",
      function_name: "reverse_string",
      starter_code: "def reverse_string(s: str) -> str:\n    return ''",
      constraints: "0 <= len(s) <= 10^4",
      difficulty: "Medium",
      skills: "Python",
      job_titles: "",
      tests: JSON.stringify([
        { name: "Word", input: ["hello"], expected_output: "olleh", visibility: "PUBLIC" },
        { name: "Empty", input: [""], expected_output: "", visibility: "PUBLIC" },
        { name: "Palindrome", input: ["racecar"], expected_output: "racecar", visibility: "HIDDEN" },
        { name: "Spaces", input: ["ab c"], expected_output: "c ba", visibility: "HIDDEN" },
      ]),
      reference_solution: "def reverse_string(s: str) -> str:\n    return s[::-1]",
      external_ref: "coding-ex-2",
    },
  ],
  JOB_DESCRIPTION: [
    {
      job_title: "Backend Engineer",
      experience_band: "0-2 years",
      title: "Backend Engineer - Entry Level",
      content:
        "We are looking for a Backend Engineer to build reliable REST APIs, write clean SQL queries, collaborate on code reviews, and maintain automated test suites for core services.",
      skills: "SQL|REST APIs",
      external_ref: "jd-ex-1",
    },
    {
      job_title: "Backend Engineer",
      experience_band: "2-5 years",
      title: "",
      content:
        "We are seeking a mid-level Backend Engineer experienced in distributed systems, PostgreSQL performance tuning, TypeScript or Python microservices, and CI/CD pipelines.",
      skills: "",
      external_ref: "jd-ex-2",
    },
  ],
  QUESTIONS: [
    {
      kind: "MCQ",
      question_text: "Which HTTP status code indicates a resource was successfully created?",
      option_a: "200 OK",
      option_b: "201 Created",
      option_c: "204 No Content",
      option_d: "400 Bad Request",
      correct_option: "B",
      difficulty: "Easy",
      skills: "REST APIs",
      job_titles: "Backend Engineer",
      areas: "",
      starter_code: "",
      shown_tests: "",
      hidden_tests: "",
      status: "DRAFT",
    },
    {
      kind: "CODING",
      question_text: "Sum Two Integers",
      option_a: "",
      option_b: "",
      option_c: "",
      option_d: "",
      correct_option: "",
      difficulty: "Easy",
      skills: "JavaScript",
      job_titles: "Backend Engineer",
      areas: "",
      starter_code: "function solve(a, b) {\n  return 0;\n}",
      shown_tests: "[1,2]=>3||[0,0]=>0",
      hidden_tests: "[-1,5]=>4||[10,20]=>30",
      status: "DRAFT",
    },
  ],
};

/**
 * Splits a string by a multi-character separator ONLY outside JSON double-quoted string literals.
 */
function splitOutsideJsonStrings(raw: string, separator: string): string[] {
  const parts: string[] = [];
  let inString = false;
  let escaped = false;
  let start = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (raw.startsWith(separator, i)) {
      parts.push(raw.slice(start, i));
      i += separator.length - 1;
      start = i + 1;
    }
  }
  parts.push(raw.slice(start));
  return parts;
}

/**
 * Parses team-format coding tests: `[1,2]=>3||[2,3]=>5` where `||` and `=>` inside
 * JSON string literals are preserved safely.
 */
export function parseTeamTestList(
  raw: string,
  visibility: "PUBLIC" | "HIDDEN",
  columnLabel: string
): {
  tests: Array<{
    name?: string | null;
    input: string;
    expectedOutput: string;
    visibility: "PUBLIC" | "HIDDEN";
  }>;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { tests: [] };

  const entries = splitOutsideJsonStrings(trimmed, "||")
    .map((e) => e.trim())
    .filter(Boolean);

  const tests: Array<{
    name?: string | null;
    input: string;
    expectedOutput: string;
    visibility: "PUBLIC" | "HIDDEN";
  }> = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const arrowParts = splitOutsideJsonStrings(entry, "=>");
    if (arrowParts.length < 2) {
      return {
        tests: [],
        error: `${columnLabel} test #${i + 1} is invalid. Expected format: [arg1,arg2]=>expected||[arg3,arg4]=>expected2`,
      };
    }

    const leftRaw = arrowParts[0].trim();
    const rightRaw = arrowParts.slice(1).join("=>").trim();

    let leftParsed: unknown;
    try {
      leftParsed = JSON.parse(leftRaw);
    } catch {
      return {
        tests: [],
        error: `${columnLabel} test #${i + 1} input must be a JSON array (e.g. [1,2]=>3).`,
      };
    }
    if (!Array.isArray(leftParsed)) {
      return {
        tests: [],
        error: `${columnLabel} test #${i + 1} input must be a JSON array of arguments (e.g. [1,2]=>3).`,
      };
    }

    let rightParsed: unknown;
    try {
      rightParsed = JSON.parse(rightRaw);
    } catch {
      return {
        tests: [],
        error: `${columnLabel} test #${i + 1} expected output must be valid JSON (e.g. [1,2]=>3 or ["hi"]=>"ih").`,
      };
    }

    tests.push({
      name: `${visibility === "PUBLIC" ? "Shown" : "Hidden"} ${i + 1}`,
      input: JSON.stringify(leftParsed),
      expectedOutput: JSON.stringify(rightParsed),
      visibility,
    });
  }

  return { tests };
}

export function parseDifficultyVariant(raw: string): QuestionDifficulty | null {
  const norm = raw.trim().toLowerCase();
  if (norm === "easy") return "EASY";
  if (norm === "medium" || norm === "med") return "MEDIUM";
  if (norm === "hard") return "HARD";
  return null;
}

export function parseExperienceBandVariant(
  raw: string,
  meta?: { isExcelDate?: boolean }
): { band: ExperienceBand } | { error: string } {
  if (meta?.isExcelDate) {
    return {
      error:
        "Excel converted this value to a date; write it as 2-5 years or format the column as text",
    };
  }
  const trimmed = raw.trim();
  if (/^\d{4,6}(\.\d+)?$/.test(trimmed) || /^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return {
      error:
        "Excel converted this value to a date; write it as 2-5 years or format the column as text",
    };
  }

  const norm = trimmed
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ");

  if (
    norm === "0-2" ||
    norm === "0-2 years" ||
    norm === "0-2 yrs" ||
    norm === "0 to 2" ||
    norm === "0 to 2 years" ||
    norm === "0 to 2 yrs"
  ) {
    return { band: "0-2" };
  }
  if (
    norm === "2-5" ||
    norm === "2-5 years" ||
    norm === "2-5 yrs" ||
    norm === "2 to 5" ||
    norm === "2 to 5 years" ||
    norm === "2 to 5 yrs"
  ) {
    return { band: "2-5" };
  }
  if (
    norm === "5+" ||
    norm === "5+ years" ||
    norm === "5+ yrs" ||
    norm === "5 plus" ||
    norm === "5 plus years" ||
    norm === "5+years"
  ) {
    return { band: "5+" };
  }

  return {
    error: 'Invalid experience_band. Expected "0-2 years", "2-5 years", or "5+ years".',
  };
}

export function buildCsvTemplate(
  kind: ImportKind,
  variant: "standard" | "team" = "standard"
): string {
  const effectiveKind: ImportKind = variant === "team" ? "QUESTIONS" : kind;
  const specs = IMPORT_COLUMN_SPECS[effectiveKind];
  const headers = specs.map((s) =>
    variant === "team" || effectiveKind === "QUESTIONS"
      ? s.teamHeader ?? s.key
      : s.key
  );
  const examples = TEMPLATE_EXAMPLES[effectiveKind].map((row) =>
    specs.map((s) => row[s.key] ?? "")
  );
  const csvBody = Papa.unparse({ fields: headers, data: examples }, { newline: "\r\n" });
  return `\uFEFF${csvBody}\r\n`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(idx: number): string {
  let n = idx + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildWorksheetXml(
  rows: string[][],
  textColumnIndices: Set<number> = new Set()
): string {
  const rowXml = rows
    .map((cells, rIdx) => {
      const rNum = rIdx + 1;
      const cellsXml = cells
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          const styleAttr = textColumnIndices.has(cIdx) ? ' s="1"' : "";
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(
            val
          )}</t></is></c>`;
        })
        .join("");
      return `<row r="${rNum}">${cellsXml}</row>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXml}</sheetData>
</worksheet>`;
}

export async function buildXlsxTemplate(
  kind: ImportKind,
  variant: "standard" | "team" = "standard"
): Promise<Buffer> {
  const effectiveKind: ImportKind = variant === "team" ? "QUESTIONS" : kind;
  const specs = IMPORT_COLUMN_SPECS[effectiveKind];
  const headers = specs.map((s) =>
    variant === "team" || effectiveKind === "QUESTIONS"
      ? s.teamHeader ?? s.key
      : s.key
  );
  const textColIndices = new Set<number>();
  specs.forEach((s, idx) => {
    if (s.isTextFormatted) textColIndices.add(idx);
  });

  const dataRows = [
    headers,
    ...TEMPLATE_EXAMPLES[effectiveKind].map((row) =>
      specs.map((s) => row[s.key] ?? "")
    ),
  ];

  const instructionsRows: string[][] = [
    ["column", "required", "limits", "allowed_values", "description"],
    ...specs.map((s) => [
      variant === "team" || effectiveKind === "QUESTIONS"
        ? s.teamHeader ?? s.key
        : s.key,
      s.required ? "Required" : "Optional",
      s.limits,
      s.allowedValues,
      s.description,
    ]),
  ];

  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Data" sheetId="1" r:id="rId1"/>
    <sheet name="Instructions" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`
  );
  zip.file(
    "xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`
  );
  zip.file("xl/worksheets/sheet1.xml", buildWorksheetXml(dataRows, textColIndices));
  zip.file("xl/worksheets/sheet2.xml", buildWorksheetXml(instructionsRows));

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/**
 * Neutralizes spreadsheet formula injection characters by prefixing with `'`.
 */
export function neutralizeFormulaCell(raw: string): string {
  if (!raw) return "";
  if (/^[=+\-@\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Auto-detects whether an uploaded sheet is a Questions sheet (MCQ/CODING)
 * or a Job Descriptions sheet from its headers.
 */
export function detectImportKindFromHeaders(
  headers: string[]
): "QUESTIONS" | "JOB_DESCRIPTION" | null {
  const canonical = new Set<string>();
  for (const h of headers) {
    const key = normalizeHeaderKey(h);
    const mapped = HEADER_ALIASES[key];
    if (mapped) canonical.add(mapped);
  }
  if (canonical.has("question_text") || canonical.has("problem_statement")) {
    return "QUESTIONS";
  }
  if (canonical.has("content") && (canonical.has("job_title") || canonical.has("experience_band"))) {
    return "JOB_DESCRIPTION";
  }
  return null;
}

/**
 * Builds an Excel workbook of skipped rows with Row, Reason, and original columns
 * (all cells neutralized against formula injection).
 */
export async function buildSkippedRowsXlsx(
  headers: string[],
  skippedRows: Array<{ rowNumber: number; cells: string[]; reason: string }>
): Promise<{ buffer: Buffer; truncated: boolean }> {
  const MAX_ROWS = 500;
  const truncated = skippedRows.length > MAX_ROWS;
  const slice = skippedRows.slice(0, MAX_ROWS);
  const outHeaders = ["Row", "Reason", ...headers.map(neutralizeFormulaCell)];
  const rows: string[][] = [
    outHeaders,
    ...slice.map((r) => [
      String(r.rowNumber),
      neutralizeFormulaCell(r.reason),
      ...headers.map((_, idx) => neutralizeFormulaCell(r.cells[idx] ?? "")),
    ]),
  ];

  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Skipped rows" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`
  );
  zip.file(
    "xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`
  );
  zip.file("xl/worksheets/sheet1.xml", buildWorksheetXml(rows));

  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { buffer, truncated };
}
