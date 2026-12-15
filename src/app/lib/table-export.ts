import { exportTablePdf } from '@/app/lib/statistics-api';
import { fileSlug, saveXlsx } from '@/app/lib/download';

export type ExportCell = string | number | null | undefined;

export interface ExportTable {
  title: string;
  /** Printed under the PDF title: course, team, subject, period... */
  subtitle?: string;
  columns: string[];
  rows: ExportCell[][];
  /** File name without extension; defaults to the title. */
  fileBase?: string;
}

const baseName = (table: ExportTable) => fileSlug(table.fileBase || table.title, 'cedvel');

export function exportTableAsExcel(table: ExportTable) {
  return saveXlsx(
    [
      {
        name: table.title,
        boldRows: [0],
        freezeHeader: true,
        rows: [table.columns, ...(table.rows.length > 0 ? table.rows : [['Məlumat yoxdur']])],
      },
    ],
    `${baseName(table)}.xlsx`
  );
}

export function exportTableAsPdf(table: ExportTable) {
  return exportTablePdf(
    {
      title: table.title,
      subtitle: table.subtitle,
      columns: table.columns,
      rows: table.rows.map((row) => row.map((cell) => (cell === undefined ? null : cell))),
    },
    `${baseName(table)}.pdf`
  );
}
