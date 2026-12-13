import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import { AdminApiError } from "@/lib/admin/api";
import {
  MAX_CELL_CHARS,
  MAX_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
} from "@/lib/admin/imports/columns";
import type { ParsedSpreadsheetResult, ParsedSpreadsheetRow } from "@/lib/admin/imports/csv";

const MAX_ZIP_ENTRIES = 200;
const MAX_TOTAL_DECOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_SHEET_XML_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_SHARED_STRINGS_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_OTHER_XML_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_COMPRESSION_RATIO = 200;

const FORBIDDEN_NESTED_EXT = /\.(zip|xlsx|xlsm|xls|xlsb|xlam)$/i;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  processEntities: false,
  allowBooleanAttributes: true,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
});

function hasPathTraversal(name: string): boolean {
  if (!name || name.includes("\0")) return true;
  if (name.startsWith("/") || name.startsWith("\\")) return true;
  if (name.includes("..")) return true;
  if (/^[a-zA-Z]:/.test(name)) return true;
  return false;
}

function assertValidZipSignature(buffer: Buffer) {
  if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new AdminApiError("File exceeds the 2 MB maximum size limit.", 413);
  }
  if (
    buffer.byteLength < 4 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    (buffer[2] !== 0x03 && buffer[2] !== 0x05 && buffer[2] !== 0x07)
  ) {
    throw new AdminApiError("Invalid .xlsx file (not a valid ZIP archive).", 400);
  }
}

