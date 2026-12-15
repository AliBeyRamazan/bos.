import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, BellRing, BookOpen, CheckCircle2, ClipboardX, Clock3, Filter, GraduationCap, RefreshCw, Search, ShieldAlert, SlidersHorizontal, UserRoundX, X, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { academyTime, formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { ADMISSION_MIN_GRADES, ADMISSION_MIN_SCORE } from '@backend/services/examScoring';
import { fetchAlerts, remindTeachers, type AlertsResponse } from '@/app/lib/alerts-api';
import { fetchAdmissionAlerts, type AdmissionAlertsResponse, type ExamOptionsResponse } from '@/app/lib/exams-api';
import { loadExamOptions } from '@/app/lib/session-store';
import { fetchDashboardSummary, type DashboardSummaryResponse } from '@/app/lib/statistics-api';
import { exportTableAsExcel, exportTableAsPdf, type ExportTable } from '@/app/lib/table-export';
import { ExportMenu, SortableTh, inputClass, labelClass, th, type SortDir } from '@/app/components/extract-shared';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import { InitialsAvatar, WorkspaceEmpty } from '@/app/components/workspace-ui';
import { Select } from '@/app/components/ui/select';
import { ItTag, platoonOptions, useItPlatoons, usePlatoonGroups } from '@/app/components/platoon-picker';
import { formatCount } from '@/app/lib/format';

export type NotificationKind = 'admission' | 'unfilled' | 'risk' | 'few-grades';
type Reason = 'all' | 'points' | 'grades' | 'lost' | 'open' | 'high' | 'pace' | 'absence' | 'zero';
type Source = 'alerts' | 'admission' | 'summary' | 'options';
type Row = {
  id: string; name: string; number: string; course: number; team: number; place: string;
  studentId?: number; teacher?: string; subject?: string; date?: string; time?: string;
  gradeCount?: number; score?: number; missingPoints?: number; missingGrades?: number;
  absences?: number; reasons?: string[]; level?: 'high' | 'medium';
  // Admission: graded lessons of the subject still ahead in the timetable, and whether they cover the missing grades.
  remaining?: number; reachable?: boolean;
};
type Column = { key: keyof Row | 'details' | 'remind'; label: string; numeric?: boolean; render: (row: Row) => ReactNode; value: (row: Row) => string | number | null };
type LoadData = { alerts: AlertsResponse | null; admission: AdmissionAlertsResponse | null; summary: DashboardSummaryResponse | null; options: ExamOptionsResponse | null };
const EMPTY: LoadData = { alerts: null, admission: null, summary: null, options: null };
const count = (value: number) => formatCount(value);
const surface = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const KINDS: Array<{ key: NotificationKind; title: string; label: string; unit: string; icon: LucideIcon; source: Source }> = [
  { key: 'admission', title: 'İmtahana buraxılmayan kursantlar', label: 'Buraxılma imkanı qalmayıb', unit: 'kursant × fənn', icon: ShieldAlert, source: 'admission' },
  { key: 'unfilled', title: 'Doldurulmamış dərslər', label: 'Jurnal doldurulmayıb', unit: 'keçmiş dərs', icon: ClipboardX, source: 'alerts' },
  { key: 'risk', title: 'Risk qrupu', label: 'Risk qrupu', unit: 'kursant', icon: UserRoundX, source: 'alerts' },
  { key: 'few-grades', title: 'Az qiyməti olan kursantlar', label: 'Qiymət sayı azdır', unit: 'kursant · 0–3 qiymət', icon: BookOpen, source: 'summary' },
];
const defaultSort = (kind: NotificationKind): { key: keyof Row; dir: SortDir } => (
  kind === 'admission' ? { key: 'remaining', dir: 'asc' }
    : kind === 'unfilled' ? { key: 'date', dir: 'asc' }
      : kind === 'risk' ? { key: 'absences', dir: 'desc' }
        : { key: 'gradeCount', dir: 'asc' }
);
const rangeLabel = (range?: { startDate: string; endDate: string } | null) => range ? `${formatDate(range.startDate)} — ${formatDate(range.endDate)}` : '';
const place = (course: number, team: number) => `${course} / ${team}`;

export function NotificationsPanel({ initialKind = 'admission', onOpenSemesterExams, onOpenRequests, pendingRequestCount = 0, onAdmissionCountChange }: {
  initialKind?: NotificationKind;
  onOpenSemesterExams?: () => void;
  onOpenRequests?: () => void;
  pendingRequestCount?: number;
  onAdmissionCountChange?: (value: number | null) => void;
}) {
  const [kind, setKind] = useState<NotificationKind>(initialKind);
  const [data, setData] = useState<LoadData>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Source, string>>>({});
  const [loading, setLoading] = useState(true);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [filters, setFilters] = useState({ course: '', team: '', query: '' });
  const [subject, setSubject] = useState('');
  const [teacher, setTeacher] = useState('');
  const [reason, setReason] = useState<Reason>('all');
  const [sort, setSort] = useState(defaultSort(initialKind));
  const [exporting, setExporting] = useState(false);
  const profile = useCadetProfile();

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setErrors({});
    void Promise.allSettled([fetchAlerts(), fetchAdmissionAlerts(), fetchDashboardSummary(), loadExamOptions({ force: refresh > 0 })]).then(([alerts, admission, summary, options]) => {
      if (cancelled) return;
      const failures: Partial<Record<Source, string>> = {};
      for (const [source, result] of [['alerts', alerts], ['admission', admission], ['summary', summary], ['options', options]] as const) {
        if (result.status === 'rejected') failures[source] = result.reason instanceof Error ? result.reason.message : 'Məlumatlar yüklənmədi';
      }
      setData({ alerts: alerts.status === 'fulfilled' ? alerts.value : null, admission: admission.status === 'fulfilled' ? admission.value : null, summary: summary.status === 'fulfilled' ? summary.value : null, options: options.status === 'fulfilled' ? options.value : null });
      onAdmissionCountChange?.(admission.status === 'fulfilled' ? admission.value.alertCount : null);
      setErrors(failures);
      setLoadedAt([alerts, admission, summary].some((result) => result.status === 'fulfilled') ? new Date() : null);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [refresh, onAdmissionCountChange]);

  const allRows = useMemo<Record<NotificationKind, Row[]>>(() => ({
    admission: (data.admission?.alerts || []).map((row, index) => ({ id: `admission-${row.studentId}-${index}`, studentId: row.studentId, name: row.studentName, number: row.studentNumber, course: row.course, team: row.team, place: place(row.course, row.team), subject: row.subject, gradeCount: row.gradeCount, score: row.preExamTotal, missingPoints: row.missingPoints, missingGrades: row.missingGrades, remaining: row.remainingLessons, reachable: row.reachable, reasons: row.issues })),
    unfilled: (data.alerts?.unfilled.lessons || []).map((row) => ({ id: row.id, name: row.teacher || '—', number: '', teacher: row.teacher || '—', subject: row.subject, course: row.course, team: row.team, place: place(row.course, row.team), date: row.date, time: row.startTime })),
    risk: (data.alerts?.risk.cadets || []).map((row) => ({ id: `risk-${row.studentId}`, studentId: row.studentId, name: row.studentName, number: row.studentNumber, course: row.course, team: row.team, place: place(row.course, row.team), absences: row.absences, reasons: row.reasons, level: row.level })),
    'few-grades': (data.summary?.lowGradeCountStudents || []).map((row) => ({ id: `few-${row.studentId}`, studentId: row.studentId, name: row.studentName, number: row.studentNumber, course: row.course, team: row.team, place: place(row.course, row.team), gradeCount: row.gradeCount })),
  }), [data]);
  const scoped = useMemo(() => {
    const matches = (row: Row) => (!filters.course || row.course === Number(filters.course)) && (!filters.team || row.team === Number(filters.team)) && (!filters.query.trim() || [row.name, row.number, row.subject, row.teacher, row.place, row.date, row.date && formatDate(row.date), ...(row.reasons || [])].join(' ').toLocaleLowerCase('az').includes(filters.query.trim().toLocaleLowerCase('az')));
    return { admission: allRows.admission.filter(matches), unfilled: allRows.unfilled.filter(matches), risk: allRows.risk.filter(matches), 'few-grades': allRows['few-grades'].filter(matches) };
  }, [allRows, filters]);
  const rows = useMemo(() => scoped[kind].filter((row) => {
    if (kind === 'admission') return (!subject || row.subject === subject) && (reason === 'all' || reason === 'points' && row.missingPoints! > 0 || reason === 'grades' && row.missingGrades! > 0 || reason === 'lost' && row.reachable === false || reason === 'open' && row.reachable !== false);
    if (kind === 'unfilled') return !teacher || row.teacher === teacher;
    if (kind === 'risk') return reason === 'all' || reason === 'high' && row.level === 'high' || reason === 'pace' && row.level !== 'high' || reason === 'absence' && row.absences! > 0;
    return reason !== 'zero' || row.gradeCount === 0;
  }).slice().sort((a, b) => {
    const left = a[sort.key]; const right = b[sort.key];
    const order = typeof left === 'number' ? left - Number(right) : String(left ?? '').localeCompare(String(right ?? ''), 'az', { numeric: true });
    return (sort.dir === 'asc' ? order : -order) || a.name.localeCompare(b.name, 'az') || a.id.localeCompare(b.id);
  }), [scoped, kind, subject, teacher, reason, sort]);
  const pagination = usePagination(rows, 25, rows);
  const current = KINDS.find((item) => item.key === kind)!;
  const sourceAvailable = Boolean(data[current.source]);
  const minScore = data.admission?.rules.admissionMinScore ?? ADMISSION_MIN_SCORE;
  const minGrades = data.admission?.rules.admissionMinGrades ?? ADMISSION_MIN_GRADES;
  // The teaching semester where the answer has it: the unfilled lessons run from its first day to yesterday.
  const unfilled = data.alerts?.unfilled;
  const range = kind === 'admission' ? data.admission?.semester || data.admission?.range
    : kind === 'unfilled' ? unfilled && { startDate: unfilled.semester?.startDate || unfilled.range.startDate, endDate: unfilled.range.endDate }
    : kind === 'risk' ? data.alerts?.risk.semester || data.alerts?.risk.range
    : data.summary?.semesterRange;
  const descriptions: Record<NotificationKind, string> = {
    admission: `Fənn üzrə ən azı ${minScore} imtahanaqədər bal və ${minGrades} qiymət tələb olunur. Hər sətir bir kursant və bir fəndir. «Qalan dərs»: cədvəldə bu fəndən hələ keçiriləcək seminar və təcrübələr; çatışmayan qiymət onlardan çoxdursa, imkan qalmayıb.`,
    unfilled: 'Keçmiş dərs günlərində davamiyyət və qiymət qeydi olmayan dərslər. Müəllim və tarix üzrə yoxlayın.',
    risk: `Semestr imtahanına buraxılma (ən azı ${minScore} imtahanaqədər bal və ${minGrades} qiymət) bir fəndə təhlükədədir. Yüksək risk: qalan dərslərin hamısı 10 və aralıq imtahanlar tam bal olsa da buraxılmır. Risk: indiki templə (öz orta qiyməti ilə) şərt ödənmir. Üzrsüz buraxılmış dərslər ayrıca göstərilir.`,
    'few-grades': 'Semestr üzrə ümumi qiymət sayı 0–3 olan kursantlar. İmtahana buraxılma isə hər fənn üzrə ayrıca hesablanır.',
  };
  const selectKind = (next: NotificationKind) => { setKind(next); setSubject(''); setTeacher(''); setReason('all'); setSort(defaultSort(next)); };
  const clearFilters = () => { setFilters({ course: '', team: '', query: '' }); setSubject(''); setTeacher(''); setReason('all'); };

  // Include actual list values as well as the catalogue, so historical platoons remain selectable.
  const courses = [...new Set([...(data.options?.courses || []), ...Object.values(allRows).flatMap((list) => list.map((row) => row.course))])].filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const teams = [...new Set([...(data.options?.teamsByCourse[filters.course] || []), ...Object.values(allRows).flatMap((list) => list.filter((row) => String(row.course) === filters.course).map((row) => row.team))])].filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const platoonGroups = usePlatoonGroups(filters.course, teams);
  const itPlatoons = useItPlatoons();
  const subjects = [...new Set(scoped.admission.map((row) => row.subject!))].sort((a, b) => a.localeCompare(b, 'az'));
  const teachers = [...new Set(scoped.unfilled.map((row) => row.teacher!))].sort((a, b) => a.localeCompare(b, 'az'));
  const hasFilters = Object.values(filters).some(Boolean) || subject || teacher || reason !== 'all';
  const incomplete = kind === 'unfilled' && Boolean(data.alerts && data.alerts.unfilled.total > allRows.unfilled.length) || kind === 'risk' && Boolean(data.alerts && data.alerts.risk.total > allRows.risk.length);
  const nameColumn: Column = {
    key: 'name', label: kind === 'unfilled' ? 'Müəllim' : 'Kursant', value: (row) => row.name,
    render: (row) => kind === 'unfilled' ? <div className="flex items-center gap-2.5"><InitialsAvatar name={row.name} /><span className="font-medium text-slate-800">{row.name}</span></div> : <button type="button" onClick={() => void profile.open(row.studentId!)} className="text-left"><span className="block text-sm font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{row.name}</span><span className="mt-0.5 block text-[11px] text-meta">{row.number || '—'}</span></button>,
  };
  const placeColumn: Column = { key: 'place', label: 'Kurs / taqım', value: (row) => row.place, render: (row) => <span className="whitespace-nowrap tabular-nums">{row.place}{itPlatoons.has(`${row.course}|${row.team}`) && <ItTag className="ml-1.5" />}</span> };
  const subjectColumn: Column = { key: 'subject', label: 'Fənn', value: (row) => row.subject || '', render: (row) => <span className="block max-w-xs">{row.subject}</span> };
  const gradeColumn: Column = { key: 'gradeCount', label: 'Qiymət sayı', numeric: true, value: (row) => row.gradeCount ?? null, render: (row) => <span className={`inline-flex min-w-8 justify-center rounded-md border px-2 py-1 text-xs font-semibold ${kind === 'admission' && !row.missingGrades ? 'border-slate-300 bg-slate-100 text-slate-700' : 'border-warning-border bg-warning-soft text-warning-strong'}`}>{row.gradeCount}</span> };
  const columns: Column[] = kind === 'admission' ? [nameColumn, subjectColumn, placeColumn, gradeColumn,
    { key: 'score', label: 'İmtahanaqədər bal', numeric: true, value: (row) => row.score ?? null, render: (row) => <span className={`whitespace-nowrap font-semibold tabular-nums ${row.missingPoints! > 0 ? 'text-danger' : 'text-slate-800'}`}>{row.score}<span className="ml-1 text-[11px] font-normal text-meta">/ 50</span></span> },
    { key: 'remaining', label: 'Qalan dərs', numeric: true, value: (row) => row.reachable === false ? `${row.remaining} (imkan yoxdur)` : row.remaining ?? null, render: (row) => row.reachable === false
      ? <span className="inline-flex whitespace-nowrap rounded-full border border-danger-border bg-danger-soft px-2 py-1 text-[11px] font-semibold text-danger-strong" title={`Cədvəldə ${row.remaining} qiymətli dərs qalıb, ${row.missingGrades} qiymət çatışmır`}>İmkan yoxdur{row.remaining ? ` · ${row.remaining}` : ''}</span>
      : <span className="whitespace-nowrap text-xs tabular-nums text-slate-700"><b className="font-semibold text-slate-900">{row.remaining}</b> dərs qalıb</span> },
    { key: 'missingPoints', label: 'Nə çatışmır', value: (row) => row.reasons?.join('; ') || '', render: (row) => <div className="flex flex-wrap gap-1.5">{row.missingPoints! > 0 && <span className="whitespace-nowrap rounded-full border border-warning-border bg-warning-soft px-2 py-1 text-[11px] font-semibold text-warning-strong">+{row.missingPoints} bal</span>}{row.missingGrades! > 0 && <span className="whitespace-nowrap rounded-full border border-warning-border bg-warning-soft px-2 py-1 text-[11px] font-semibold text-warning-strong">+{row.missingGrades} qiymət</span>}</div> },
  ] : kind === 'unfilled' ? [
    { key: 'date', label: 'Tarix / saat', value: (row) => `${formatDate(row.date!)} ${row.time || ''}`.trim(), render: (row) => <><span className="block whitespace-nowrap font-medium tabular-nums text-slate-800">{formatDate(row.date!)}</span><span className="mt-0.5 block text-[11px] text-meta">{row.time || '—'}</span></> },
    nameColumn, subjectColumn, placeColumn,
    { key: 'remind', label: '', value: () => '', render: (row) => <button type="button" disabled={reminding} onClick={() => void remind([String(row.id)])} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50" data-testid="remind-one"><BellRing className="h-3.5 w-3.5" />Xatırlat</button> },
  ] : kind === 'risk' ? [nameColumn, placeColumn,
    { key: 'absences', label: 'Üzrsüz buraxılmış', numeric: true, value: (row) => row.absences ?? null, render: (row) => <span className="font-semibold tabular-nums text-slate-800">{row.absences} <span className="text-[11px] font-normal text-meta">dərs</span></span> },
    { key: 'details', label: 'Diqqət tələb edən səbəblər', value: (row) => row.reasons?.join('; ') || '', render: (row) => <ul className="space-y-1.5">{row.reasons?.map((item) => <li key={item} className="flex items-start gap-2 text-xs leading-relaxed"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-warning" />{item}</li>)}</ul> },
  ] : [nameColumn, placeColumn, gradeColumn];

  const reasonOptions: Array<[Reason, string]> = kind === 'admission' ? [['all', 'Hamısı'], ['lost', 'İmkan yoxdur'], ['open', 'Hələ imkan var'], ['points', 'Bal çatışmır'], ['grades', 'Qiymət azdır']]
    : kind === 'risk' ? [['all', 'Hamısı'], ['high', 'İmkanı qalmayıb'], ['pace', 'Templə çatmır'], ['absence', 'Üzrsüz buraxılmış var']]
      : kind === 'few-grades' ? [['all', 'Hamısı'], ['zero', 'Qiyməti yoxdur']] : [];
  // A reminder in the teacher's journal (Jurnal xatırlatması): one notice per teacher, a lesson once a day.
  const [reminding, setReminding] = useState(false);
  const remind = async (lessonIds: string[]) => {
    if (!lessonIds.length) return;
    setReminding(true);
    try {
      const result = await remindTeachers(lessonIds);
      toast.success(result.lessons
        ? `${result.teachers} müəllimə ${result.lessons} dərs üzrə xatırlatma göndərildi${result.alreadySent ? `; ${result.alreadySent} dərs bu gün artıq xatırladılıb` : ''}`
        : 'Bu dərslər bu gün artıq xatırladılıb');
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Xatırlatma göndərilmədi');
    } finally {
      setReminding(false);
    }
  };
  const exportList = async (format: 'pdf' | 'excel') => {
    // The buttons' column is no part of a file.
    const shownColumns = columns.filter((column) => column.key !== 'remind');
    const table: ExportTable = {
      title: current.title,
      subtitle: [filters.course ? `${ordinal(filters.course)} kurs` : 'Bütün kurslar', filters.team && `${ordinal(filters.team)} taqım`, rangeLabel(range), subject, teacher, filters.query.trim() && `Axtarış: ${filters.query.trim()}`, reasonOptions.find(([key]) => key === reason)?.[1]].filter(Boolean).join(' · '),
      columns: shownColumns.flatMap((column) => column === nameColumn && kind !== 'unfilled' ? [column.label, 'Vəsiqə'] : [column.label]),
      rows: rows.map((row) => shownColumns.flatMap((column) => column === nameColumn && kind !== 'unfilled' ? [column.value(row), row.number] : [column.value(row)])),
      fileBase: `bildirisler_${kind}${filters.course ? `_${filters.course}-kurs` : ''}${filters.team ? `_${filters.team}-taqim` : ''}`,
    };
    try { setExporting(true); if (format === 'pdf') await exportTableAsPdf(table); else await exportTableAsExcel(table); }
    catch (failure) { toast.error(failure instanceof Error ? failure.message : 'Fayl hazırlanmadı'); }
    finally { setExporting(false); }
  };

  return <div className="workspace-content space-y-5" data-testid="notifications-workspace">
    {profile.dialog}
    <section className={`${surface} p-4 sm:p-5`} aria-label="Xəbərdarlıq filtrləri">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand-muted bg-brand-soft text-brand"><SlidersHorizontal className="h-5 w-5" /></span><div><h3 className="text-base font-bold text-slate-900">Seçim</h3><p className="mt-1 text-xs leading-relaxed text-slate-600">Siyahını kurs, taqım və ya axtarış sözü ilə daraldın.</p></div></div>
        <div className="flex flex-wrap items-center gap-3"><span role="status" className="flex items-center gap-1.5 text-[11px] text-meta"><Clock3 className="h-3.5 w-3.5" />{loading ? 'Yenilənir...' : loadedAt ? `Son yenilənmə: ${academyTime(loadedAt)}` : 'Yüklənməyib'}</span><button type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading} className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-live-on-dark' : ''}`} />Yenilə</button></div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1fr_2fr]">
        <label><span className={labelClass}>Kurs</span><Select aria-label="Xəbərdarlıq kursu" className={inputClass} value={filters.course} onChange={(event) => { setFilters((previous) => ({ ...previous, course: event.target.value, team: '' })); setSubject(''); setTeacher(''); }}><option value="">Bütün kurslar</option>{courses.map((course) => <option key={course} value={String(course)}>{ordinal(course)} kurs</option>)}</Select></label>
        <label><span className={labelClass}>Taqım</span><Select aria-label="Xəbərdarlıq taqımı" disabled={!filters.course} className={`${inputClass} select-grid`} value={filters.team} onChange={(event) => { setFilters((previous) => ({ ...previous, team: event.target.value })); setSubject(''); setTeacher(''); }}><option value="">Bütün taqımlar</option>{platoonOptions(platoonGroups)}</Select>{!filters.course && <span className="mt-1.5 block text-[10px] text-slate-600">Əvvəlcə kurs seçin</span>}</label>
        <label className="col-span-2 lg:col-span-1"><span className={labelClass}>Axtarış</span><span className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input aria-label="Xəbərdarlıqlarda axtarış" value={filters.query} onChange={(event) => { setFilters((previous) => ({ ...previous, query: event.target.value })); setSubject(''); setTeacher(''); }} className={`${inputClass} pl-9 pr-9`} placeholder="Kursant, vəsiqə, müəllim və ya fənn..." />{filters.query && <button type="button" aria-label="Axtarışı təmizlə" onClick={() => setFilters((previous) => ({ ...previous, query: '' }))} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><X className="h-4 w-4" /></button>}</span></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3"><p className="flex items-center gap-1.5 text-xs text-slate-600"><Filter className="h-3.5 w-3.5" />{filters.course ? `${ordinal(filters.course)} kurs` : 'Bütün kurslar'} · {filters.team ? `${ordinal(filters.team)} taqım` : 'Bütün taqımlar'}</p><div className="flex flex-wrap items-center gap-2">{hasFilters && <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900"><X className="h-3.5 w-3.5" />Filtrləri təmizlə</button>}{onOpenRequests && pendingRequestCount > 0 && <button type="button" onClick={onOpenRequests} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900">Müəllim sorğuları <span className="rounded-md bg-danger px-1.5 py-0.5 text-white">{pendingRequestCount}</span><ArrowRight className="h-3.5 w-3.5" /></button>}</div></div>
    </section>

    {Object.entries(errors).length > 0 && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-slate-900"><p className="font-semibold text-danger-strong">Bəzi məlumatlar yüklənmədi</p><ul className="mt-1 space-y-1 text-xs">{Object.entries(errors).map(([source, message]) => <li key={source}>{source === 'options' ? 'Filtr seçimləri' : source === 'alerts' ? 'Jurnal və risk qrupu' : source === 'admission' ? 'İmtahana buraxılma' : 'Qiymət sayı'}: {message}</li>)}</ul><button type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading} className="mt-2 text-xs font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover disabled:opacity-50">Yenidən cəhd et</button></div>}

    <div role="group" aria-label="Xəbərdarlıq növləri" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {KINDS.map(({ key, label, unit, icon: Icon, source }) => <button key={key} type="button" aria-pressed={kind === key} aria-controls="notification-results" onClick={() => selectKind(key)} className="notification-kind work-metric group text-left transition-colors">
        <span className="flex items-start justify-between gap-2"><span className="text-xs font-medium leading-relaxed text-slate-700">{label}</span><span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${kind === key ? 'bg-brand text-white' : 'bg-brand-soft text-brand'}`}><Icon className="h-4 w-4" /></span></span>
        <span className="mt-1 block text-[28px] font-bold leading-tight tracking-tight text-slate-900 tabular-nums">{loading ? <span className="inline-block h-8 w-14 animate-pulse rounded-lg bg-slate-100" /> : <span className="data-in inline-block">{data[source] ? count(key === 'admission' ? scoped.admission.filter((row) => row.reachable === false).length : scoped[key].length) : '—'}</span>}</span>
        <span className="mt-2 flex items-center justify-between gap-2 text-[11px] text-meta">{key === 'admission' && data.admission && !loading ? <span>{unit} · <b className="font-semibold text-slate-700">{count(scoped.admission.length)}</b> hələ şərti ödəmir</span> : key === 'risk' && data.alerts && !loading ? <span>{unit} · <b className="font-semibold text-danger">{count(scoped.risk.filter((row) => row.level === 'high').length)}</b> yüksək risk</span> : unit}<ArrowRight className={`h-3.5 w-3.5 ${kind === key ? 'text-brand' : 'text-slate-400 group-hover:text-slate-600'}`} /></span>
      </button>)}
    </div>
    <p className="px-1 text-[11px] leading-relaxed text-slate-600">Göstəricilər yuxarıdakı filtrlərə uyğundur. Eyni kursant bir neçə siyahıda ola bilər.</p>

    <section id="notification-results" className={surface} aria-busy={loading} aria-label={current.title} data-testid={kind === 'unfilled' ? 'unfilled-lessons' : kind === 'risk' ? 'risk-cadets' : `notifications-${kind}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1"><h3 className="text-sm font-bold text-slate-900">{current.title}{!loading && sourceAvailable && <span className="ml-2 rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-700">{count(rows.length)}</span>}</h3><p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-slate-600">{descriptions[kind]}</p><div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">{range && <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-100 px-2 py-1 text-slate-700"><Clock3 className="h-3 w-3" />{rangeLabel(range)}</span>}{kind === 'admission' && data.admission && !loading && <span>{count(new Set(rows.map((row) => row.studentId)).size)} kursant · Ümumi yoxlama: {count(data.admission.checkedCount)} kursant × fənn</span>}</div></div>
        <div className="flex flex-wrap items-center gap-2">{kind === 'admission' && onOpenSemesterExams && <button type="button" onClick={onOpenSemesterExams} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50"><GraduationCap className="h-4 w-4" />Semestr imtahanları<ArrowRight className="h-3.5 w-3.5" /></button>}{kind === 'unfilled' && rows.length > 0 && <button type="button" disabled={reminding} onClick={() => void remind(rows.map((row) => String(row.id)))} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50" data-testid="remind-all"><BellRing className="h-4 w-4" />Göstərilənlərə xatırlat ({rows.length})</button>}<ExportMenu label={exporting ? 'Hazırlanır...' : 'İxrac'} disabled={loading || !sourceAvailable || !rows.length || exporting} onExport={(format) => void exportList(format)} /></div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
        {reasonOptions.length > 0 && <div role="group" aria-label="Xəbərdarlıq səbəbi" className="flex flex-wrap gap-1.5">{reasonOptions.map(([key, label]) => <button key={key} type="button" aria-pressed={reason === key} onClick={() => setReason(key)} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${reason === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}>{label}</button>)}</div>}
        {kind === 'admission' && <label className="flex w-full items-center gap-2 text-xs text-slate-800 sm:w-auto"><span>Fənn</span><Select aria-label="Xəbərdarlıq fənni" value={subject} onChange={(event) => setSubject(event.target.value)} className={`${inputClass} min-w-0 sm:w-64`}><option value="">Bütün fənlər</option>{subjects.map((item) => <option key={item} value={item}>{item}</option>)}</Select></label>}
        {kind === 'unfilled' && <label className="flex w-full items-center gap-2 text-xs text-slate-800 sm:w-auto"><span>Müəllim</span><Select aria-label="Doldurulmamış dərslərin müəllimi" value={teacher} onChange={(event) => setTeacher(event.target.value)} className={`${inputClass} min-w-0 sm:w-72`}><option value="">Bütün müəllimlər</option>{teachers.map((item) => <option key={item} value={item}>{item}</option>)}</Select></label>}
        <span className="text-[11px] text-slate-600">{kind === 'unfilled' ? 'Köhnə dərsləri əvvəlcə yoxlayın' : 'Anketi açmaq üçün kursantın adına basın'}</span>
      </div>
      {incomplete && <div role="status" className="border-b border-warning-border bg-warning-soft px-4 py-3 text-xs text-warning-strong">Server siyahının yalnız bir hissəsini qaytarıb. Axtarış və ixrac yüklənmiş qeydlər üzrə aparılır.</div>}
      <div className="max-h-[580px] overflow-auto">
        <table className={`w-full text-sm ${kind === 'admission' ? 'min-w-[980px]' : kind === 'risk' ? 'min-w-[760px]' : 'min-w-[640px]'}`}>
          <thead className="sticky top-0 z-10 border-b border-slate-300 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]"><tr>{columns.map((column) => column.key === 'details' || column.key === 'remind' ? <th key={column.key} className={th}>{column.label}</th> : <SortableTh key={column.key} label={column.label} active={sort.key === column.key} dir={sort.dir} align={column.numeric ? 'right' : 'left'} onClick={() => setSort((previous) => ({ key: column.key as keyof Row, dir: previous.key === column.key && previous.dir === 'asc' ? 'desc' : 'asc' }))} />)}</tr></thead>
          <tbody className="divide-y divide-slate-200">{loading || !sourceAvailable || !rows.length ? <tr><td colSpan={columns.length}><WorkspaceEmpty loading={loading} icon={!sourceAvailable ? current.icon : hasFilters ? Search : CheckCircle2} title={!sourceAvailable ? 'Məlumatlar yüklənmədi' : hasFilters ? 'Bu seçim üzrə bildiriş yoxdur' : kind === 'admission' ? 'Bütün kursantlar imtahana buraxılır' : kind === 'unfilled' ? 'Bütün keçmiş dərslərin jurnalı doldurulub' : kind === 'risk' ? 'Risk qrupunda kursant yoxdur' : 'Az qiyməti olan kursant yoxdur'} description={!sourceAvailable ? 'Yenilə düyməsi ilə yenidən cəhd edin.' : hasFilters ? 'Axtarışı və ya seçimləri dəyişin.' : 'Məlumatlar son yenilənmə anına uyğundur.'} action={hasFilters && sourceAvailable ? <button type="button" onClick={clearFilters} className="text-xs font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">Filtrləri təmizlə</button> : undefined} /></td></tr> : pagination.pageRows.map((row) => <tr key={row.id} className="align-top hover:bg-slate-200">{columns.map((column) => <td key={column.key} className={`px-4 py-3.5 text-sm text-slate-700 ${column.numeric ? 'text-right' : ''}`}>{column.render(row)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <PaginationBar {...pagination} onPageChange={pagination.setPage} label="Xəbərdarlıq siyahısının səhifələri" />
      <div className="border-t border-slate-200 px-4 py-2.5 text-[11px] leading-relaxed text-slate-600">{exporting ? 'Fayl hazırlanır...' : 'İxrac seçilmiş siyahıdakı bütün uyğun qeydləri əhatə edir.'}</div>
    </section>
  </div>;
}
