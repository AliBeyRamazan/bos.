import { useEffect, useMemo, useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { ordinal } from '@backend/services/ordinals';
import { fetchStudents, importStudents } from '@/app/lib/students-api';
import { saveXlsx } from '@/app/lib/download';
import { readText, type TableSheet } from '@/app/lib/import/read-table';
import { IMPORT_ACCEPT, ScanProgress, isStopped, scanNote, useScanReading } from '@/app/components/scan-reading';
import {
  NONE,
  analyzeStudentRows,
  detectStudentColumns,
  type ColumnKey,
  type StudentColumns,
  type StudentImportRow,
} from '@/app/lib/import/student-import';
import { Select } from '@/app/components/ui/select';

interface StudentImportDialogProps {
  course: number;
  team: number;
  teamsByCourse: Record<number, number[]>;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}

const selectClass = 'w-full rounded-xl border border-input bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring';
const labelClass = 'mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800';
const COLUMN_LABELS: Array<[ColumnKey, string]> = [
  ['full', 'Soyad, ad (bir sütun)'],
  ['surname', 'Soyad'],
  ['name', 'Ad'],
  ['number', 'Vəsiqə nömrəsi'],
  ['phone', 'Telefon'],
  ['course', 'Kurs'],
  ['team', 'Taqım'],
];
const statusText: Record<StudentImportRow['status'], { text: string; tone: string }> = {
  add: { text: 'Əlavə olunacaq', tone: 'text-success' },
  exists: { text: 'Artıq var', tone: 'text-slate-600' },
  error: { text: 'Xəta', tone: 'text-danger' },
};
type Filter = 'all' | 'add' | 'error';

const columnLetter = (index: number) => {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

export function StudentImportDialog({ course, team, teamsByCourse, onClose, onImported }: StudentImportDialogProps) {
  const [existingNumbers, setExistingNumbers] = useState<Set<string> | null>(null);
  const [sheets, setSheets] = useState<TableSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [columns, setColumns] = useState<StudentColumns | null>(null);
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState('');
  // A scan read by OCR: said over the rows, since its reading needs a look.
  const [scanned, setScanned] = useState('');
  const scan = useScanReading();
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchStudents()
      .then((students) => {
        if (!cancelled) setExistingNumbers(new Set(students.map((student) => String(student.studentNumber || '').toUpperCase())));
      })
      .catch(() => {
        // The server still skips existing numbers; the preview only cannot mark them in advance.
        if (!cancelled) setExistingNumbers(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(() => sheets[sheetIndex]?.rows || [], [sheets, sheetIndex]);
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const analysis = useMemo(
    () => (columns && existingNumbers ? analyzeStudentRows(rows, columns, { course, team, teamsByCourse, existingNumbers }) : null),
    [rows, columns, existingNumbers, course, team, teamsByCourse]
  );

  const applySheets = (next: TableSheet[], name: string) => {
    const usable = next.filter((sheet) => sheet.rows.some((row) => row.some((value) => value)));
    if (usable.length === 0) throw new Error('Faylda məlumat tapılmadı');
    setSheets(usable);
    setSheetIndex(0);
    setColumns(detectStudentColumns(usable[0].rows));
    setFileName(name);
    setFilter('all');
    setError('');
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setReading(true);
      setReadError('');
      setScanned('');
      const result = await scan.read(file);
      applySheets(result.sheets, file.name);
      setScanned(scanNote(result));
    } catch (readFailure) {
      setSheets([]);
      setColumns(null);
      setReadError(isStopped(readFailure) ? 'Tanıma dayandırıldı.' : readFailure instanceof Error ? readFailure.message : 'Fayl oxunmadı');
    } finally {
      setReading(false);
    }
  };

  const readPasted = () => {
    try {
      setReadError('');
      setScanned('');
      applySheets(readText(pasted, 'Yapışdırılmış mətn'), 'Yapışdırılmış mətn');
      setPasteOpen(false);
    } catch (readFailure) {
      setReadError(readFailure instanceof Error ? readFailure.message : 'Mətn oxunmadı');
    }
  };

  const downloadTemplate = () =>
    void saveXlsx(
      [
        {
          name: 'Kursantlar',
          boldRows: [0],
          freezeHeader: true,
          rows: [
            ['Soyad', 'Ad', 'Ata adı', 'Vəsiqə nömrəsi', 'Telefon', 'Kurs', 'Taqım'],
            ['Məmmədov', 'Əli', 'Vüqar oğlu', 'AZ12345', '+994 50 123 45 67', course, team],
          ],
        },
      ],
      'kursant-siyahisi-numune.xlsx'
    );

  const submit = async () => {
    if (!analysis || analysis.toAdd.length === 0) return;
    const groups = new Map<string, StudentImportRow[]>();
    analysis.toAdd.forEach((row) => groups.set(`${row.course}:${row.team}`, [...(groups.get(`${row.course}:${row.team}`) || []), row]));
    let created = 0;
    let skipped = 0;
    const reasons: string[] = [];
    try {
      setBusy(true);
      setError('');
      for (const [key, groupRows] of groups) {
        const [groupCourse, groupTeam] = key.split(':').map(Number);
        const result = await importStudents({
          course: groupCourse,
          team: groupTeam,
          students: groupRows.map((row) => ({ name: row.name, surname: row.surname, studentNumber: row.studentNumber, phone: row.phone || undefined })),
        });
        created += result.createdCount;
        skipped += result.skippedCount;
        reasons.push(...result.skipped.map((item) => `${item.studentNumber}: ${item.reason}`));
      }
      toast.success(`Əlavə olundu: ${created} kursant${skipped ? `, buraxıldı: ${skipped}` : ''}`);
      await onImported();
      if (reasons.length) setError(`Buraxılan sətirlər:\n${reasons.slice(0, 15).join('\n')}`);
      else onClose();
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'İdxal alınmadı');
      if (created) await onImported();
    } finally {
      setBusy(false);
    }
  };

  const header = columns && columns.headerRow >= 0 ? rows[columns.headerRow] || [] : [];
  const visible = (analysis?.rows || []).filter((row) => filter === 'all' || row.status === filter);
  const groups = analysis
    ? [...new Set(analysis.toAdd.map((row) => `${row.course}:${row.team}`))].map((key) => {
        const [groupCourse, groupTeam] = key.split(':').map(Number);
        return `${ordinal(groupCourse)} kurs, ${ordinal(groupTeam)} taqım — ${analysis.toAdd.filter((row) => row.course === groupCourse && row.team === groupTeam).length}`;
      })
    : [];

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Kursant siyahısının fayldan idxalı</DialogTitle>
          <DialogDescription>
            Excel, PDF və ya CSV faylı seçin: sütunlar avtomatik tapılır. Faylda kurs və taqım sütunu yoxdursa, kursantlar {ordinal(course)} kurs, {ordinal(team)} taqıma əlavə olunur.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label
              className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-600 hover:border-slate-300 hover:bg-slate-100/60"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void readFile(event.dataTransfer.files?.[0]);
              }}
            >
              <FileUp className="h-4 w-4" />
              {reading ? 'Fayl oxunur...' : fileName ? `${fileName} — başqa fayl seçin` : 'Fayl seçin və ya bura atın (Excel, Word, PDF, skan, CSV)'}
              <input
                type="file"
                aria-label="Kursant siyahısı faylı"
                accept={IMPORT_ACCEPT}
                className="sr-only"
                disabled={reading}
                onChange={(event) => {
                  void readFile(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
            <div className="flex gap-2 sm:flex-col">
              <button type="button" onClick={downloadTemplate} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 hover:border-slate-400">
                <Download className="h-4 w-4" /> Nümunə Excel
              </button>
              <button type="button" onClick={() => setPasteOpen((open) => !open)} className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 hover:border-slate-400">
                Mətni yapışdır
              </button>
            </div>
          </div>

          {pasteOpen && (
            <div className="space-y-2">
              <textarea
                aria-label="Yapışdırılmış kursant siyahısı"
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
                rows={6}
                placeholder={'Excel-dən sütunları kopyalayıb bura yapışdırın, məs.:\nMəmmədov\tƏli\tAZ12345\t+994 50 123 45 67'}
                className="w-full rounded-xl border border-input bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring"
              />
              <div className="flex justify-end">
                <button type="button" onClick={readPasted} disabled={!pasted.trim()} className="rounded-xl bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50">Oxu</button>
              </div>
            </div>
          )}

          {reading && <ScanProgress progress={scan.progress} onStop={scan.stop} testId="student-import-ocr-progress" />}
          {readError && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{readError}</div>}
          {scanned && !readError && <div className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong" data-testid="scan-note">{scanned}</div>}

          {columns && analysis && (
            <>
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4">
                {sheets.length > 1 && (
                  <label className="block sm:col-span-4">
                    <span className={labelClass}>Vərəq</span>
                    <Select
                      className={selectClass}
                      value={sheetIndex}
                      onChange={(event) => {
                        const index = Number(event.target.value);
                        setSheetIndex(index);
                        setColumns(detectStudentColumns(sheets[index].rows));
                      }}
                    >
                      {sheets.map((sheet, index) => <option key={index} value={index}>{sheet.name}</option>)}
                    </Select>
                  </label>
                )}
                <label className="block">
                  <span className={labelClass}>Başlıq sətri</span>
                  <Select className={selectClass} value={columns.headerRow} onChange={(event) => setColumns({ ...columns, headerRow: Number(event.target.value) })}>
                    <option value={-1}>Yoxdur</option>
                    {rows.slice(0, 30).map((row, index) => (
                      <option key={index} value={index}>{index + 1}: {row.filter(Boolean).join(' | ').slice(0, 50)}</option>
                    ))}
                  </Select>
                </label>
                {COLUMN_LABELS.map(([key, label]) => (
                  <label key={key} className="block">
                    <span className={labelClass}>{label}</span>
                    <Select aria-label={label} className={selectClass} value={columns[key]} onChange={(event) => setColumns({ ...columns, [key]: Number(event.target.value) })}>
                      <option value={NONE}>Yoxdur</option>
                      {Array.from({ length: width }, (_, column) => (
                        <option key={column} value={column}>{columnLetter(column)}{header[column] ? `: ${header[column].slice(0, 30)}` : ''}</option>
                      ))}
                    </Select>
                  </label>
                ))}
                <p className="text-xs text-slate-600 sm:col-span-4">Sütunlar avtomatik tapılıb. Səhvdirsə, buradan düzəldin. Ata adı saxlanılmır.</p>
              </div>

              <div className="flex flex-wrap gap-2 text-sm">
                <span className="rounded-lg border border-success-border bg-success-soft px-2.5 py-1 text-success-strong"><b>{analysis.counts.add}</b> əlavə olunacaq</span>
                {analysis.counts.exists > 0 && <span className="rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-slate-700"><b>{analysis.counts.exists}</b> artıq var</span>}
                {analysis.counts.error > 0 && <span className="rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1 text-danger-strong"><b>{analysis.counts.error}</b> xəta — əlavə olunmayacaq</span>}
              </div>
              {groups.length > 0 && <p className="text-xs text-slate-600">Taqımlar üzrə: {groups.join(' · ')}</p>}

              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-xs">
                  {([
                    ['all', `Hamısı (${analysis.rows.length})`],
                    ['add', `Əlavə olunacaq (${analysis.counts.add})`],
                    ['error', `Xətalar (${analysis.counts.error})`],
                  ] as Array<[Filter, string]>).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`rounded-lg px-2.5 py-1 font-semibold ${filter === key ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="max-h-[36vh] overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-700 shadow-[0_1px_0_var(--color-slate-300)]">
                      <tr>
                        <th className="px-3 py-2">Sətir</th>
                        <th className="px-3 py-2">Soyad, ad</th>
                        <th className="px-3 py-2">Vəsiqə</th>
                        <th className="px-3 py-2">Telefon</th>
                        <th className="px-3 py-2">Kurs/taqım</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {visible.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-600">Göstəriləcək sətir yoxdur</td></tr>}
                      {visible.map((row) => (
                        <tr key={row.line} className={row.status === 'error' ? 'bg-danger-soft/60' : ''}>
                          <td className="px-3 py-1.5 text-meta">{row.line}</td>
                          <td className="px-3 py-1.5 font-semibold text-slate-900">{[row.surname, row.name].filter(Boolean).join(' ') || '—'}</td>
                          <td className="px-3 py-1.5 font-mono">{row.studentNumber || '—'}</td>
                          <td className="whitespace-nowrap px-3 py-1.5 text-slate-700">{row.phone || '—'}</td>
                          <td className="px-3 py-1.5 text-slate-700">{row.course || '—'}/{row.team || '—'}</td>
                          <td className={`px-3 py-1.5 ${statusText[row.status].tone}`}>{row.message || statusText[row.status].text}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {error && <div role="alert" className="whitespace-pre-line rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</div>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50">
              Bağla
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !analysis || analysis.toAdd.length === 0}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50"
            >
              {busy ? 'Əlavə olunur...' : `${analysis?.toAdd.length ?? 0} kursantı əlavə et`}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
