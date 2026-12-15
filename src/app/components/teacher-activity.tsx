import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowRight, BookOpen, BookOpenCheck, CheckCheck, Clock3, Filter, RefreshCw, Search, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { academyTime, formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { useExamOptions } from '@/app/lib/session-store';
import { fetchTeacherActivityRecords, fetchTeacherActivityStatistics, type TeacherActivityFilters, type TeacherActivityRecords, type TeacherActivitySummary, type TeacherActivityView } from '@/app/lib/statistics-api';
import { exportTableAsExcel, exportTableAsPdf, type ExportTable } from '@/app/lib/table-export';
import { fileSlug } from '@/app/lib/download';
import { ExportMenu, SortableTh, gradeChip, inputClass, labelClass, th, type SortDir } from '@/app/components/extract-shared';
import { DateField } from '@/app/components/ui/date-field';
import { Select } from '@/app/components/ui/select';
import { platoonOptions, usePlatoonGroups } from '@/app/components/platoon-picker';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import type { LessonRow } from '@/app/components/teacher-insights';
import { InitialsAvatar, WorkspaceEmpty, WorkspaceMetric } from '@/app/components/workspace-ui';
import { GradeAverage, JournalRate, KafedraTable, TeacherCard, journalRate, type JournalTarget } from '@/app/components/teacher-insights';
import { formatCount, kafedraLabel } from '@/app/lib/format';

type Filters = { course: string; team: string; teacher: string; subject: string; dateFrom: string; dateTo: string };
type Teacher = TeacherActivitySummary['teacherSummary'][number];
type View = TeacherActivityView;
type DetailRow = { id: string; teacher: string; subject: string; courseTeam: string; date: string; time?: string; room?: string; journal?: string; student?: string; grade?: number; target?: string; status?: string; message?: string };
type SummaryKey = 'teacher' | 'lessonCount' | 'rate' | 'unfilled' | 'gradeCount' | 'gradeAverage' | 'handoverCount';
const NO_KAFEDRA = 'Kafedra göstərilməyib';
// The table's value of a teacher for a column; null (no held lesson, no grade) sorts last either way.
const summaryValue = (row: Teacher, key: SummaryKey) => key === 'rate' ? journalRate(row.heldLessons, row.filledLessons) : key === 'unfilled' ? row.heldLessons - row.filledLessons : row[key];
const JOURNAL_CHIP: Record<string, string> = { Yazılıb: 'border-success-border bg-success-soft text-success-strong', Yazılmayıb: 'border-warning-border bg-warning-soft text-warning-strong' };
const blankFilters = (): Filters => ({ course: '', team: '', teacher: '', subject: '', dateFrom: '', dateTo: '' });
const count = (value: number) => formatCount(value);
const teacherKey = (teacher: Teacher) => teacher.username || teacher.teacher;
const courseTeam = (course: unknown, team: unknown) => [course, team].map((value) => String(value ?? '').match(/\d+/)?.[0] || '—').join(' / ');
const DETAIL_PAGE = 25;
const activityFilters = (filters: Filters): TeacherActivityFilters => ({
  course: Number(filters.course) || undefined, team: Number(filters.team) || undefined,
  teacher: filters.teacher || undefined, subject: filters.subject || undefined,
  dateFrom: filters.dateFrom || undefined, dateTo: filters.dateTo || undefined,
});
// A record of the server's page as the table shows it.
function detailRows(records: TeacherActivityRecords, offset = 0): DetailRow[] {
  if (records.view === 'lessons') return (records as TeacherActivityRecords<'lessons'>).rows.map((row, index) => ({ id: `lesson-${offset + index}`, teacher: row.teacher, subject: row.subject, courseTeam: courseTeam(row.course, row.team), date: row.date?.slice(0, 10) || '', time: [row.startTime, row.endTime].filter(Boolean).join(' – '), room: row.room || '', journal: row.filled === null ? '—' : row.filled ? 'Yazılıb' : 'Yazılmayıb' }));
  if (records.view === 'grades') return (records as TeacherActivityRecords<'grades'>).rows.map((row, index) => ({ id: `grade-${offset + index}`, teacher: row.teacher, subject: row.subject, courseTeam: courseTeam(row.course, row.team), date: row.date?.slice(0, 10) || '', student: row.studentName || `Kursant #${row.studentId}`, grade: Number(row.grade) }));
  return (records as TeacherActivityRecords<'handovers'>).rows.map((row) => ({ id: String(row.requestId), teacher: row.fromTeacher, subject: row.subject || '—', courseTeam: courseTeam(row.course, row.team), date: (row.date || row.createdAt)?.slice(0, 10) || '', target: row.toTeacher || '—', status: row.status || '', message: row.message }));
}
const surface = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const cell = 'px-4 py-3.5 text-sm text-slate-700';
const VIEWS: Array<{ key: View; label: string; icon: typeof BookOpen }> = [
  { key: 'lessons', label: 'Dərslər', icon: BookOpen },
  { key: 'grades', label: 'Qiymətləndirmələr', icon: CheckCheck },
  { key: 'handovers', label: 'Təhvil sorğuları', icon: ArrowDownLeft },
];
const STATUS: Record<string, { label: string; className: string }> = {
  Gozlemede: { label: 'Gözləmədə', className: 'border-warning-border bg-warning-soft text-warning-strong' },
  Tesdiqlendi: { label: 'Təsdiqləndi', className: 'border-success-border bg-success-soft text-success-strong' },
  Reddedildi: { label: 'Rədd edildi', className: 'border-danger-border bg-danger-soft text-danger-strong' },
};

function Subjects({ subjects }: { subjects: string[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!subjects.length) return <span className="text-meta">—</span>;
  return <div className="flex max-w-lg flex-wrap items-center gap-1.5">
    {(expanded ? subjects : subjects.slice(0, 2)).map((subject) => <span key={subject} className="rounded-md border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] leading-relaxed text-slate-700">{subject}</span>)}
    {subjects.length > 2 && <button type="button" aria-expanded={expanded} onClick={(event) => { event.stopPropagation(); setExpanded((value) => !value); }} className="rounded-md px-2 py-1 text-xs font-semibold text-brand-hover hover:bg-slate-100 hover:text-brand">{expanded ? 'Daha az' : `+${subjects.length - 2}`}</button>}
  </div>;
}

// onOpenSchedule and onOpenJournal lead from a teacher's card to their week and to a lesson's journal.
export function TeacherActivityPanel({ onOpenSchedule, onOpenJournal }: { onOpenSchedule?: (teacher: string) => void; onOpenJournal?: (lesson: JournalTarget) => void } = {}) {
  const [filters, setFilters] = useState<Filters>(blankFilters);
  const [applied, setApplied] = useState<Filters | null>(null);
  const { options, error: optionsError, refresh: refreshOptions } = useExamOptions();
  const [data, setData] = useState<TeacherActivitySummary | null>(null);
  const [knownTeachers, setKnownTeachers] = useState<string[]>([]);
  const [knownSubjects, setKnownSubjects] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [teacherQuery, setTeacherQuery] = useState('');
  const [detailQuery, setDetailQuery] = useState('');
  const [selected, setSelected] = useState<Teacher | null>(null);
  const [view, setView] = useState<View>('lessons');
  const [summarySort, setSummarySort] = useState<{ key: SummaryKey; dir: SortDir }>({ key: 'lessonCount', dir: 'desc' });
  const [kafedra, setKafedra] = useState('');
  const [card, setCard] = useState<Teacher | null>(null);
  const [detailSort, setDetailSort] = useState<{ key: keyof DetailRow; dir: SortDir }>({ key: 'date', dir: 'desc' });
  const [exporting, setExporting] = useState(false);
  const detailsRef = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const invalidRange = Boolean(filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo);
  const platoonGroups = usePlatoonGroups(filters.course, options?.teamsByCourse[filters.course] || []);

  useEffect(() => {
    if (refresh > 0) void refreshOptions();
  }, [refresh, refreshOptions]);

  useEffect(() => {
    if (invalidRange) { setLoading(false); setData(null); setApplied(null); setSelected(null); return; }
    const controller = new AbortController();
    const current = ++generation.current;
    setLoading(true); setError(''); setData(null); setApplied(null); setSelected(null); setDetailQuery(''); setCard(null);
    void fetchTeacherActivityStatistics(activityFilters(filters), controller.signal).then((result) => {
      if (controller.signal.aborted || generation.current !== current) return;
      setData(result); setApplied({ ...filters }); setLoadedAt(new Date());
      setKnownTeachers((previous) => [...new Set([...previous, ...result.teacherSummary.map((row) => row.teacher)])].sort((a, b) => a.localeCompare(b, 'az')));
      setKnownSubjects((previous) => [...new Set([...previous, ...result.teacherSummary.flatMap((row) => row.subjects)])].sort((a, b) => a.localeCompare(b, 'az')));
    }).catch((failure) => {
      if (!controller.signal.aborted && generation.current === current) setError(failure instanceof Error ? failure.message : 'Müəllim fəaliyyəti yüklənmədi');
    }).finally(() => { if (generation.current === current) setLoading(false); });
    return () => { controller.abort(); generation.current += 1; };
  }, [filters, invalidRange, refresh]);

  const subjects = useMemo(() => {
    const keys = filters.course ? (filters.team ? [`${filters.course}-${filters.team}`] : (options?.teamsByCourse[filters.course] || []).map((team) => `${filters.course}-${team}`)) : Object.keys(options?.subjectsByTeam || {});
    return [...new Set([...keys.flatMap((key) => options?.subjectsByTeam[key] || []), ...knownSubjects])].sort((a, b) => a.localeCompare(b, 'az'));
  }, [options, filters.course, filters.team, knownSubjects]);
  const summaries = useMemo(() => {
    const needle = teacherQuery.trim().toLocaleLowerCase('az');
    return (data?.teacherSummary || []).filter((row) => (!kafedra || (row.kafedra || NO_KAFEDRA) === kafedra) && (!needle || [row.teacher, row.username, kafedraLabel(row.kafedra), ...row.subjects].join(' ').toLocaleLowerCase('az').includes(needle))).slice().sort((a, b) => {
      const left = summaryValue(a, summarySort.key); const right = summaryValue(b, summarySort.key);
      if (left === null || right === null) return left === right ? a.teacher.localeCompare(b.teacher, 'az') : left === null ? 1 : -1;
      const order = typeof left === 'number' ? left - Number(right) : left.localeCompare(String(right), 'az');
      return (summarySort.dir === 'asc' ? order : -order) || a.teacher.localeCompare(b.teacher, 'az');
    });
  }, [data, teacherQuery, summarySort, kafedra]);
  // The whole period at once: a co-taught lesson's journal counts once here.
  const totals = useMemo(() => {
    const graded = (data?.teacherSummary || []).reduce((sum, row) => ({ count: sum.count + row.lessonGradeCount, total: sum.total + (row.gradeAverage || 0) * row.lessonGradeCount }), { count: 0, total: 0 });
    return { held: data?.totals.heldLessons || 0, filled: data?.totals.filledLessons || 0, average: graded.count ? Math.round((graded.total / graded.count) * 10) / 10 : null };
  }, [data]);
  const summaryPage = usePagination(summaries, 10, summaries);

  // The records come from the server a page at a time, searched and sorted there: a whole course has
  // tens of thousands of grades. The page goes back to the first whenever what it pages changes.
  const [searchText, setSearchText] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchText(detailQuery), 250);
    return () => window.clearTimeout(timer);
  }, [detailQuery]);
  const detailScope = JSON.stringify([applied, selected && teacherKey(selected), view, searchText, detailSort]);
  const [pageState, setPageState] = useState({ scope: '', page: 1 });
  const detailPageNo = pageState.scope === detailScope ? pageState.page : 1;
  const [records, setRecords] = useState<TeacherActivityRecords | null>(null);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsError, setRecordsError] = useState('');
  useEffect(() => {
    if (!applied || !data || invalidRange) { setRecords(null); return; }
    const controller = new AbortController();
    setRecordsLoading(true); setRecordsError('');
    void fetchTeacherActivityRecords({ ...activityFilters(applied), view, person: selected, q: searchText, sort: detailSort.key, dir: detailSort.dir, page: detailPageNo, size: DETAIL_PAGE }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setRecords(result); })
      .catch((failure) => { if (!controller.signal.aborted) { setRecords(null); setRecordsError(failure instanceof Error ? failure.message : 'Fəaliyyət qeydləri yüklənmədi'); } })
      .finally(() => { if (!controller.signal.aborted) setRecordsLoading(false); });
    return () => controller.abort();
  }, [applied, data, invalidRange, view, selected, searchText, detailSort, detailPageNo]);
  const details = useMemo(() => (records ? detailRows(records, (records.page - 1) * records.size) : []), [records]);
  const detailTotal = records?.total || 0;
  const detailPage = { page: records?.page || 1, pageCount: Math.max(1, Math.ceil(detailTotal / DETAIL_PAGE)), total: detailTotal, start: ((records?.page || 1) - 1) * DETAIL_PAGE, pageSize: DETAIL_PAGE, pageRows: details, setPage: (page: number) => setPageState({ scope: detailScope, page }) };

  // A teacher's card reads all of the teacher's lessons in the period.
  const [cardLessons, setCardLessons] = useState<LessonRow[]>([]);
  useEffect(() => {
    setCardLessons([]);
    if (!card || !applied) return;
    const controller = new AbortController();
    void fetchTeacherActivityRecords({ ...activityFilters(applied), view: 'lessons', person: card, size: 'all' }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setCardLessons(result.rows); })
      .catch((failure) => { if (!controller.signal.aborted) toast.error(failure instanceof Error ? failure.message : 'Müəllimin dərsləri yüklənmədi'); });
    return () => controller.abort();
  }, [card, applied]);
  const scopeLabel = applied ? [applied.course ? `${ordinal(applied.course)} kurs` : 'Bütün kurslar', applied.team && `${ordinal(applied.team)} taqım`, applied.teacher, applied.subject || 'Bütün fənlər', applied.dateFrom || applied.dateTo ? `${applied.dateFrom ? formatDate(applied.dateFrom) : 'İlk qeyd'} — ${applied.dateTo ? formatDate(applied.dateTo) : 'Son qeyd'}` : 'Bütün tarixlər'].filter(Boolean).join(' · ') : '';
  const fileBase = applied ? ['muellim-fealiyyeti', applied.course && `${applied.course}-kurs`, applied.team && `${applied.team}-taqim`, applied.teacher, applied.subject, applied.dateFrom, applied.dateTo].filter(Boolean).join('_') : 'muellim-fealiyyeti';
  const change = (key: keyof Filters, value: string) => setFilters((previous) => ({ ...previous, [key]: value, ...(key === 'course' ? { team: '' } : {}) }));
  const openTeacher = (teacher: Teacher) => {
    setSelected(teacher); setDetailQuery(''); setView(teacher.lessonCount ? 'lessons' : teacher.gradeCount ? 'grades' : 'handovers'); setDetailSort({ key: 'date', dir: 'desc' });
    requestAnimationFrame(() => { detailsRef.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); detailsRef.current?.focus({ preventScroll: true }); });
  };
  const summaryHeader = (label: string, key: typeof summarySort.key, numeric = false) => <SortableTh label={label} active={summarySort.key === key} dir={summarySort.dir} align={numeric ? 'right' : 'left'} onClick={() => setSummarySort((current) => ({ key, dir: current.key === key && current.dir === 'desc' ? 'asc' : 'desc' }))} />;
  const detailHeader = (label: string, key: keyof DetailRow, numeric = false) => <SortableTh label={label} active={detailSort.key === key} dir={detailSort.dir} align={numeric ? 'right' : 'left'} onClick={() => setDetailSort((current) => ({ key, dir: current.key === key && current.dir === 'desc' ? 'asc' : 'desc' }))} />;
  const exportView = async (target: 'summary' | 'details', format: 'pdf' | 'excel') => {
    try {
      setExporting(true);
      // The details export every matching record, not the page on screen.
      const rows = target === 'details' ? detailRows(await fetchTeacherActivityRecords({ ...activityFilters(applied || blankFilters()), view, person: selected, q: searchText, sort: detailSort.key, dir: detailSort.dir, size: 'all' })) : [];
      const table: ExportTable = target === 'summary' ? {
        title: 'Müəllimlər üzrə xülasə', subtitle: [scopeLabel, teacherQuery && `Axtarış: ${teacherQuery}`].filter(Boolean).join(' · '),
        columns: ['Müəllim', 'Kafedra', 'Cədvəldəki dərslər', 'Keçirilmiş dərslər', 'Jurnal yazılıb, %', 'Yazılmayıb', 'Qiymətləndirmələr', 'Orta qiymət', 'Eyni kursların ortası', 'Təhvil sorğuları', 'Fənlər'],
        rows: summaries.map((row) => [row.teacher, row.kafedra ? kafedraLabel(row.kafedra) : NO_KAFEDRA, row.lessonCount, row.heldLessons, journalRate(row.heldLessons, row.filledLessons), row.heldLessons - row.filledLessons, row.gradeCount, row.gradeAverage, row.courseAverage, row.handoverCount, row.subjects.join(', ')]), fileBase: `${fileBase}_xulase`,
      } : {
        title: `Müəllim fəaliyyəti — ${VIEWS.find((item) => item.key === view)!.label}`,
        subtitle: [scopeLabel, selected?.teacher, searchText && `Axtarış: ${searchText}`].filter(Boolean).join(' · '),
        columns: ['Müəllim', 'Fənn', ...(view === 'grades' ? ['Kursant'] : view === 'handovers' ? ['Qəbul edən'] : []), 'Kurs / taqım', 'Tarix', ...(view === 'grades' ? ['Qiymət'] : view === 'lessons' ? ['Saat', 'Otaq', 'Jurnal'] : ['Status', 'Mesaj'])],
        rows: rows.map((row) => [row.teacher, row.subject, ...(view === 'grades' ? [row.student] : view === 'handovers' ? [row.target] : []), row.courseTeam, row.date ? formatDate(row.date) : '', ...(view === 'grades' ? [row.grade] : view === 'lessons' ? [row.time, row.room, row.journal] : [STATUS[row.status || '']?.label || row.status, row.message])]),
        fileBase: `${fileBase}_${view}${selected ? `_${fileSlug(selected.teacher, 'muellim')}` : ''}`,
      };
      if (format === 'pdf') await exportTableAsPdf(table); else await exportTableAsExcel(table);
    } catch (failure) { toast.error(failure instanceof Error ? failure.message : 'Fayl hazırlanmadı'); }
    finally { setExporting(false); }
  };
  const canExport = Boolean(data && applied && !loading && !invalidRange && !exporting);
  const isFiltered = Object.values(filters).some(Boolean);
  const detailColumns = view === 'lessons' ? 7 : view === 'grades' ? 6 : 7;

  return <div className="workspace-content space-y-5" data-testid="teacher-activity">
    <section className={`${surface} p-4 sm:p-5`} aria-label="Müəllim fəaliyyəti seçimləri">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-base font-bold text-slate-900">Müəllim fəaliyyəti</h3><p className="mt-1 text-xs leading-relaxed text-slate-600">Cədvəldəki dərslər, qiymətləndirmələr və təhvil sorğuları.</p></div>
        <div className="flex flex-wrap items-center gap-3"><span role="status" className="flex items-center gap-1.5 text-[11px] text-meta"><Clock3 className="h-3.5 w-3.5" />{loading ? 'Yenilənir...' : loadedAt ? `Son yenilənmə: ${academyTime(loadedAt)}` : 'Hələ yenilənməyib'}</span><button type="button" disabled={loading || invalidRange} onClick={() => setRefresh((value) => value + 1)} className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-live-on-dark' : ''}`} />Yenilə</button></div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <label><span className={labelClass}>Kurs</span><Select aria-label="Müəllim fəaliyyəti kursu" value={filters.course} onChange={(event) => change('course', event.target.value)} disabled={!options} className={inputClass}><option value="">Bütün kurslar</option>{(options?.courses || []).map((course) => <option key={course} value={String(course)}>{ordinal(course)} kurs</option>)}</Select></label>
        <label><span className={labelClass}>Taqım</span><Select aria-label="Müəllim fəaliyyəti taqımı" value={filters.team} onChange={(event) => change('team', event.target.value)} disabled={!filters.course || !options} className={`${inputClass} select-grid`}><option value="">Bütün taqımlar</option>{platoonOptions(platoonGroups)}</Select>{!filters.course && <span className="mt-1.5 block text-[10px] text-slate-600">Əvvəlcə kurs seçin</span>}</label>
        <label><span className={labelClass}>Müəllim</span><Select aria-label="Müəllim fəaliyyəti müəllimi" value={filters.teacher} onChange={(event) => change('teacher', event.target.value)} className={inputClass}><option value="">Bütün müəllimlər</option>{[...new Set([...knownTeachers, filters.teacher].filter(Boolean))].map((teacher) => <option key={teacher} value={teacher}>{teacher}</option>)}</Select></label>
        <label><span className={labelClass}>Fənn</span><Select aria-label="Müəllim fəaliyyəti fənni" value={filters.subject} onChange={(event) => change('subject', event.target.value)} className={inputClass}><option value="">Bütün fənlər</option>{[...new Set([...subjects, filters.subject].filter(Boolean))].map((subject) => <option key={subject} value={subject}>{subject}</option>)}</Select></label>
        <label><span className={labelClass}>Başlanğıc tarixi</span><DateField aria-label="Müəllim fəaliyyəti başlanğıc tarixi" value={filters.dateFrom} onChange={(value) => change('dateFrom', value)} max={filters.dateTo || undefined} className={inputClass} /></label>
        <label><span className={labelClass}>Son tarix</span><DateField aria-label="Müəllim fəaliyyəti bitmə tarixi" value={filters.dateTo} onChange={(value) => change('dateTo', value)} min={filters.dateFrom || undefined} className={inputClass} /></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3"><p className="flex min-w-0 items-start gap-1.5 text-xs leading-relaxed text-slate-600"><Filter className="mt-0.5 h-3.5 w-3.5 shrink-0" />{invalidRange ? 'Tarix aralığını düzəldin' : loading ? 'Seçilmiş filtrlər tətbiq olunur...' : scopeLabel || 'Filtrlər avtomatik tətbiq olunur'}</p>{isFiltered && <button type="button" onClick={() => setFilters(blankFilters())} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-hover hover:bg-slate-50 hover:text-brand"><X className="h-3.5 w-3.5" />Filtrləri təmizlə</button>}</div>
    </section>
    {(error || optionsError || invalidRange) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{invalidRange ? 'Başlanğıc tarixi son tarixdən sonra ola bilməz.' : error || optionsError}</div>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Seçilmiş filtrlər üzrə göstəricilər">
      <WorkspaceMetric label="Aktiv müəllimlər" icon={Users} value={data ? count(data.teacherSummary.length) : '—'} loading={loading} hint={data ? `${count(data.kafedraSummary.length)} kafedra · seçilmiş filtrlər üzrə` : 'Seçilmiş filtrlər üzrə'} />
      <WorkspaceMetric label="Jurnal intizamı" icon={BookOpenCheck} tone={totals.held && (journalRate(totals.held, totals.filled) ?? 100) < 95 ? 'amber' : 'emerald'} value={data && totals.held ? `${journalRate(totals.held, totals.filled)}%` : '—'} loading={loading} hint={data ? (totals.held ? `${count(totals.held - totals.filled)} yazılmamış dərs · ${count(totals.held)} keçirilmiş dərsdən` : 'Keçirilmiş dərs yoxdur') : undefined} />
      <WorkspaceMetric label="Qiymətləndirmələr" icon={CheckCheck} value={data ? count(data.totals.gradings) : '—'} loading={loading} hint={totals.average === null ? 'Kursantlara yazılmış qiymətlər' : `dərs qiymətlərinin ortası ${totals.average.toFixed(1)}`} />
      <WorkspaceMetric label="Təhvil sorğuları" icon={ArrowDownLeft} value={data ? count(data.totals.handovers) : '—'} loading={loading} hint="Dərsin başqa müəllimə verilməsi" />
    </div>
    {data && !loading && !invalidRange && data.kafedraSummary.length > 0 && <KafedraTable rows={data.kafedraSummary} selected={kafedra} onSelect={setKafedra} />}
    <section className={surface} aria-busy={loading} aria-label="Müəllimlər üzrə xülasə" data-testid="teacher-summary">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Müəllimlər üzrə xülasə <span className="ml-1.5 text-xs font-normal text-meta">{data ? `${count(summaries.length)} müəllim` : ''}</span></h3>
          <p className="mt-1 text-xs text-slate-600">Müəllimin kartını açmaq üçün adını seçin. Jurnal: keçirilmiş dərslərdən jurnalı yazılanların payı.</p>
          {kafedra && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-brand-muted bg-brand-soft py-1 pl-3 pr-1.5 text-xs font-semibold text-brand" data-testid="teacher-kafedra-filter">
              Kafedra: {kafedraLabel(kafedra)}
              <button type="button" aria-label="Kafedra seçimini təmizlə" onClick={() => setKafedra('')} className="rounded-full p-0.5 hover:bg-brand-muted"><X className="h-3.5 w-3.5" /></button>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2"><label className="relative block"><span className="sr-only">Müəllimlərdə axtarış</span><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className={`${inputClass} w-full pl-9 sm:w-60`} value={teacherQuery} onChange={(event) => setTeacherQuery(event.target.value)} placeholder="Müəllim, kafedra və ya fənn..." /></label><ExportMenu label={exporting ? 'Hazırlanır...' : 'İxrac: xülasə'} disabled={!canExport || !summaries.length} onExport={(format) => void exportView('summary', format)} /></div>
      </div>
      {!summaries.length || loading || invalidRange ? <WorkspaceEmpty loading={loading} icon={Users} title={error ? 'Məlumatlar yüklənmədi' : invalidRange ? 'Tarix aralığını düzəldin' : 'Müəllim tapılmadı'} description={!error && !invalidRange ? 'Axtarışı və ya yuxarıdakı filtrləri dəyişin.' : undefined} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1200px] text-sm">
            <thead className="border-b border-slate-300 bg-slate-100">
              <tr>
                {summaryHeader('Müəllim', 'teacher')}
                {summaryHeader('Cədvəldəki dərslər', 'lessonCount', true)}
                {summaryHeader('Jurnal', 'rate')}
                {summaryHeader('Yazılmayıb', 'unfilled', true)}
                {summaryHeader('Qiymətləndirmələr', 'gradeCount', true)}
                {summaryHeader('Orta qiymət', 'gradeAverage', true)}
                {summaryHeader('Təhvil', 'handoverCount', true)}
                <th className={th}>Fənlər</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {summaryPage.pageRows.map((teacher) => {
                const chosen = Boolean(selected && teacherKey(selected) === teacherKey(teacher));
                const unfilled = teacher.heldLessons - teacher.filledLessons;
                return (
                  <tr key={teacherKey(teacher)} onClick={() => setCard(teacher)} className={chosen ? 'cursor-pointer bg-brand-muted' : 'cursor-pointer hover:bg-slate-50'}>
                    <td className={`${cell} ${chosen ? 'shadow-[inset_3px_0_0_var(--color-brand)]' : ''}`}>
                      <button type="button" onClick={(event) => { event.stopPropagation(); setCard(teacher); }} aria-label={`${teacher.teacher}: müəllimin kartı`} className="group flex items-center gap-2.5 text-left">
                        <InitialsAvatar name={teacher.teacher} />
                        <span className="min-w-0">
                          <span className="block font-semibold text-brand-hover group-hover:text-brand group-hover:underline">{teacher.teacher}</span>
                          <span className="mt-0.5 block max-w-[16rem] truncate text-[11px] text-meta">{[teacher.kafedra ? kafedraLabel(teacher.kafedra) : '', teacher.username].filter(Boolean).join(' · ') || NO_KAFEDRA}</span>
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-brand" />
                      </button>
                    </td>
                    <td className={`${cell} text-right font-semibold tabular-nums text-slate-800`}>{count(teacher.lessonCount)}</td>
                    <td className={cell}><JournalRate held={teacher.heldLessons} filled={teacher.filledLessons} /></td>
                    <td className={`${cell} text-right font-semibold tabular-nums ${unfilled ? 'text-slate-900' : 'text-meta'}`}>{teacher.heldLessons ? count(unfilled) : '—'}</td>
                    <td className={`${cell} text-right font-semibold tabular-nums text-slate-800`}>{count(teacher.gradeCount)}</td>
                    <td className={`${cell} text-right`}><GradeAverage average={teacher.gradeAverage} course={teacher.courseAverage} /></td>
                    <td className={`${cell} text-right tabular-nums`}>{count(teacher.handoverCount)}</td>
                    <td className={`${cell} min-w-[15rem]`}><Subjects subjects={teacher.subjects} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <PaginationBar {...summaryPage} onPageChange={summaryPage.setPage} label="Müəllim xülasəsinin səhifələri" />
    </section>
    <section ref={detailsRef} tabIndex={-1} className={`${surface} scroll-mt-4`} aria-label="Fəaliyyət qeydləri" aria-busy={loading || recordsLoading}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4"><div><h3 className="text-sm font-bold text-slate-900">{selected ? selected.teacher : 'Fəaliyyət qeydləri'}</h3><p className="mt-1 text-xs text-slate-600">{selected ? 'Seçilmiş müəllimin qeydləri' : 'Seçilmiş filtrlər üzrə bütün müəllimlər'}{records && <> · {count(records.total)} qeyd</>}</p></div><div className="flex items-center gap-2">{selected && <button type="button" onClick={() => { setSelected(null); setDetailQuery(''); }} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-hover hover:bg-slate-50 hover:text-brand"><X className="h-3.5 w-3.5" />Bütün müəllimlər</button>}<ExportMenu label={exporting ? 'Hazırlanır...' : 'İxrac: qeydlər'} disabled={!canExport || !records?.total} onExport={(format) => void exportView('details', format)} /></div></div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3"><div role="group" aria-label="Fəaliyyət görünüşü" className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">{VIEWS.map(({ key, label, icon: Icon }) => <button key={key} type="button" aria-pressed={view === key} onClick={() => { setView(key); setDetailQuery(''); setDetailSort({ key: 'date', dir: 'desc' }); }} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${view === key ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'}`}><Icon className="h-3.5 w-3.5" />{label}<span className={`ml-0.5 text-[10px] ${view === key ? 'text-slate-200' : 'text-meta'}`}>{records ? count(records.counts[key]) : '—'}</span></button>)}</div><label className="relative block w-full sm:w-64"><span className="sr-only">Fəaliyyət qeydlərində axtarış</span><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className={`${inputClass} pl-9`} value={detailQuery} onChange={(event) => setDetailQuery(event.target.value)} placeholder={view === 'grades' ? 'Kursant, fənn, müəllim...' : 'Müəllim, fənn, taqım...'} /></label></div>
      <div className="max-h-[560px] overflow-auto"><table className="w-full min-w-[800px] text-sm"><thead className="sticky top-0 z-10 border-b border-slate-300 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]"><tr>{detailHeader('Müəllim', 'teacher')}{detailHeader('Fənn', 'subject')}{view === 'grades' && detailHeader('Kursant', 'student')}{view === 'handovers' && detailHeader('Qəbul edən', 'target')}{detailHeader('Kurs / taqım', 'courseTeam')}{detailHeader('Tarix', 'date')}{view === 'grades' ? detailHeader('Qiymət', 'grade', true) : view === 'lessons' ? <><th className={th}>Saat / otaq</th><th className={th}>Jurnal</th></> : <><th className={th}>Status</th><th className={th}>Mesaj</th></>}</tr></thead><tbody className={`divide-y divide-slate-200 transition-opacity duration-200 ${recordsLoading && details.length ? 'opacity-50' : ''}`}>{loading || !details.length || invalidRange ? <tr><td colSpan={detailColumns}><WorkspaceEmpty loading={loading || (recordsLoading && !details.length)} icon={BookOpen} title={error || recordsError ? 'Məlumatlar yüklənmədi' : invalidRange ? 'Tarix aralığını düzəldin' : 'Bu seçim üzrə qeyd yoxdur'} description={!error && !invalidRange ? 'Başqa görünüş seçin və ya axtarış filtrlərini dəyişin.' : undefined} /></td></tr> : detailPage.pageRows.map((row) => <tr key={row.id} className="hover:bg-slate-200"><td className={`${cell} font-medium text-slate-800`}>{row.teacher}</td><td className={`${cell} max-w-[280px]`}>{row.subject}</td>{view === 'grades' && <td className={`${cell} font-medium text-slate-800`}>{row.student}</td>}{view === 'handovers' && <td className={cell}>{row.target}</td>}<td className={`${cell} whitespace-nowrap tabular-nums`}>{row.courseTeam}</td><td className={`${cell} whitespace-nowrap tabular-nums`}>{row.date ? formatDate(row.date) : '—'}</td>{view === 'grades' ? <td className={`${cell} text-right`}><span className={`inline-flex min-w-8 justify-center rounded-md border px-2 py-1 text-xs font-semibold ${gradeChip(Number(row.grade))}`}>{row.grade}</span></td> : view === 'lessons' ? <><td className={`${cell} whitespace-nowrap`}><span className="block tabular-nums">{row.time || '—'}</span>{row.room && <span className="mt-1 block text-[11px] text-meta">Otaq {row.room}</span>}</td><td className={cell}>{JOURNAL_CHIP[row.journal || ''] ? <span className={`inline-flex whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${JOURNAL_CHIP[row.journal || '']}`}>{row.journal}</span> : <span className="text-meta">—</span>}</td></> : <><td className={cell}><span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-1 text-[10px] font-semibold ${STATUS[row.status || '']?.className || 'border-slate-300 bg-slate-100 text-slate-700'}`}>{STATUS[row.status || '']?.label || row.status || '—'}</span></td><td className={`${cell} min-w-48 max-w-sm whitespace-normal break-words`}>{row.message || '—'}</td></>}</tr>)}</tbody></table></div>
      <PaginationBar {...detailPage} onPageChange={detailPage.setPage} label="Fəaliyyət qeydlərinin səhifələri" />
      <div className="border-t border-slate-200 px-4 py-2.5 text-[11px] text-slate-600">{exporting ? 'Fayl hazırlanır...' : 'İxrac seçilmiş görünüşdəki bütün uyğun qeydləri əhatə edir.'}</div>
    </section>
    <TeacherCard
      teacher={card}
      lessons={cardLessons}
      onClose={() => setCard(null)}
      onOpenSchedule={onOpenSchedule && ((name) => { setCard(null); onOpenSchedule(name); })}
      onOpenJournal={onOpenJournal && ((lesson) => { setCard(null); onOpenJournal(lesson); })}
      onShowRecords={() => { const teacher = card; setCard(null); if (teacher) openTeacher(teacher); }}
    />
  </div>;
}
