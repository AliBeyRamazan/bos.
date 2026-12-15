// "Ağıllı idxal": one file of the academy's own (the test system's results of a whole course, or the
// midterm timetable), recognised by its content and name (lib/import/smart-import.ts). What was read
// is shown with every cadet matched before anything is saved; the results go in per platoon through
// the usual exam API, the timetable into the academic calendar.
import { useEffect, useMemo, useState } from 'react';
import { CalendarCheck2, FileUp, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import { DateField } from '@/app/components/ui/date-field';
import { cn } from '@/app/components/ui/utils';
import { fetchAdmissionAlerts, fetchExamConfigs, saveExamResults, type ExamConfigsResponse, type ExamOptionsResponse } from '@/app/lib/exams-api';
import { loadExamOptions } from '@/app/lib/session-store';
import { importMidtermChecks } from '@/app/lib/calendar-api';
import { IMPORT_ACCEPT, ScanProgress, isStopped, useScanReading } from '@/app/components/scan-reading';
import { StudentIndex, parseScore, type ImportStudent } from '@/app/lib/import/exam-import';
import { detectSmartFile, matchSubject, matchSubjectDetailed, type ExamFile, type MidtermScheduleFile, type SmartFile } from '@/app/lib/import/smart-import';
import { bakuToday } from '@/app/lib/academy-time';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { roundScore } from '@backend/services/examScoring';

const selectClass = 'w-full rounded-xl border border-input bg-white px-3 py-2 text-sm text-slate-900';
const labelClass = 'mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800';
const SCALES = [10, 25, 50, 100];
const MAX_SHOWN = 300;

type Status = 'save' | 'absent' | 'empty' | 'error';
type Analysed = { line: number; fullName: string; team: number | null; fileScore: string; student?: ImportStudent; score?: number; status: Status; message?: string; confidence?: number };

// OCR rows: below this the row is marked for a look; below the lower one it is not saved unless ticked.
const CHECK_BELOW = 75;
const SKIP_BELOW = 50;

const STATUS_TEXT: Record<Status, string> = { save: 'Yazılacaq', absent: 'Gəlmədi', empty: 'Bal yoxdur', error: 'Xəta' };
const STATUS_TONE: Record<Status, string> = {
  save: 'border-success-border bg-success-soft text-success-strong',
  absent: 'border-warning-border bg-warning-soft text-warning-strong',
  empty: 'border-slate-200 bg-slate-50 text-slate-600',
  error: 'border-danger-border bg-danger-soft text-danger-strong',
};

const courseSubjects = (options: ExamOptionsResponse | null, course: number) =>
  [...new Set(Object.entries(options?.subjectsByTeam || {}).filter(([key]) => key.startsWith(`${course}-`)).flatMap(([, subjects]) => subjects))].sort((a, b) => a.localeCompare(b, 'az'));

function ExamResultsImport({ file, options, configs, onDone }: { file: ExamFile; options: ExamOptionsResponse; configs: ExamConfigsResponse; onDone: () => void }) {
  const [course, setCourse] = useState(String(file.courseHint || options.courses[0] || ''));
  const subjects = useMemo(() => courseSubjects(options, Number(course)), [options, course]);
  const [subject, setSubject] = useState('');
  useEffect(() => setSubject(matchSubject(file.subjectHint, subjects) || ''), [file.subjectHint, subjects]);
  const [type, setType] = useState(file.examType);
  const [sequence, setSequence] = useState(String(file.sequence));
  const [date, setDate] = useState(file.examDate || bakuToday(new Date()));
  const [scale, setScale] = useState(() => (file.scale && SCALES.includes(file.scale) ? file.scale : SCALES.find((value) => value >= file.fileMax) || 100));
  const [notAdmitted, setNotAdmitted] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<'all' | 'problems'>('all');
  const [saving, setSaving] = useState(false);
  // A scan's rows can be corrected by hand (the score) and left out (unticked); badly read rows start unticked.
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [skipped, setSkipped] = useState<Set<number>>(() => new Set(file.rows.filter((row) => row.confidence !== undefined && row.confidence < SKIP_BELOW).map((row) => row.line)));
  const toggleRow = (line: number) => setSkipped((current) => {
    const next = new Set(current);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    return next;
  });

  const scheme = configs.configs.find((config) => config.subject === subject)?.scheme;
  const maxScore = type === 'semester' ? configs.rules.semesterExamMax : scheme?.midterms[Number(sequence) - 1] ?? null;

  // Semester exams take only admitted cadets: the admission alerts name the others.
  useEffect(() => {
    if (type !== 'semester' || !subject || !course) {
      setNotAdmitted(new Set());
      return;
    }
    let alive = true;
    fetchAdmissionAlerts({ course: Number(course), subject })
      .then((response) => alive && setNotAdmitted(new Set(response.alerts.map((alert) => alert.studentId))))
      .catch(() => alive && setNotAdmitted(new Set()));
    return () => {
      alive = false;
    };
  }, [type, subject, course]);

  const analysed = useMemo<Analysed[]>(() => {
    const students: ImportStudent[] = options.students
      .filter((student) => student.course === Number(course))
      .map((student) => ({ id: student.id, name: student.fullName, number: student.studentNumber, team: student.team, admitted: !notAdmitted.has(student.id), admissionIssues: [], currentScore: null }));
    const wholeCourse = new StudentIndex(students);
    const byTeam = new Map<number, StudentIndex>();
    const teamIndex = (team: number) => {
      if (!byTeam.has(team)) byTeam.set(team, new StudentIndex(students.filter((student) => student.team === team)));
      return byTeam.get(team)!;
    };
    const seen = new Set<number>();
    return file.rows.map((source) => {
      const edited = overrides[source.line];
      const row = edited === undefined ? source : { ...source, scoreText: edited, parsed: parseScore(edited) };
      const lowConfidence = row.confidence !== undefined && row.confidence < CHECK_BELOW ? `Skan aydın oxunmayıb (${row.confidence}%) — adı və balı yoxlayın` : undefined;
      const base = { line: row.line, fullName: row.fullName, team: row.team, fileScore: row.scoreText, confidence: row.confidence };
      if (row.course !== null && row.course !== Number(course)) return { ...base, status: 'error', message: `Faylda ${ordinal(row.course)} kurs göstərilib` };
      const own = row.team !== null ? teamIndex(row.team).name(row.fullName) : {};
      let found = own.student ? own : wholeCourse.name(row.fullName);
      let message = lowConfidence;
      // A scanned name read a letter off is looked for among its platoon's cadets.
      const near = !found.student && !found.ambiguous && row.confidence !== undefined && row.team !== null ? teamIndex(row.team).near(row.fullName) : undefined;
      if (near) {
        found = { student: near };
        message = `Skanda ad «${row.fullName}» kimi oxunub — ${near.name} olduğunu yoxlayın`;
      }
      if (!found.student) return { ...base, status: 'error', message: found.ambiguous ? `Bir neçə kursanta uyğundur: ${found.ambiguous.map((item) => `${item.name} (${ordinal(item.team)} taqım)`).join(', ')}` : 'Kursant tanınmadı' };
      const student = found.student;
      // A namesake in another platoon is not taken for the cadet: the file's platoon decides.
      if (row.team !== null && student.team !== row.team) return { ...base, status: 'error', message: `Faylda ${ordinal(row.team)} taqım; bu adda kursant ${ordinal(student.team)} taqımdadır — yoxlayın` };
      if (seen.has(student.id)) return { ...base, student, status: 'error', message: 'Faylda təkrar olunur' };
      seen.add(student.id);
      if (row.parsed.kind === 'absent') return { ...base, student, status: 'absent', message };
      if (row.parsed.kind !== 'number') return { ...base, student, status: row.parsed.kind === 'empty' ? 'empty' : 'error', message: row.parsed.kind === 'empty' ? 'Bal yazılmayıb — dəyişdirilməyəcək' : `«${row.scoreText}» bal deyil` };
      if (row.parsed.value > scale) return { ...base, student, status: 'error', message: `Bal maksimumdan (${scale}) böyükdür` };
      if (maxScore === null) return { ...base, student, status: 'error', message: 'Fənnin sxemində bu imtahan yoxdur' };
      if (type === 'semester' && !student.admitted) return { ...base, student, status: 'error', message: 'Semestr imtahanına buraxılmayıb' };
      return { ...base, student, score: roundScore((row.parsed.value / scale) * maxScore), status: 'save', message };
    });
  }, [file.rows, options.students, course, scale, maxScore, type, notAdmitted, overrides]);

  const counts = useMemo(() => ({
    save: analysed.filter((row) => row.status === 'save' && !skipped.has(row.line)).length,
    absent: analysed.filter((row) => row.status === 'absent' && !skipped.has(row.line)).length,
    empty: analysed.filter((row) => row.status === 'empty').length,
    error: analysed.filter((row) => row.status === 'error').length,
  }), [analysed, skipped]);
  const shown = analysed.filter((row) => filter === 'all' || row.status === 'error' || row.message || skipped.has(row.line)).slice(0, MAX_SHOWN);
  const ready = Boolean(subject && maxScore !== null && (counts.save || counts.absent));

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    const byTeam = new Map<number, Array<{ studentId: number; score?: number | null; absent?: boolean }>>();
    for (const row of analysed) {
      if (!row.student || (row.status !== 'save' && row.status !== 'absent') || skipped.has(row.line)) continue;
      const list = byTeam.get(row.student.team) || [];
      list.push(row.status === 'absent' ? { studentId: row.student.id, absent: true } : { studentId: row.student.id, score: row.score! });
      byTeam.set(row.student.team, list);
    }
    let saved = 0;
    const failed: string[] = [];
    for (const [team, entries] of [...byTeam.entries()].sort((a, b) => a[0] - b[0])) {
      try {
        const result = await saveExamResults({ type, course: Number(course), team, subject, sequence: Number(sequence), date, source: 'import', entries });
        saved += result.saved;
      } catch (error) {
        failed.push(`${ordinal(team)} taqım: ${error instanceof Error ? error.message : 'saxlanılmadı'}`);
      }
    }
    setSaving(false);
    if (failed.length) toast.error(`Bəzi taqımlar saxlanılmadı:\n${failed.join('\n')}`);
    if (saved || counts.absent) {
      toast.success(`${saved} nəticə saxlanıldı${counts.absent ? `, ${counts.absent} «gəlmədi» qeyd edildi` : ''}`);
      onDone();
    }
  };

  return (
    <div className="space-y-4" data-testid="smart-import-results">
      {file.ocr && (
        <p className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong">
          Skan mətn tanıma (OCR) ilə oxunub. Hər sətri yoxlayın: balı düzəltmək olar, saxlanmayacaq sətrin işarəsini götürün. {CHECK_BELOW}%-dən az aydın oxunan sətirlər işarələnib, {SKIP_BELOW}%-dən azı əvvəlcədən saxlanmır.
        </p>
      )}
      <p className="rounded-xl border border-info-border bg-info-soft px-3 py-2 text-sm text-info-strong">
        İmtahan nəticələri tanındı: {file.rows.length} sətir{file.subjectHint ? ` · faylda fənn: «${file.subjectHint}»` : ''}{file.examDate ? ` · tarix: ${formatDate(file.examDate)}` : ''}. Yoxlayın və lazım olsa dəyişin.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label><span className={labelClass}>Kurs</span><Select aria-label="İdxal kursu" className={selectClass} value={course} onChange={(event) => setCourse(event.target.value)}>{options.courses.map((value) => <option key={value} value={value}>{ordinal(value)} kurs</option>)}</Select></label>
        <label className="sm:col-span-2"><span className={labelClass}>Fənn</span><Select aria-label="İdxal fənni" className={selectClass} value={subject} onChange={(event) => setSubject(event.target.value)}><option value="">Fənni seçin</option>{subjects.map((value) => <option key={value} value={value}>{value}</option>)}</Select></label>
        <label><span className={labelClass}>İmtahan</span><Select aria-label="İmtahan növü" className={selectClass} value={type} onChange={(event) => setType(event.target.value as 'midterm' | 'semester')}><option value="midterm">Aralıq imtahan</option><option value="semester">Semestr imtahanı</option></Select></label>
        {type === 'midterm' && <label><span className={labelClass}>Aralıq imtahan</span><Select aria-label="Aralıq imtahanın nömrəsi" className={selectClass} value={sequence} onChange={(event) => setSequence(event.target.value)}>{(scheme?.midterms.length ? scheme.midterms : [0]).map((max, index) => <option key={index} value={index + 1}>{ordinal(index + 1)}{max ? ` · ${max} bal` : ''}</option>)}</Select></label>}
        <label><span className={labelClass}>İmtahan tarixi</span><DateField aria-label="İmtahan tarixi" value={date} onChange={(value) => value && setDate(value)} /></label>
        <label><span className={labelClass}>Fayldakı bal</span><Select aria-label="Fayldakı balın şkalası" className={selectClass} value={String(scale)} onChange={(event) => setScale(Number(event.target.value))}>{SCALES.map((value) => <option key={value} value={value}>{value} bal üzrə</option>)}</Select></label>
        <p className="self-end pb-2 text-xs text-slate-600 sm:col-span-2">
          {maxScore === null ? (subject ? 'Bu fənnin sxemində seçilən imtahan yoxdur.' : 'Fənni seçin.') : scale === maxScore ? `Ballar olduğu kimi yazılır (0–${maxScore}).` : `Ballar ${scale} ballıq şkaladan fənnin sxeminə (${maxScore} bal) çevrilir: məs. ${scale === 10 ? '8.6' : String(scale * 0.86)} → ${roundScore(0.86 * maxScore)}.`}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(Object.keys(STATUS_TEXT) as Status[]).map((status) => <span key={status} className={cn('rounded-full border px-2.5 py-1 font-semibold', STATUS_TONE[status])}>{STATUS_TEXT[status]}: {counts[status]}</span>)}
        <span className="ml-auto inline-flex gap-1">
          {([['all', 'Hamısı'], ['problems', 'Qeydi olanlar']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn('rounded-lg border px-2.5 py-1 font-semibold', filter === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700')}>{label}</button>)}
        </span>
      </div>

      <div className="max-h-[40vh] overflow-auto rounded-xl border border-slate-200">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wide text-slate-700">
            <tr><th className="w-10 px-3 py-2"><span className="sr-only">Saxla</span></th><th className="px-3 py-2">Sətir</th><th className="px-3 py-2">Fayldakı ad</th><th className="px-3 py-2">Kursant</th><th className="px-3 py-2 text-right">Faylda</th><th className="px-3 py-2 text-right">Yazılacaq</th><th className="px-3 py-2">Vəziyyət</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((row) => (
              <tr key={row.line} className={skipped.has(row.line) ? 'opacity-50' : undefined}>
                <td className="px-3 py-1.5">{(row.status === 'save' || row.status === 'absent') && <input type="checkbox" aria-label={`${ordinal(row.line)} sətri saxla`} checked={!skipped.has(row.line)} onChange={() => toggleRow(row.line)} />}</td>
                <td className="px-3 py-1.5 tabular-nums text-slate-600">{row.line}{row.confidence !== undefined && <span className={`ml-1 text-[10px] ${row.confidence < CHECK_BELOW ? 'font-semibold text-warning-strong' : 'text-meta'}`}>{row.confidence}%</span>}</td>
                <td className="px-3 py-1.5 text-slate-700">{row.fullName}{row.team ? <span className="text-slate-500"> · {row.team}</span> : null}</td>
                <td className="px-3 py-1.5 font-semibold text-slate-900">{row.student ? `${row.student.name} · ${ordinal(row.student.team)} taqım` : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {file.ocr
                    ? <input aria-label={`${ordinal(row.line)} sətrin balı`} value={overrides[row.line] ?? row.fileScore} onChange={(event) => setOverrides((current) => ({ ...current, [row.line]: event.target.value }))} className="w-16 rounded-md border border-slate-300 px-1.5 py-0.5 text-right text-sm" />
                    : row.fileScore || '—'}
                </td>
                <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{row.status === 'save' ? row.score : '—'}</td>
                <td className="px-3 py-1.5"><span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold', STATUS_TONE[row.status])}>{STATUS_TEXT[row.status]}</span>{row.message && <span className="ml-2 text-xs text-slate-600">{row.message}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {analysed.length > shown.length && filter === 'all' && <p className="text-xs text-slate-600">İlk {MAX_SHOWN} sətir göstərilir; saxlanılan isə bütün fayldır.</p>}

      <div className="flex justify-end">
        <button type="button" disabled={!ready || saving} onClick={() => void save()} className="work-button work-primary inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold disabled:opacity-50" data-testid="smart-import-save">
          {saving ? 'Saxlanılır...' : `${counts.save} nəticəni saxla${counts.absent ? ` və ${counts.absent} «gəlmədi»` : ''}`}
        </button>
      </div>
    </div>
  );
}

function MidtermScheduleImport({ file, options, onDone }: { file: MidtermScheduleFile; options: ExamOptionsResponse; onDone: () => void }) {
  const [saving, setSaving] = useState(false);
  const rows = useMemo(() => file.items.map((item) => {
    const found = matchSubjectDetailed(item.subject, courseSubjects(options, item.course), item.it);
    return { ...item, matched: found?.subject ?? null, approximate: Boolean(found?.approximate) };
  }), [file.items, options]);
  const unmatched = rows.filter((row) => !row.matched).length;

  const save = async () => {
    setSaving(true);
    try {
      const result = await importMidtermChecks(rows.map((row) => ({ course: row.course, subject: row.matched || row.subject, sequence: row.sequence, date: row.date, time: row.time, topics: row.topics })));
      toast.success(`${result.total} aralıq yoxlama təqvimə yazıldı${result.replaced ? ` (${result.replaced} əvvəlki dəyişdirildi)` : ''}`);
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Saxlanılmadı');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="smart-import-schedule">
      <p className="rounded-xl border border-info-border bg-info-soft px-3 py-2 text-sm text-info-strong">
        Aralıq yoxlamaların cədvəli tanındı: {rows.length} yoxlama, {new Set(rows.map((row) => row.course)).size} kurs. Akademik təqvimə yazılacaq; «İmtahanlar»da tarix özü seçiləcək.
        {unmatched > 0 && ` ${unmatched} fənn kataloqda tapılmadı və cədvəldəki adı ilə yazılacaq.`}
      </p>
      <div className="max-h-[50vh] overflow-auto rounded-xl border border-slate-200">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wide text-slate-700">
            <tr><th className="px-3 py-2">Kurs</th><th className="px-3 py-2">Fənn</th><th className="px-3 py-2">Mərhələ</th><th className="px-3 py-2">Tarix</th><th className="px-3 py-2">Saat</th><th className="px-3 py-2">Mövzular</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row, index) => (
              <tr key={index}>
                <td className="px-3 py-1.5">{ordinal(row.course)}{row.it ? ' · İT' : ''}</td>
                <td className="px-3 py-1.5"><span className="font-semibold text-slate-900">{row.matched || row.subject}</span>{!row.matched && <span className="ml-2 rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning-strong">kataloqda yoxdur</span>}{row.approximate && <span className="ml-2 rounded-full border border-info-border bg-info-soft px-2 py-0.5 text-[11px] font-semibold text-info-strong" title={`Cədvəldə: ${row.subject}`}>oxşar ad</span>}{row.form && <span className="ml-2 text-xs text-slate-600">({row.form})</span>}</td>
                <td className="px-3 py-1.5">{ordinal(row.sequence)}</td>
                <td className="px-3 py-1.5 tabular-nums">{formatDate(row.date)}</td>
                <td className="px-3 py-1.5 tabular-nums">{row.time || '—'}</td>
                <td className="px-3 py-1.5">{row.topics || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end">
        <button type="button" disabled={saving || !rows.length} onClick={() => void save()} className="work-button work-primary inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold disabled:opacity-50" data-testid="smart-import-save">
          <CalendarCheck2 className="h-4 w-4" />{saving ? 'Saxlanılır...' : `${rows.length} yoxlamanı təqvimə yaz`}
        </button>
      </div>
    </div>
  );
}

export function SmartImportDialog({ onClose, onImported }: { onClose: () => void; onImported?: () => void }) {
  const [options, setOptions] = useState<ExamOptionsResponse | null>(null);
  const [configs, setConfigs] = useState<ExamConfigsResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reading, setReading] = useState(false);
  const [fileName, setFileName] = useState('');
  const [detected, setDetected] = useState<SmartFile | null>(null);
  const scan = useScanReading();
  // What the OCR read when no table was found in it: shown, so a bad scan is not a mystery.
  const [ocrText, setOcrText] = useState<string[]>([]);

  useEffect(() => {
    Promise.all([loadExamOptions(), fetchExamConfigs()])
      .then(([nextOptions, nextConfigs]) => {
        setOptions(nextOptions);
        setConfigs(nextConfigs);
      })
      .catch((error) => setLoadError(error instanceof Error ? error.message : 'Məlumat yüklənmədi'));
  }, []);

  const readFile = async (file?: File) => {
    if (!file) return;
    setReading(true);
    setFileName(file.name);
    setDetected(null);
    setOcrText([]);
    try {
      const result = await scan.read(file);
      const found = detectSmartFile(result.sheets, file.name, result.ocr?.confidence);
      if (found.kind === 'unknown' && result.ocr) {
        setOcrText(result.sheets.flatMap((sheet) => sheet.rows.map((row) => row.join(' · '))).filter(Boolean).slice(0, 15));
        setDetected({ kind: 'unknown', message: `Skan oxundu (orta aydınlıq ${Math.round(result.ocr.pageConfidence.reduce((sum, value) => sum + value, 0) / Math.max(1, result.ocr.pageConfidence.length))}%), amma ad və bal sətirləri tapılmadı. Daha aydın skan (300 dpi, düz) və ya Excel faylı ilə yoxlayın.` });
      } else setDetected(found);
    } catch (error) {
      setDetected({ kind: 'unknown', message: isStopped(error) ? 'Tanıma dayandırıldı.' : error instanceof Error ? error.message : 'Fayl oxunmadı' });
    } finally {
      setReading(false);
    }
  };

  const done = () => {
    onImported?.();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-5xl" data-testid="smart-import-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-brand" />Ağıllı idxal</DialogTitle>
          <DialogDescription>
            Test sisteminin nəticə faylı (bütün kurs, Moodle formatı da), aralıq yoxlamaların cədvəli və ya imtahan vərəqəsinin skanı: Excel, Word, PDF (mətnli və ya skan), şəkil (PNG, JPG), CSV. Fayl tanınır, kursantlar tapılır, saxlamazdan əvvəl hər sətri görürsünüz. Skan bu kompüterdə tanınır, heç yerə göndərilmir.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {loadError && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{loadError}</div>}
          <label
            className={cn('flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-5 text-sm', options ? 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-400 hover:bg-slate-100' : 'pointer-events-none border-slate-100 text-meta')}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              void readFile(event.dataTransfer.files?.[0]);
            }}
          >
            <FileUp className="h-4 w-4" />
            {!options ? 'Məlumat yüklənir...' : reading ? 'Fayl oxunur...' : fileName ? `${fileName} — başqa fayl seçin` : 'Fayl seçin və ya bura atın'}
            <input
              type="file"
              aria-label="İdxal faylı"
              accept={IMPORT_ACCEPT}
              className="sr-only"
              disabled={!options || reading}
              onChange={(event) => {
                void readFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </label>
          {reading && <ScanProgress progress={scan.progress} onStop={scan.stop} testId="smart-import-ocr-progress" />}
          {detected?.kind === 'unknown' && <div role="alert" className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong">{detected.message}</div>}
          {ocrText.length > 0 && (
            <details className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <summary className="cursor-pointer font-semibold">Skanda oxunan mətn (ilk {ocrText.length} sətir)</summary>
              <ol className="mt-2 list-decimal space-y-0.5 pl-5">{ocrText.map((line, index) => <li key={index}>{line}</li>)}</ol>
            </details>
          )}
          {detected?.kind === 'exam-results' && options && configs && <ExamResultsImport key={fileName} file={detected} options={options} configs={configs} onDone={done} />}
          {detected?.kind === 'midterm-schedule' && options && <MidtermScheduleImport key={fileName} file={detected} options={options} onDone={done} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
