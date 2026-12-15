// Reading an import file that may be a scan: the OCR's progress with a way to stop it, and a note on
// how sure the reading is. Shared by the import dialogs (read-any.ts does the reading).
import { useRef, useState } from 'react';
import { readAnyFile, type ReadResult } from '@/app/lib/import/read-any';
import type { OcrProgress } from '@/app/lib/import/ocr';

// The files an import takes, scans (PDF, pictures, Word or Excel with a photo) included.
export const IMPORT_ACCEPT = '.xlsx,.xlsm,.xls,.xml,.htm,.html,.docx,.pdf,.csv,.txt,.tsv,.json,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp';

export function useScanReading() {
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const controller = useRef<AbortController | null>(null);
  const read = async (file: File): Promise<ReadResult> => {
    controller.current = new AbortController();
    setProgress(null);
    try {
      return await readAnyFile(file, setProgress, controller.current.signal);
    } finally {
      controller.current = null;
      setProgress(null);
    }
  };
  return { read, progress, stop: () => controller.current?.abort() };
}

export const isStopped = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

export function ScanProgress({ progress, onStop, testId }: { progress: OcrProgress | null; onStop: () => void; testId?: string }) {
  if (!progress) return null;
  const share = (Math.max(1, progress.page) - 1 + progress.share) / Math.max(1, progress.pages);
  return (
    <div role="status" className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700" data-testid={testId}>
      <div className="flex items-center justify-between gap-3">
        <span>Skan tanınır: {progress.stage}{progress.pages ? ` · səhifə ${progress.page || 1}/${progress.pages}` : ''} · {Math.round(progress.share * 100)}%</span>
        <button type="button" onClick={onStop} className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold hover:bg-slate-50">Dayandır</button>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${Math.round(share * 100)}%` }} /></div>
    </div>
  );
}

/** The note over a scan's rows: read by OCR, how clearly, and that every row needs a look. */
export function scanNote(result: ReadResult) {
  if (!result.ocr) return '';
  const pages = result.ocr.pageConfidence;
  const clarity = Math.round(pages.reduce((sum, value) => sum + value, 0) / Math.max(1, pages.length));
  return `Fayl skandır: mətn tanıma (OCR) ilə bu kompüterdə oxunub, orta aydınlıq ${clarity}%. Saxlamazdan əvvəl adları, nömrələri və balları yoxlayın.`;
}