async function readZipEntryStreamWithCaps(
  entry: JSZip.JSZipObject,
  perEntryCapBytes: number,
  runningTotalRef: { bytes: number }
): Promise<string> {
  // Pre-check declared header sizes if available
  const internal = entry as unknown as {
    _data?: { uncompressedSize?: number; compressedSize?: number };
    encrypted?: boolean;
  };
  if (internal.encrypted) {
    throw new AdminApiError("Encrypted .xlsx files are not supported.", 400);
  }
  const declaredUncompressed = internal._data?.uncompressedSize;
  const declaredCompressed = internal._data?.compressedSize;
  if (
    typeof declaredUncompressed === "number" &&
    declaredUncompressed > perEntryCapBytes
  ) {
    throw new AdminApiError(
      "Spreadsheet entry exceeds the decompressed size limit.",
      400
    );
  }
  if (
    typeof declaredUncompressed === "number" &&
    typeof declaredCompressed === "number" &&
    declaredCompressed > 0 &&
    declaredUncompressed > 1024 * 1024 &&
    declaredUncompressed / declaredCompressed > MAX_COMPRESSION_RATIO
  ) {
    throw new AdminApiError(
      "Spreadsheet archive has a suspicious compression ratio.",
      400
    );
  }

  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let entryBytes = 0;
    let settled = false;

    const stream = entry.nodeStream("nodebuffer") as NodeJS.ReadableStream & {
      destroy?: () => void;
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      stream.destroy?.();
      reject(err);
    };

    stream.on("data", (chunk: Buffer) => {
      entryBytes += chunk.byteLength;
      runningTotalRef.bytes += chunk.byteLength;

      if (entryBytes > perEntryCapBytes) {
        fail(
          new AdminApiError(
            "Spreadsheet XML entry exceeds the allowed decompressed size limit.",
            400
          )
        );
        return;
      }
      if (runningTotalRef.bytes > MAX_TOTAL_DECOMPRESSED_BYTES) {
        fail(
          new AdminApiError(
            "Spreadsheet decompressed content exceeds the 20 MB safety limit.",
            400
          )
        );
        return;
      }
      chunks.push(chunk);
    });

    stream.on("error", () => {
      fail(new AdminApiError("Failed to read .xlsx archive entry.", 400));
    });

    stream.on("end", () => {
      if (settled) return;
      settled = true;
      const combined = Buffer.concat(chunks);
      if (combined.includes(0)) {
        reject(new AdminApiError("Spreadsheet XML contains invalid null bytes.", 400));
        return;
      }
      resolve(combined.toString("utf8"));
    });
  });
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function decodeBuiltInXmlEntities(str: string): string {
  if (!str.includes("&")) return str;
  return str
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractTextNode(node: unknown): string {
  if (node === undefined || node === null) return "";
  if (typeof node === "string" || typeof node === "number") {
    return decodeBuiltInXmlEntities(String(node));
  }
  if (typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if ("#text" in rec) return decodeBuiltInXmlEntities(String(rec["#text"] ?? ""));
    if ("t" in rec) return extractTextNode(rec.t);
    if ("r" in rec) {
      return asArray(rec.r)
        .map((run) => extractTextNode(run))
        .join("");
    }
  }
  return "";
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, "").toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function isDateNumberFormat(numFmtId: number, formatCode?: string): boolean {
  // Built-in Excel date/time numFmtIds: 14-22, 45-47
  if (
    (numFmtId >= 14 && numFmtId <= 22) ||
    (numFmtId >= 45 && numFmtId <= 47)
  ) {
    return true;
  }
  if (!formatCode) return false;
  const cleaned = formatCode.replace(/"[^"]*"/g, "").toLowerCase();
  return /[ymdhis]/.test(cleaned) && !/^[@0#.,%e+-]+$/.test(cleaned);
}

export async function parseXlsxBuffer(
  buffer: Buffer,
  maxDataRows: number
): Promise<ParsedSpreadsheetResult> {
  assertValidZipSignature(buffer);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  } catch {
    throw new AdminApiError(
      "Malformed .xlsx file (could not open ZIP archive).",
      400
    );
  }

  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new AdminApiError(
      `Archive contains too many entries (${entries.length} > ${MAX_ZIP_ENTRIES}).`,
      400
    );
  }

  for (const entry of entries) {
    if (hasPathTraversal(entry.name)) {
      throw new AdminApiError("Invalid path inside .xlsx archive.", 400);
    }
    if (!entry.dir && FORBIDDEN_NESTED_EXT.test(entry.name)) {
      throw new AdminApiError(
        "Nested archives or macro-enabled workbooks are not allowed.",
        400
      );
    }
    if (!entry.dir && /vbaProject\.bin$/i.test(entry.name)) {
      throw new AdminApiError(
        "Macro-enabled workbooks (.xlsm / vbaProject) are not allowed.",
        400
      );
    }
  }

  const workbookEntry = zip.file("xl/workbook.xml");
  const relsEntry = zip.file("xl/_rels/workbook.xml.rels");
  if (!workbookEntry || !relsEntry) {
    throw new AdminApiError(
      "Invalid .xlsx structure: missing workbook definitions.",
      400
    );
  }

  const runningTotalRef = { bytes: 0 };

  const [workbookXml, relsXml] = await Promise.all([
    readZipEntryStreamWithCaps(workbookEntry, MAX_OTHER_XML_BYTES, runningTotalRef),
    readZipEntryStreamWithCaps(relsEntry, MAX_OTHER_XML_BYTES, runningTotalRef),
  ]);

  let workbookDoc: Record<string, unknown>;
  let relsDoc: Record<string, unknown>;
  try {
    workbookDoc = xmlParser.parse(workbookXml) as Record<string, unknown>;
    relsDoc = xmlParser.parse(relsXml) as Record<string, unknown>;
  } catch {
    throw new AdminApiError("Malformed workbook XML in .xlsx file.", 400);
  }

  const sheets = asArray(
    ((workbookDoc.workbook as Record<string, unknown> | undefined)?.sheets as
      | Record<string, unknown>
      | undefined)?.sheet as Record<string, unknown> | Record<string, unknown>[]
  );
  if (sheets.length === 0) {
    throw new AdminApiError("Workbook contains no worksheets.", 400);
  }

  const firstSheetRid = String(sheets[0]["@_r:id"] ?? "");
  const rels = asArray(
    (relsDoc.Relationships as Record<string, unknown> | undefined)
      ?.Relationship as Record<string, unknown> | Record<string, unknown>[]
  );
  const firstRel = rels.find((r) => String(r["@_Id"] ?? "") === firstSheetRid);
  const rawTarget = String(firstRel?.["@_Target"] ?? "worksheets/sheet1.xml");
  const normalizedTarget = rawTarget.startsWith("/")
    ? rawTarget.slice(1)
    : rawTarget.startsWith("xl/")
      ? rawTarget
      : `xl/${rawTarget}`;

  if (hasPathTraversal(normalizedTarget)) {
    throw new AdminApiError("Invalid worksheet path in .xlsx file.", 400);
  }

  const sheetEntry = zip.file(normalizedTarget);
  if (!sheetEntry) {
    throw new AdminApiError("First worksheet could not be found in .xlsx file.", 400);
  }

  const sheetXml = await readZipEntryStreamWithCaps(
    sheetEntry,
    MAX_SHEET_XML_BYTES,
    runningTotalRef
  );

  // Optional sharedStrings.xml
  const sharedStrings: string[] = [];
  const ssEntry = zip.file("xl/sharedStrings.xml");
  if (ssEntry) {
    const ssXml = await readZipEntryStreamWithCaps(
      ssEntry,
      MAX_SHARED_STRINGS_BYTES,
      runningTotalRef
    );
    try {
      const ssDoc = xmlParser.parse(ssXml) as Record<string, unknown>;
      const siList = asArray(
        (ssDoc.sst as Record<string, unknown> | undefined)?.si as
          | Record<string, unknown>
          | Record<string, unknown>[]
      );
      for (const si of siList) {
        sharedStrings.push(extractTextNode(si));
      }
    } catch {
      throw new AdminApiError("Malformed sharedStrings.xml in .xlsx file.", 400);
    }
  }

  // Optional styles.xml for detecting Excel date-formatted cells
  const dateStyleIndices = new Set<number>();
  const stylesEntry = zip.file("xl/styles.xml");
  if (stylesEntry) {
    const stylesXml = await readZipEntryStreamWithCaps(
      stylesEntry,
      MAX_OTHER_XML_BYTES,
      runningTotalRef
    );
    try {
      const stylesDoc = xmlParser.parse(stylesXml) as Record<string, unknown>;
      const styleSheet = stylesDoc.styleSheet as
        | Record<string, unknown>
        | undefined;
      const numFmtsMap = new Map<number, string>();
      const numFmts = asArray(
        (styleSheet?.numFmts as Record<string, unknown> | undefined)?.numFmt as
          | Record<string, unknown>
          | Record<string, unknown>[]
      );
      for (const nf of numFmts) {
        const id = Number(nf["@_numFmtId"]);
        const code = String(nf["@_formatCode"] ?? "");
        if (!Number.isNaN(id)) numFmtsMap.set(id, code);
      }
      const xfs = asArray(
        (styleSheet?.cellXfs as Record<string, unknown> | undefined)?.xf as
          | Record<string, unknown>
          | Record<string, unknown>[]
      );
      xfs.forEach((xf, idx) => {
        const fmtId = Number(xf["@_numFmtId"] ?? 0);
        if (isDateNumberFormat(fmtId, numFmtsMap.get(fmtId))) {
          dateStyleIndices.add(idx);
        }
      });
    } catch {
      // Ignore non-critical styles parse error
    }
  }

  let sheetDoc: Record<string, unknown>;
  try {
    sheetDoc = xmlParser.parse(sheetXml) as Record<string, unknown>;
  } catch {
    throw new AdminApiError("Malformed worksheet XML in .xlsx file.", 400);
  }

  const sheetData = (sheetDoc.worksheet as Record<string, unknown> | undefined)
    ?.sheetData as Record<string, unknown> | undefined;
  const rawRows = asArray(
    sheetData?.row as Record<string, unknown> | Record<string, unknown>[]
  );

  let headers: string[] | null = null;
  const rows: ParsedSpreadsheetRow[] = [];

  for (let rIdx = 0; rIdx < rawRows.length; rIdx++) {
    const rawRow = rawRows[rIdx];
    const rowNumber = Number(rawRow["@_r"] ?? rIdx + 1);
    const rawCells = asArray(
      rawRow.c as Record<string, unknown> | Record<string, unknown>[]
    );

    let maxCol = 0;
    const cellPairs: Array<{ colIdx: number; value: string; isExcelDate: boolean }> = [];

    for (let cIdx = 0; cIdx < rawCells.length; cIdx++) {
      const c = rawCells[cIdx];
      const ref = c["@_r"] ? String(c["@_r"]) : "";
      const colIdx = ref ? colRefToIndex(ref) : cIdx;
      if (colIdx >= MAX_COLUMNS) {
        throw new AdminApiError(
          `Spreadsheet exceeds the maximum of ${MAX_COLUMNS} columns.`,
          400
        );
      }
      if (colIdx > maxCol) maxCol = colIdx;

      const type = String(c["@_t"] ?? "n");
      const styleIdx = c["@_s"] !== undefined ? Number(c["@_s"]) : -1;
      let val = "";
      let isExcelDate = false;

      if (type === "s") {
        const ssIdx = Number(c.v);
        val =
          !Number.isNaN(ssIdx) && ssIdx >= 0 && ssIdx < sharedStrings.length
            ? sharedStrings[ssIdx]
            : "";
      } else if (type === "inlineStr") {
        val = extractTextNode(c.is);
      } else if (type === "str" || type === "e") {
        // Cached formula string value (never evaluate <f>)
        val = c.v !== undefined ? String(c.v) : "";
      } else if (type === "b") {
        val = String(c.v) === "1" ? "TRUE" : "FALSE";
      } else {
        // Numeric cached value
        val = c.v !== undefined ? String(c.v) : "";
        if (val !== "" && dateStyleIndices.has(styleIdx)) {
          isExcelDate = true;
        }
      }

      if (val.length > MAX_CELL_CHARS) {
        throw new AdminApiError(
          `Cell at row ${rowNumber} exceeds the ${MAX_CELL_CHARS.toLocaleString()} character limit.`,
          400
        );
      }

      cellPairs.push({ colIdx, value: val, isExcelDate });
    }

    const cells = new Array<string>(maxCol + 1).fill("");
    const cellMeta = new Array<{ isExcelDate?: boolean }>(maxCol + 1).fill({});
    for (const pair of cellPairs) {
      cells[pair.colIdx] = pair.value;
      if (pair.isExcelDate) {
        cellMeta[pair.colIdx] = { isExcelDate: true };
      }
    }

    const isBlank = cells.every((v) => !v || !v.trim());
    if (isBlank) continue;

    if (headers === null) {
      headers = cells.map((h) => h.trim());
      continue;
    }

    if (rows.length >= maxDataRows) {
      throw new AdminApiError(
        `Spreadsheet exceeds the maximum of ${maxDataRows} data rows.`,
        400
      );
    }

    rows.push({ rowNumber, cells, cellMeta });
  }

  if (!headers || headers.every((h) => !h)) {
    throw new AdminApiError("Spreadsheet is missing a header row.", 400);
  }

  return { headers, rows };
}
