import Papa from "papaparse";
import { AdminApiError } from "@/lib/admin/api";
import {
  MAX_CELL_CHARS,
  MAX_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
} from "@/lib/admin/imports/columns";

export interface ParsedSpreadsheetRow {
  rowNumber: number;
  cells: string[];
  cellMeta?: Array<{ isExcelDate?: boolean }>;
}

export interface ParsedSpreadsheetResult {
  headers: string[];
  rows: ParsedSpreadsheetRow[];
}

/**
 * Detects whether a CSV uses ',' or ';' as its delimiter by inspecting
 * the first non-empty line outside double quotes.
 */
export function detectCsvDelimiter(text: string): "," | ";" {
  let inQuotes = false;
  let commaCount = 0;
  let semiCount = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (commaCount > 0 || semiCount > 0) break;
      continue;
    }
    if (!inQuotes) {
      if (ch === ",") commaCount++;
      else if (ch === ";") semiCount++;
    }
  }

  return semiCount > commaCount ? ";" : ",";
}

export function decodeUtf8WithoutNullOrBinary(buffer: Buffer): string {
  if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new AdminApiError(
      "File exceeds the 2 MB maximum size limit.",
      413
    );
  }
  if (buffer.includes(0)) {
    throw new AdminApiError(
      "File contains null bytes or binary content and cannot be parsed as CSV.",
      400
    );
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new AdminApiError("CSV file must be valid UTF-8 text.", 400);
  }

  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return text;
}

/**
 * Parses a CSV buffer with PapaParse, tracking true spreadsheet row numbers
 * even when quoted cells contain embedded newlines or blank rows are skipped.
 */
export function parseCsvBuffer(
  buffer: Buffer,
  maxDataRows: number
): ParsedSpreadsheetResult {
  const text = decodeUtf8WithoutNullOrBinary(buffer);
  if (!text.trim()) {
    throw new AdminApiError("The uploaded CSV file is empty.", 400);
  }

  const delimiter = detectCsvDelimiter(text);
  const rows: ParsedSpreadsheetRow[] = [];
  let headers: string[] | null = null;
  let currentSpreadsheetRow = 1;
  let prevCursor = 0;

  const result = Papa.parse<string[]>(text, {
    delimiter,
    header: false,
    skipEmptyLines: false,
    step: (stepResult, parser) => {
      const data = stepResult.data;
      const cursor = stepResult.meta?.cursor ?? prevCursor;
      const chunk = text.slice(prevCursor, cursor);
      const newlinesInChunk = (chunk.match(/\r\n|\r|\n/g) || []).length;
      const rowNum = currentSpreadsheetRow;
      currentSpreadsheetRow += Math.max(1, newlinesInChunk);
      prevCursor = cursor;

      if (stepResult.errors && stepResult.errors.length > 0) {
        const firstErr = stepResult.errors[0];
        // Allow trailing EOF quote/field mismatch only if fatal
        if (firstErr.type === "Quotes" || firstErr.type === "FieldMismatch") {
          parser.abort();
          throw new AdminApiError(
            `CSV syntax error at row ${rowNum}: ${firstErr.message}`,
            400
          );
        }
      }

      if (data.length > MAX_COLUMNS) {
        parser.abort();
        throw new AdminApiError(
          `File has ${data.length} columns, exceeding the limit of ${MAX_COLUMNS}.`,
          400
        );
      }

      for (const cell of data) {
        if (typeof cell === "string" && cell.length > MAX_CELL_CHARS) {
          parser.abort();
          throw new AdminApiError(
            `Cell at row ${rowNum} exceeds the ${MAX_CELL_CHARS.toLocaleString()} character limit.`,
            400
          );
        }
      }

      const isBlank = data.every((c) => !c || !c.trim());
      if (isBlank) {
        return;
      }

      if (headers === null) {
        headers = data.map((h) => String(h ?? "").trim());
        return;
      }

      if (rows.length >= maxDataRows) {
        parser.abort();
        throw new AdminApiError(
          `File exceeds the maximum of ${maxDataRows} data rows.`,
          400
        );
      }

      rows.push({
        rowNumber: rowNum,
        cells: data.map((c) => String(c ?? "")),
      });
    },
  });

  if (result.errors && result.errors.length > 0 && headers === null) {
    throw new AdminApiError(
      `CSV syntax error: ${result.errors[0].message}`,
      400
    );
  }

  const headerRow = headers as string[] | null;
  if (!headerRow || headerRow.every((h) => !h)) {
    throw new AdminApiError("CSV file is missing a header row.", 400);
  }

  return { headers: headerRow, rows };
}

/**
 * Neutralizes spreadsheet formula injection on any CSV cell starting with
 * =, +, -, @, tab, or CR by prefixing a single quote.
 */
export function neutralizeCsvCell(raw: string): string {
  if (/^[=+\-@\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

export function buildInjectionSafeCsv(
  headers: string[],
  rows: string[][]
): string {
  const safeHeaders = headers.map((h) => neutralizeCsvCell(h));
  const safeRows = rows.map((r) => r.map((c) => neutralizeCsvCell(c)));
  const csv = Papa.unparse(
    { fields: safeHeaders, data: safeRows },
    { newline: "\r\n" }
  );
  return `\uFEFF${csv}\r\n`;
}
