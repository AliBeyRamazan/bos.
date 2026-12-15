// A paged table of report rows with PDF and Excel export delegated to table-export.ts.
import { useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { exportTableAsExcel, exportTableAsPdf, type ExportCell, type ExportTable } from '@/app/lib/table-export';
import { formatDate } from '@backend/services/dates';

export type GradeExtractRow = Record<string, ExportCell>;
export type GradeExtractColumn = {
  key: string;
  label: string;
};

// Table and export cells: an ISO day ("2026-10-08") is shown as 08.10.2026.
const displayCell = (value: string | number) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? formatDate(value.trim(), value) : value;

const formatExtractCell = (value: ExportCell) =>
  value === null || value === undefined || value === '' ? '-' : displayCell(value);

// An extract table whose exports carry the given period in the file name and the scope as the PDF subtitle.
// Extract tables can hold thousands of records; they render a page at a time.
export function ExportableExtractTable({ title, rows, columns, range, scope }: {
  title: string;
  rows: GradeExtractRow[];
  columns: GradeExtractColumn[];
  range: string;
  scope: string;
}) {
  const pagination = usePagination(rows, 50, rows);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfError, setPdfError] = useState('');

  const buildExportTable = (): ExportTable => ({
    title,
    subtitle: scope,
    columns: columns.map((column) => column.label),
    rows: rows.map((row) =>
      columns.map((column) => {
        const value = row[column.key];
        return value === null || value === undefined ? null : displayCell(value);
      })
    ),
    fileBase: range ? `${title}_${range}` : title,
  });

  const handleExportPdf = async () => {
    try {
      setPdfExporting(true);
      setPdfError('');
      await exportTableAsPdf(buildExportTable());
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : 'PDF faylı hazırlanmadı');
    } finally {
      setPdfExporting(false);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-bold text-slate-900">{title}</p>
          <p className="text-[11px] text-meta">{rows.length} sətir</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={pdfExporting}
            className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60"
            title={`${title}: PDF faylı`}
          >
            <FileText className="h-3.5 w-3.5" />
            {pdfExporting ? 'Hazırlanır...' : 'PDF'}
          </button>
          <button
            type="button"
            onClick={() => void exportTableAsExcel(buildExportTable())}
            className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50"
            title={`${title}: Excel faylı`}
          >
            <Download className="h-3.5 w-3.5" />
            Excel
          </button>
        </div>
      </div>
      {pdfError && (
        <div role="alert" className="border-b border-danger-border bg-danger-soft px-3 py-1.5 text-[11px] text-danger-strong">
          {pdfError}
        </div>
      )}
      <div className="max-h-64 overflow-auto">
        <table className="w-full min-w-[520px] text-xs">
          <thead className="sticky top-0 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]">
            <tr>
              {columns.map((column) => (
                <th key={column.key} className="px-3 py-2 text-left font-semibold text-slate-700">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td className="px-3 py-3 text-slate-600" colSpan={columns.length}>
                  Məlumat yoxdur
                </td>
              </tr>
            ) : (
              pagination.pageRows.map((row, rowIndex) => (
                <tr key={`${title}-${row.id ?? row.studentId ?? row.subject ?? row.date ?? ''}-${pagination.start + rowIndex}`} className="hover:bg-slate-200">
                  {columns.map((column) => (
                    <td key={column.key} className="px-3 py-2 text-slate-800">
                      {formatExtractCell(row[column.key])}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <PaginationBar
        page={pagination.page}
        pageCount={pagination.pageCount}
        total={pagination.total}
        start={pagination.start}
        pageSize={pagination.pageSize}
        onPageChange={pagination.setPage}
        label={`${title} səhifələri`}
      />
    </div>
  );
}
