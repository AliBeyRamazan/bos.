import { formatCount } from '@/app/lib/format';

// Limits for imported tables. The academy imports at most a few thousand cadets or exam results,
// so the limits are far above real files and far below what would freeze the browser tab.
// Empty rows and columns cost nothing: Excel often marks a whole formatted column down to row
// 1 048 576, and such files are read normally. Only real data beyond the limits is refused.

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 10_000;
export const MAX_IMPORT_COLUMNS = 200;
// A workbook is a zip: its unpacked XML may be much larger than the file, but not without bound.
export const MAX_IMPORT_UNPACKED_BYTES = 100 * 1024 * 1024;
export const MAX_IMPORT_PDF_PAGES = 100;
export const MAX_SCAN_PAGE_PIXELS = 16 * 1024 * 1024;

export function assertImportFileSize(file: Pick<File, 'size'>) {
  if (file.size > MAX_IMPORT_FILE_BYTES) throw new ImportLimitError(fileTooLargeMessage());
}

export class ImportLimitError extends Error {}

export const fileTooLargeMessage = () =>
  `Fayl çox böyükdür (ən çoxu ${MAX_IMPORT_FILE_BYTES / 1024 / 1024} MB). Yalnız lazım olan vərəqi ayrıca faylda saxlayın.`;
export const tooManyRowsMessage = () =>
  `Faylda ${formatCount(MAX_IMPORT_ROWS)} sətirdən çox məlumat var. Faylı hissələrə bölün.`;
export const tooManyColumnsMessage = () => `Faylda ${MAX_IMPORT_COLUMNS} sütundan çox məlumat var.`;

// Collects cells at their sheet positions without allocating the empty space between them.
export class SheetBuilder {
  private cells = new Map<number, Map<number, string>>();
  private lastRow = -1;

  put(row: number, column: number, text: string) {
    if (!text) return;
    if (!Number.isInteger(row) || row < 0 || row >= MAX_IMPORT_ROWS) throw new ImportLimitError(tooManyRowsMessage());
    if (!Number.isInteger(column) || column < 0 || column >= MAX_IMPORT_COLUMNS) throw new ImportLimitError(tooManyColumnsMessage());
    let line = this.cells.get(row);
    if (!line) {
      line = new Map();
      this.cells.set(row, line);
    }
    line.set(column, text);
    if (row > this.lastRow) this.lastRow = row;
  }

  // Dense rows up to the last row that has data; rows in between stay as empty rows.
  rows(): string[][] {
    const result: string[][] = [];
    for (let row = 0; row <= this.lastRow; row += 1) {
      const line = this.cells.get(row);
      if (!line) {
        result.push([]);
        continue;
      }
      const width = Math.max(...line.keys()) + 1;
      result.push(Array.from({ length: width }, (_, column) => line.get(column) ?? ''));
    }
    return result;
  }
}

// Plain lists (CSV lines, JSON items): trailing empty lines are dropped, real data is limited.
export function limitRows<T>(rows: T[], isEmpty: (row: T) => boolean): T[] {
  let end = rows.length;
  while (end > 0 && isEmpty(rows[end - 1])) end -= 1;
  if (end > MAX_IMPORT_ROWS) throw new ImportLimitError(tooManyRowsMessage());
  return rows.slice(0, end);
}

export const isEmptyCells = (cells: string[]) => cells.every((cell) => !cell);
