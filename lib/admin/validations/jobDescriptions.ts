import { z } from "zod";
import type {
  ExperienceBand,
  ExperienceLevel,
} from "@/lib/admin/dto/jobDescriptions";

const CONTROL_CHAR_EXCEPT_NEWLINE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const HTML_TAG_REGEX = /<[^>]*>/;
const MARKDOWN_LINK_REGEX = /\[([^\]]+)\]\((https?:\/\/|mailto:|\/)[^)]+\)/i;

export const ExperienceBandSchema = z.enum(["0-2", "2-5", "5+"]);
export const AdminJdOriginSchema = z.enum(["MANUAL", "AI"]);

export function bandToExperienceLevel(band: ExperienceBand): ExperienceLevel {
  switch (band) {
    case "0-2":
      return "JUNIOR";
    case "2-5":
      return "MID";
    case "5+":
      return "SENIOR";
  }
}

export function normalizeJdTitle(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (CONTROL_CHAR_EXCEPT_NEWLINE.test(collapsed)) {
    throw new Error("Title cannot contain control characters");
  }
  if (HTML_TAG_REGEX.test(collapsed) || collapsed.includes("<") || collapsed.includes(">")) {
    throw new Error("Title cannot contain HTML");
  }
  if (MARKDOWN_LINK_REGEX.test(collapsed)) {
    throw new Error("Title cannot contain markdown links");
  }
  if (collapsed.length < 2 || collapsed.length > 120) {
    throw new Error("Title must be between 2 and 120 characters");
  }
  return collapsed;
}

export function normalizeJdContent(raw: string): string {
  const normalizedNewlines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (CONTROL_CHAR_EXCEPT_NEWLINE.test(normalizedNewlines)) {
    throw new Error("Content cannot contain control characters");
  }
  if (HTML_TAG_REGEX.test(normalizedNewlines)) {
    throw new Error("Content cannot contain HTML tags");
  }
  if (MARKDOWN_LINK_REGEX.test(normalizedNewlines)) {
    throw new Error("Content cannot contain markdown links");
  }
  if (normalizedNewlines.length < 100 || normalizedNewlines.length > 8000) {
    throw new Error("Content must be between 100 and 8000 characters");
  }
  return normalizedNewlines;
}

/**
 * Sanitizes untrusted AI-generated JD text: strips HTML tags, converts
 * markdown links `[label](url)` to `label`, normalizes newlines, and removes
 * control characters.
 */
export function sanitizeUntrustedJdText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(CONTROL_CHAR_EXCEPT_NEWLINE, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

const jdTitleField = z.string().transform((val, ctx) => {
  try {
    return normalizeJdTitle(val);
  } catch (err: unknown) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : "Invalid title",
    });
    return z.NEVER;
  }
});

const jdContentField = z.string().transform((val, ctx) => {
  try {
    return normalizeJdContent(val);
  } catch (err: unknown) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : "Invalid content",
    });
    return z.NEVER;
  }
});

export const CreateJobDescriptionSchema = z.object({
  title: jdTitleField,
  content: jdContentField,
  experienceBand: ExperienceBandSchema,
  origin: AdminJdOriginSchema.default("MANUAL"),
  skillIds: z.array(z.string().min(1)).max(30).optional(),
});

export const UpdateJobDescriptionSchema = z.object({
  title: jdTitleField.optional(),
  content: jdContentField.optional(),
  experienceBand: ExperienceBandSchema.optional(),
  expectedUpdatedAt: z.string().nullable(),
});

export const JobDescriptionStatusChangeSchema = z.object({
  action: z.enum(["PUBLISH", "UNPUBLISH", "ARCHIVE", "RESTORE"]),
  expectedUpdatedAt: z.string().nullable(),
  confirmName: z.string().optional(),
});

export const SetDefaultJobDescriptionSchema = z.object({
  expectedUpdatedAt: z.string().nullable(),
});

export const AddJdSkillsSchema = z.object({
  skillIds: z.array(z.string().min(1)).min(1).max(30),
  expectedUpdatedAt: z.string().nullable(),
});

export const RemoveJdSkillSchema = z.object({
  expectedUpdatedAt: z.string().nullable(),
});

export const GenerateAdminJdSchema = z.object({
  jobTitleId: z.string().min(1, "Job title is required"),
  experienceBand: ExperienceBandSchema,
  focusNote: z
    .string()
    .trim()
    .max(200, "Focus note must be at most 200 characters")
    .refine((v) => !/[<>]/.test(v), "Focus note cannot contain HTML")
    .optional(),
});
