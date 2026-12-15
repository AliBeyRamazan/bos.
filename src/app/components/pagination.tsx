import { useEffect, useMemo, useState } from 'react';

// Large tables (schedule, cadets, grade and attendance records) render one page at a time.
export function usePagination<T>(rows: T[], pageSize = 50, resetKey?: unknown) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const pageRows = useMemo(() => rows.slice(start, start + pageSize), [rows, start, pageSize]);

  return { page: currentPage, setPage, pageCount, pageRows, start, total: rows.length, pageSize };
}

type PaginationBarProps = {
  page: number;
  pageCount: number;
  total: number;
  start: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  label?: string;
};

export function PaginationBar({ page, pageCount, total, start, pageSize, onPageChange, label = 'Səhifələr' }: PaginationBarProps) {
  if (total <= pageSize) return null;
  const buttonClass =
    'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <nav aria-label={label} data-testid="pagination" className="flex flex-col gap-2 border-t border-slate-200 px-4 py-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
      <span>
        {start + 1}–{Math.min(start + pageSize, total)} / {total}
      </span>
      <div className="flex items-center gap-1.5">
        <button type="button" className={buttonClass} disabled={page <= 1} onClick={() => onPageChange(1)} aria-label="Birinci səhifə">
          «
        </button>
        <button type="button" className={buttonClass} disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          ‹ Əvvəlki
        </button>
        <span className="px-2 text-xs font-semibold text-slate-700" aria-live="polite">
          {page} / {pageCount}
        </span>
        <button type="button" className={buttonClass} disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
          Növbəti ›
        </button>
        <button type="button" className={buttonClass} disabled={page >= pageCount} onClick={() => onPageChange(pageCount)} aria-label="Sonuncu səhifə">
          »
        </button>
      </div>
    </nav>
  );
}
