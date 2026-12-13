import type { NextRequest } from "next/server";
import { AdminApiError } from "@/lib/admin/api";
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_MULTIPART_BODY_BYTES,
} from "@/lib/admin/imports/columns";
import type { ImportKind, ImportOptions } from "@/lib/admin/dto/imports";

const ALLOWED_MIME_TYPES = new Set([
  "",
  "text/csv",
  "application/csv",
  "application/vnd.ms-excel",
  "text/plain",
  "application/octet-stream",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

export function parseImportKindParam(raw: unknown): ImportKind {
  if (
    raw === "MCQ" ||
    raw === "CODING" ||
    raw === "JOB_DESCRIPTION" ||
    raw === "QUESTIONS"
  ) {
    return raw;
  }
  throw new AdminApiError(
    "Invalid import kind. Expected MCQ, CODING, QUESTIONS, or JOB_DESCRIPTION.",
    400
  );
}

export function parseImportOptionsField(raw: unknown): ImportOptions {
  if (typeof raw !== "string" || !raw.trim()) {
    return { skipDuplicates: true, createMissingSkills: false };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new AdminApiError("Invalid options JSON.", 400);
  }
  return {
    skipDuplicates: parsed.skipDuplicates !== false,
    createMissingSkills: Boolean(parsed.createMissingSkills),
    useAiForUnmatched: Boolean(parsed.useAiForUnmatched),
    defaultJobTitleId:
      typeof parsed.defaultJobTitleId === "string" && parsed.defaultJobTitleId.trim()
        ? parsed.defaultJobTitleId.trim()
        : undefined,
    shuffleOptions: Boolean(parsed.shuffleOptions),
    skillMappings:
      parsed.skillMappings && typeof parsed.skillMappings === "object"
        ? (parsed.skillMappings as ImportOptions["skillMappings"])
        : undefined,
    areaMappings:
      parsed.areaMappings && typeof parsed.areaMappings === "object"
        ? (parsed.areaMappings as ImportOptions["areaMappings"])
        : undefined,
    jobTitleMappings:
      parsed.jobTitleMappings && typeof parsed.jobTitleMappings === "object"
        ? (parsed.jobTitleMappings as ImportOptions["jobTitleMappings"])
        : undefined,
  };
}

/**
 * Safely reads a multipart/form-data request, enforcing:
 * - Streaming body byte limit <= MAX_MULTIPART_BODY_BYTES even if Content-Length is omitted
 * - Exactly 1 file entry in `file`
 * - Allowed extension (.csv or .xlsx) and MIME type
 * - Actual file size <= 2 MB
 */
export async function extractImportUpload(request: NextRequest): Promise<{
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  formData: FormData;
}> {
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_MULTIPART_BODY_BYTES) {
            await reader.cancel();
            throw new AdminApiError(
              "Uploaded request exceeds the 2 MB file size limit.",
              413
            );
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    const bodyBuffer = Buffer.concat(chunks);
    const contentType = request.headers.get("content-type") || "";
    const rebuilt = new Request(request.url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: bodyBuffer,
    });
    const formData = await rebuilt.formData();
    return validateFormFile(formData);
  }

  const formData = await request.formData();
  return validateFormFile(formData);
}

async function validateFormFile(formData: FormData): Promise<{
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  formData: FormData;
}> {
  const fileEntries = formData.getAll("file");
  if (fileEntries.length === 0) {
    throw new AdminApiError("Please select a .csv or .xlsx file to upload.", 400);
  }
  if (fileEntries.length > 1) {
    throw new AdminApiError("Upload only one file at a time.", 400);
  }

  const file = fileEntries[0];
  if (!(file instanceof File)) {
    throw new AdminApiError("Invalid file upload field.", 400);
  }

  const fileName = file.name || "";
  const lower = fileName.toLowerCase();
  if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx")) {
    throw new AdminApiError(
      "Unsupported file type. Only .csv and .xlsx files are accepted.",
      400
    );
  }

  const mimeType = (file.type || "").toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new AdminApiError(
      `Unsupported MIME type "${file.type}". Upload a .csv or .xlsx file.`,
      400
    );
  }

  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new AdminApiError("Uploaded file exceeds the 2 MB limit.", 413);
  }

  const arrayBuf = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new AdminApiError("Uploaded file exceeds the 2 MB limit.", 413);
  }

  return { fileName, mimeType, buffer, formData };
}
