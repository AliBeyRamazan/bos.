// Any file an import takes: tables are read as they are (read-table.ts); a scan (a PDF of pictures, a
// photo, a Word or Excel file holding only a photo of the table) goes through the OCR (ocr.ts, loaded
// only then), which also says how sure it is of each row.
import { ScannedFileError, readTableFile, type TableSheet } from './read-table';
import type { OcrProgress, OcrResult } from './ocr';
import { assertImportFileSize } from './limits';

export type ReadResult = { sheets: TableSheet[]; ocr?: OcrResult };

export const isPictureFile = (file: File) => /\.(png|jpe?g|tiff?|bmp|webp)$/i.test(file.name) || /^image\//.test(file.type);

export async function readAnyFile(file: File, onProgress?: (progress: OcrProgress) => void, signal?: AbortSignal): Promise<ReadResult> {
  assertImportFileSize(file);
  signal?.throwIfAborted();
  const scan = async (pages: File[], text: TableSheet[] = []) => {
    const { readScan } = await import('./ocr');
    const ocr = await readScan(pages, onProgress || (() => undefined), signal);
    return { sheets: [...ocr.sheets, ...text], ocr };
  };
  if (isPictureFile(file)) return scan([file]);
  try {
    return { sheets: await readTableFile(file) };
  } catch (error) {
    if (error instanceof ScannedFileError) return scan(error.pictures ?? [file], error.sheets);
    throw error;
  }
}
