import { useEffect, useMemo, useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { fetchScoreboard, saveExamResults } from '@/app/lib/exams-api';
import { fileSlug, saveXlsx } from '@/app/lib/download';
import { readText, type TableSheet } from '@/app/lib/import/read-table';
import { IMPORT_ACCEPT, ScanProgress, isStopped, scanNote, useScanReading } from '@/app/components/scan-reading';
import {
  AUTO,
  NONE,
  analyzeRows,
  columnCount,
  detectMapping,
  type ColumnMapping,
  type ImportRow,
  type ImportStudent,
} from '@/app/lib/import/exam-import';
import { Select } from '@/app/components/ui/select';

interface ExamImportDialogProps {
  mode: 'midterm' | 'semester';
  course: number;
  // Platoons of the course that study the subject: a file may hold all of them.
  teams: number[];
  subject: string;
  sequence: number;
  maxScore: number;
  date: string;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}

const selectClass =
  'w-full rounded-xl border border-input bg-white px-3 py-2 text-sm text-slate-900 outline-hidden hover:border-slate-600 focus-visible:border-ring focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring';
const labelClass = 'mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800';

type Filter = 'all' | 'save' | 'error';

const columnLetter = (index: number) => {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

const statusLabel: Record<ImportRow['status'], { text: string; tone: string }> = {
  save: { text: 'Yazılacaq', tone: 'text-success' },
  same: { text: 'Dəyişmir', tone: 'text-slate-600' },
  empty: { text: 'Boş', tone: 'text-slate-600' },
  error: { text: 'Xəta', tone: 'text-danger' },
};

export function ExamImportDialog({ mode, course, teams, subject, sequence, maxScore, date, onClose, onImported }: ExamImportDialogProps) {
  const isSemester = mode === 'semester';
  const examLabel = isSemester ? 'Semestr imtahanı' : `${ordinal(sequence)} aralıq imtahan`;
  const resultKey = isSemester ? 'semester' : `midterm${sequence}`;

  const [students, setStudents] = useState<ImportStudent[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<TableSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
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

  // Every platoon's cadets with their current score and admission, so the preview shows what changes.
  const teamsKey = teams.join(',');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const boards = await Promise.all(teamsKey.split(',').filter(Boolean).map(Number).map((team) => fetchScoreboard({ course, team, subject })));
        if (cancelled) return;
        setStudents(
          boards.flatMap((board) =>
            board.rows.map((row) => ({
              id: row.studentId,
              name: row.studentName,
              number: row.studentNumber,
              team: board.filters.team,
              admitted: row.admitted,
              admissionIssues: row.admissionIssues,
              currentScore: row.results[resultKey]?.score ?? null,
            }))
          )
        );
      } catch (loadFailure) {
        if (!cancelled) setLoadError(loadFailure instanceof Error ? loadFailure.message : 'Kursantlar yüklənmədi');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [course, teamsKey, subject, resultKey]);

  const rows = useMemo(() => sheets[sheetIndex]?.rows || [], [sheets, sheetIndex]);
  const width = columnCount(rows);
  const analysis = useMemo(
    () => (students && mapping ? analyzeRows(rows, mapping, students, maxScore, mode) : null),
    [rows, mapping, students, maxScore, mode]
  );

  const applySheets = (next: TableSheet[], name: string) => {
    const usable = next.filter((sheet) => sheet.rows.some((row) => row.some((value) => value)));
    if (usable.length === 0) throw new Error('Faylda məlumat tapılmadı');
    // The sheet with the most recognised cadets is opened first.
    const ranked = usable.map((sheet, index) => {
      const detected = detectMapping(sheet.rows, students || [], maxScore);
      const found = students ? analyzeRows(sheet.rows, detected, students, maxScore, mode).rows.filter((row) => row.student).length : 0;
      return { index, detected, found };
    });
    const best = ranked.reduce((top, item) => (item.found > top.found ? item : top), ranked[0]);
    setSheets(usable);
    setSheetIndex(best.index);
    setMapping(best.detected);
    setFileName(name);
    setFilter('all');
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setReading(true);
      setReadError('');
      setError('');
      setScanned('');
      const result = await scan.read(file);
      applySheets(result.sheets, file.name);
      setScanned(scanNote(result));
    } catch (readFailure) {
      setSheets([]);
      setMapping(null);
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

  const pickSheet = (index: number) => {
    setSheetIndex(index);
    setMapping(detectMapping(sheets[index].rows, students || [], maxScore));
  };

  // A blank sheet of the course's cadets: the format the import reads for sure.
  const downloadTemplate = async () => {
    if (!students) return;
    const sorted = [...students].sort((a, b) => a.team - b.team || a.name.localeCompare(b.name, 'az'));
    await saveXlsx(
      [
        {
          name: 'Nəticələr',
          rows: [
            ['№', 'Vəsiqə', 'Kursant', 'Taqım', `Bal (0-${maxScore})`],
            ...sorted.map((student, index) => [index + 1, student.number, student.name, student.team, null]),
          ],
          boldRows: [0],
          freezeHeader: true,
        },
      ],
      `${fileSlug(isSemester ? 'semestr-imtahani' : `araliq-imtahan-${sequence}`)}_${course}-kurs_${fileSlug(subject)}.xlsx`
    );
  };

  const submit = async () => {
    if (!analysis || analysis.toSave.length === 0) return;
    const byTeam = new Map<number, ImportRow[]>();
    analysis.toSave.forEach((row) => byTeam.set(row.student!.team, [...(byTeam.get(row.student!.team) || []), row]));
    const done: string[] = [];
    let saved = 0;
    try {
      setBusy(true);
      setError('');
      for (const [team, teamRows] of [...byTeam.entries()].sort((a, b) => a[0] - b[0])) {
        const result = await saveExamResults({
          type: mode,
          course,
          team,
          subject,
          sequence: isSemester ? 1 : sequence,
          date: date || undefined,
          source: 'import',
          entries: teamRows.map((row) => ({ studentId: row.student!.id, score: row.score! })),
        });
        saved += result.saved;
        done.push(`${ordinal(team)} taqım`);
      }
      toast.success(`İdxal olundu: ${saved} nəticə (${done.join(', ')})`);
      await onImported();
      onClose();
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'İdxal alınmadı';
      setError(done.length ? `${message}\n\nArtıq saxlanılıb: ${done.join(', ')} (${saved} nəticə).` : message);
      if (done.length) await onImported();
    } finally {
      setBusy(false);
    }
  };

  const columnOptions = (kind: 'number' | 'name' | 'score') => {
    const header = mapping && mapping.headerRow >= 0 ? rows[mapping.headerRow] || [] : [];
    const firstData = rows.find((row, index) => index > (mapping?.headerRow ?? -1) && row.some((value) => value)) || [];
    return (
      <>
        {kind === 'number' && <option value={NONE}>Yoxdur</option>}
        {kind === 'name' && <option value={AUTO}>Bütün sətirdə axtar</option>}
        {kind === 'score' && <option value={AUTO}>Sətirdəki son rəqəm</option>}
        {Array.from({ length: width }, (_, column) => {
          const title = header[column] || firstData[column] || '';
          return (
            <option key={column} value={column}>
              {columnLetter(column)}{title ? `: ${title.slice(0, 40)}` : ''}
            </option>
          );
        })}
      </>
    );
  };

  const visibleRows = (analysis?.rows || []).filter((row) =>
    filter === 'all' ? true : filter === 'save' ? row.status === 'save' : row.status === 'error'
  );
  const teamCounts = analysis
    ? [...new Set(analysis.toSave.map((row) => row.student!.team))].sort((a, b) => a - b).map((team) => ({
        team,
        count: analysis.toSave.filter((row) => row.student!.team === team).length,
      }))
    : [];

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Nəticələrin fayldan idxalı</DialogTitle>
          <DialogDescription>
            {ordinal(course)} kurs · {subject} · {examLabel} ({maxScore} bal) · Tarix: {formatDate(date)}. Fayldakı kursantlar vəsiqə nömrəsinə, nömrə yoxdursa
            soyad və adına görə tapılır və bütün taqımlara paylanır.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {loadError && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{loadError}</div>}

          <div className="flex flex-col gap-2 sm:flex-row">
            <label
              className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-5 text-sm ${
                students ? 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-400 hover:bg-slate-100' : 'pointer-events-none border-slate-100 text-meta'
              }`}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void readFile(event.dataTransfer.files?.[0]);
              }}
            >
              <FileUp className="h-4 w-4" />
              {!students ? 'Kursantlar yüklənir...' : reading ? 'Fayl oxunur...' : fileName ? `${fileName} — başqa fayl seçin` : 'Fayl seçin və ya bura atın (Excel, Word, PDF, skan, CSV)'}
              <input
                type="file"
                accept={IMPORT_ACCEPT}
                className="sr-only"
                disabled={!students || reading}
                onChange={(event) => {
                  void readFile(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
            <div className="flex gap-2 sm:flex-col">
              <button
                type="button"
                onClick={() => void downloadTemplate()}
                disabled={!students}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50"
                title="Kursun kursantları ilə boş Excel cədvəli"
              >
                <Download className="h-4 w-4" /> Nümunə Excel
              </button>
              <button
                type="button"
                onClick={() => setPasteOpen((open) => !open)}
                disabled={!students}
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50"
              >
                Mətni yapışdır
              </button>
            </div>
          </div>

          {pasteOpen && (
            <div className="space-y-2">
              <textarea
                aria-label="Yapışdırılmış nəticələr"
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
                rows={6}
                placeholder={'Excel-dən sütunları kopyalayıb bura yapışdırın, məs.:\nAZ10001\tRzayev Tural\t7.5'}
                className="w-full rounded-xl border border-input bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-hidden placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring"
              />
              <div className="flex justify-end">
                <button type="button" onClick={readPasted} disabled={!pasted.trim()} className="rounded-xl bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50">
                  Oxu
                </button>
              </div>
            </div>
          )}

          {reading && <ScanProgress progress={scan.progress} onStop={scan.stop} testId="exam-import-ocr-progress" />}
          {readError && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{readError}</div>}
          {scanned && !readError && <div className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong" data-testid="scan-note">{scanned}</div>}

          {mapping && analysis && (
            <>
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4">
                {sheets.length > 1 && (
                  <label className="block sm:col-span-4">
                    <span className={labelClass}>Vərəq</span>
                    <Select className={selectClass} value={sheetIndex} onChange={(event) => pickSheet(Number(event.target.value))}>
                      {sheets.map((sheet, index) => <option key={index} value={index}>{sheet.name}</option>)}
                    </Select>
                  </label>
                )}
                <label className="block">
                  <span className={labelClass}>Başlıq sətri</span>
                  <Select
                    className={selectClass}
                    value={mapping.headerRow}
                    onChange={(event) => setMapping({ ...mapping, headerRow: Number(event.target.value) })}
                  >
                    <option value={-1}>Yoxdur</option>
                    {rows.slice(0, 30).map((row, index) => (
                      <option key={index} value={index}>{index + 1}: {row.filter(Boolean).join(' | ').slice(0, 50)}</option>
                    ))}
                  </Select>
                </label>
                <label className="block">
                  <span className={labelClass}>Vəsiqə nömrəsi</span>
                  <Select className={selectClass} value={mapping.number} onChange={(event) => setMapping({ ...mapping, number: Number(event.target.value) })}>
                    {columnOptions('number')}
                  </Select>
                </label>
                <label className="block">
                  <span className={labelClass}>Soyad, ad</span>
                  <Select className={selectClass} value={mapping.name} onChange={(event) => setMapping({ ...mapping, name: Number(event.target.value) })}>
                    {columnOptions('name')}
                  </Select>
                </label>
                <label className="block">
                  <span className={labelClass}>Bal</span>
                  <Select className={selectClass} value={mapping.score} onChange={(event) => setMapping({ ...mapping, score: Number(event.target.value) })}>
                    {columnOptions('score')}
                  </Select>
                </label>
                <p className="text-xs text-slate-600 sm:col-span-4">Sütunlar avtomatik tapılıb. Səhvdirsə, buradan düzəldin.</p>
              </div>

              <div className="flex flex-wrap gap-2 text-sm">
                <span className="rounded-lg border border-success-border bg-success-soft px-2.5 py-1 text-success-strong">
                  <b>{analysis.counts.save}</b> yazılacaq{analysis.counts.overwrite > 0 && <> (onlardan <b>{analysis.counts.overwrite}</b> köhnə balın üzərinə)</>}
                </span>
                {analysis.counts.same > 0 && <span className="rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-slate-700"><b>{analysis.counts.same}</b> dəyişmir</span>}
                {analysis.counts.empty > 0 && <span className="rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-slate-700"><b>{analysis.counts.empty}</b> boş bal</span>}
                {analysis.counts.error > 0 && <span className="rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1 text-danger-strong"><b>{analysis.counts.error}</b> xəta — idxal olunmayacaq</span>}
                {analysis.missing.length > 0 && (
                  <span className="rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1 text-warning-strong" title={analysis.missing.map((student) => `${ordinal(student.team)} taqım: ${student.name}`).join('\n')}>
                    <b>{analysis.missing.length}</b> kursant faylda yoxdur
                  </span>
                )}
              </div>
              {teamCounts.length > 0 && (
                <p className="text-xs text-slate-600">Taqımlar üzrə: {teamCounts.map((item) => `${ordinal(item.team)} taqım — ${item.count}`).join(' · ')}</p>
              )}

              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-xs">
                  {([
                    ['all', `Hamısı (${analysis.rows.length})`],
                    ['save', `Yazılacaq (${analysis.counts.save})`],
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
                <div className="max-h-[38vh] overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-700 shadow-[0_1px_0_var(--color-slate-300)]">
                      <tr>
                        <th className="px-3 py-2">Sətir</th>
                        <th className="px-3 py-2">Faylda</th>
                        <th className="px-3 py-2">Kursant</th>
                        <th className="px-3 py-2 text-right">Bal</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {visibleRows.length === 0 && (
                        <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-600">Göstəriləcək sətir yoxdur</td></tr>
                      )}
                      {visibleRows.map((row) => (
                        <tr key={`${row.line}-${row.student?.id ?? 'x'}`} className={row.status === 'error' ? 'bg-danger-soft' : ''}>
                          <td className="px-3 py-1.5 text-meta">{row.line}</td>
                          <td className="px-3 py-1.5 text-slate-700">{[row.fileNumber, row.fileName].filter(Boolean).join(' · ') || '—'}</td>
                          <td className="px-3 py-1.5">
                            {row.student ? (
                              <>
                                <span className="font-semibold text-slate-900">{row.student.name}</span>
                                <span className="ml-1 text-meta">{ordinal(row.student.team)} taqım</span>
                              </>
                            ) : '—'}
                          </td>
                          <td className="px-3 py-1.5 text-right font-semibold">
                            {row.status === 'save' && row.student?.currentScore !== null && row.student?.currentScore !== undefined && (
                              <span className="font-normal text-meta" title="Sistemdəki bal">{row.student.currentScore} → </span>
                            )}
                            {row.score ?? row.fileScore ?? ''}
                          </td>
                          <td className={`px-3 py-1.5 ${statusLabel[row.status].tone}`}>
                            {row.message || statusLabel[row.status].text}
                          </td>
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
            <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50">
              Ləğv et
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !analysis || analysis.toSave.length === 0}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50"
            >
              {busy ? 'İdxal olunur...' : `${analysis?.toSave.length ?? 0} nəticəni idxal et`}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
