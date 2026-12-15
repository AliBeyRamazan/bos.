import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, RefreshCw, Search, UsersRound } from 'lucide-react';
import { apiFetch, buildApiUrl, getAuthHeaders, readApiError } from '@/app/lib/api';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { Select } from '@/app/components/ui/select';
import type { ScoreboardResponse, ScoreboardRow } from '@/app/lib/exams-api';
import { ordinal } from '@backend/services/ordinals';
import { gradeTone } from '@/app/components/extract-shared';

type LessonGroup = Pick<ScheduleEntry, 'course' | 'team' | 'subject'>;
type ViewFilter = 'all' | 'attention' | 'admitted';

const groupKey = (group: LessonGroup) => `${group.course}:${group.team}:${group.subject}`;
const groupLabel = (group: LessonGroup) => `${ordinal(group.course)} kurs · ${ordinal(group.team)} taqım · ${group.subject}`;
const scoreWidth = (score: number, max: number) => `${Math.max(0, Math.min(100, max ? (score / max) * 100 : 0))}%`;
// On a short screen (a zoomed-in laptop) the four figures make one low row, so the cadets show sooner.
const summaryCard = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm [@media(max-height:700px)]:px-3 [@media(max-height:700px)]:py-2';
const summaryValue = 'mt-2 text-2xl font-bold text-slate-900 [@media(max-height:700px)]:mt-0.5 [@media(max-height:700px)]:text-xl';

export function TeacherAdmission({ schedule, scheduleStatus = 'ready', onReloadSchedule, currentUser, onOpenJournal }: {
  schedule: ScheduleEntry[];
  scheduleStatus?: 'loading' | 'ready' | 'error';
  onReloadSchedule?: () => void;
  currentUser: { role?: string; name?: string; surname?: string; assignedCourses?: Array<{ course: number; team: number }> };
  onOpenJournal?: (target: { course: string; team: string; subject: string; studentId: number }) => void;
}) {
  const [selectedGroupKey, setSelectedGroupKey] = useState('');
  const [rows, setRows] = useState<ScoreboardRow[]>([]);
  const [rules, setRules] = useState<ScoreboardResponse['rules'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [viewFilter, setViewFilter] = useState<ViewFilter>('all');
  const [expandedStudentId, setExpandedStudentId] = useState<number | null>(null);

  const groups = useMemo(() => {
    const assignments = currentUser.assignedCourses || [];
    const assigned = assignments.length
      ? schedule.filter((lesson) => assignments.some((item) => Number(item.course) === Number(lesson.course) && (!Number(item.team) || Number(item.team) === Number(lesson.team))))
      : schedule;
    return [...new Map(assigned.map((lesson) => [groupKey(lesson), lesson])).values()]
      .sort((a, b) => Number(a.course) - Number(b.course) || Number(a.team) - Number(b.team) || a.subject.localeCompare(b.subject, 'az'));
  }, [schedule, currentUser]);
  const activeGroup = groups.find((group) => groupKey(group) === selectedGroupKey) || groups[0];
  const activeGroupKey = activeGroup ? groupKey(activeGroup) : '';
  const activeCourse = activeGroup ? String(activeGroup.course) : '';
  const activeTeam = activeGroup ? String(activeGroup.team) : '';
  const activeSubject = activeGroup?.subject || '';

  useEffect(() => {
    let cancelled = false;
    setRows([]);
    setRules(null);
    setError('');
    setExpandedStudentId(null);
    if (!activeCourse) {
      setLoading(false);
      return () => { cancelled = true; };
    }

    setLoading(true);
    const queryParams = new URLSearchParams({ course: activeCourse, team: activeTeam, subject: activeSubject });
    void apiFetch(buildApiUrl(`/exams/teacher-scoreboard?${queryParams}`), { headers: getAuthHeaders(false) })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readApiError(response, 'Giriş balları yüklənmədi'));
        return response.json() as Promise<ScoreboardResponse>;
      })
      .then((data) => {
        if (cancelled) return;
        setRows(Array.isArray(data.rows) ? data.rows : []);
        setRules(data.rules);
      })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Giriş balları yüklənmədi'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeCourse, activeTeam, activeSubject, refreshVersion]);

  const admittedCount = rows.filter((row) => row.admitted).length;
  const attentionCount = rows.length - admittedCount;
  const averageScore = rows.length
    ? Math.round((rows.reduce((total, row) => total + row.preExamTotal, 0) / rows.length) * 10) / 10
    : null;
  const summaryUnavailable = loading || Boolean(error);
  // The scale comes from the server (50 today), so a changed exam scheme shows correctly.
  const preExamMax = rules?.preExamMax ?? 50;
  const visibleRows = useMemo(() => {
    const search = query.trim().toLocaleLowerCase('az');
    return rows
      .filter((row) => !search || `${row.studentName} ${row.studentNumber}`.toLocaleLowerCase('az').includes(search))
      .filter((row) => viewFilter === 'all' || (viewFilter === 'admitted' ? row.admitted : !row.admitted))
      .sort((a, b) => Number(a.admitted) - Number(b.admitted) || a.studentName.localeCompare(b.studentName, 'az'));
  }, [rows, query, viewFilter]);

  return <section className="space-y-4 pb-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Giriş balları</h2>
        <p className="mt-1 text-sm text-slate-600">Kursantların imtahana buraxılış vəziyyəti və topladığı bal.</p>
      </div>
      <button type="button" onClick={() => (activeGroup ? setRefreshVersion((version) => version + 1) : onReloadSchedule?.())} disabled={activeGroup ? loading : scheduleStatus === 'loading'} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 shadow-sm hover:border-slate-400 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-live' : ''}`} /> Yenilə
      </button>
    </header>

    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <label htmlFor="admission-group" className="mb-2 block text-xs font-bold uppercase tracking-wide text-slate-800">Dərs seçin</label>
      <Select id="admission-group" value={activeGroupKey} onChange={(event) => { setSelectedGroupKey(event.target.value); setQuery(''); setViewFilter('all'); }} disabled={!groups.length} className="max-w-2xl rounded-lg border-input bg-white px-3 py-2.5 font-semibold text-slate-900">
        {groups.map((group) => <option key={groupKey(group)} value={groupKey(group)}>{groupLabel(group)}</option>)}
      </Select>
      {activeGroup && <p className="mt-2 text-xs text-slate-600">Aşağıdakı nəticələr yalnız seçilmiş dərsə aiddir.{rules ? ` Buraxılış üçün ən azı ${rules.admissionMinScore} bal və ${rules.admissionMinGrades} qiymət tələb olunur.` : ''}</p>}
    </div>

    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div className={summaryCard}><div className="flex items-center gap-2 text-xs font-semibold text-slate-700"><UsersRound className="h-4 w-4" /> Kursant</div><p className={summaryValue}>{summaryUnavailable ? '—' : rows.length}</p></div>
      <div className={summaryCard}><div className="flex items-center gap-2 text-xs font-semibold text-slate-700"><CheckCircle2 className="h-4 w-4 text-success" /> Buraxılıb</div><p className={summaryValue}>{summaryUnavailable ? '—' : admittedCount}</p></div>
      <div className={summaryCard}><div className="flex items-center gap-2 text-xs font-semibold text-slate-700"><AlertCircle className="h-4 w-4 text-warning" /> Diqqət tələb edir</div><p className={summaryValue}>{summaryUnavailable ? '—' : attentionCount}</p></div>
      <div className={summaryCard}><p className="text-xs font-semibold text-slate-700">Orta giriş balı</p><p className={summaryValue}>{summaryUnavailable || averageScore === null ? '—' : averageScore}<span className="ml-1 text-sm font-medium text-meta">/ {preExamMax}</span></p></div>
    </div>

    {error && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error}</div>}

    {/* overflow-clip rounds the corners without making a scroll box, so the header can stick to the page. */}
    <div className="overflow-clip rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Buraxılış statusuna görə filtr">
          {([
            ['all', 'Hamısı', rows.length],
            ['attention', 'Diqqət tələb edir', attentionCount],
            ['admitted', 'Buraxılıb', admittedCount],
          ] as const).map(([value, label, count]) => <button key={value} type="button" aria-pressed={viewFilter === value} onClick={() => setViewFilter(value)} className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${viewFilter === value ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'}`}>{label} <span className={viewFilter === value ? 'text-slate-200' : 'text-meta'}>{summaryUnavailable ? '—' : count}</span></button>)}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Kursant axtar" aria-label="Kursant axtar" className="w-full rounded-lg border border-input bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-hidden placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring" />
        </div>
      </div>

      {/* The page is the only thing that scrolls up and down: a list scrolling inside the scrolling
          page held the mouse wheel and kept the last cadets out of reach. Where the table is wider
          than the screen it scrolls sideways; where it fits, its header stays at the top. */}
      <div className="overflow-x-auto min-[900px]:overflow-x-visible"><table className="w-full min-w-212.5 text-sm">
        <thead className="text-left text-xs font-semibold text-slate-700"><tr>
          <th className="sticky top-0 z-10 border-b border-slate-300 bg-slate-100 px-4 py-3">Kursant</th><th className="sticky top-0 z-10 border-b border-slate-300 bg-slate-100 px-4 py-3">Orta qiymət</th><th className="sticky top-0 z-10 border-b border-slate-300 bg-slate-100 px-4 py-3">Aralıq imtahanlar</th><th className="sticky top-0 z-10 w-52.5 border-b border-slate-300 bg-slate-100 px-4 py-3">Giriş balı <span className="font-normal text-meta">/ {preExamMax}</span></th><th className="sticky top-0 z-10 border-b border-slate-300 bg-slate-100 px-4 py-3">Buraxılış</th><th className="sticky top-0 z-10 w-14 border-b border-slate-300 bg-slate-100 px-4 py-3"><span className="sr-only">Ətraflı</span></th>
        </tr></thead>
        <tbody>
          {loading && <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-600">Giriş balları yüklənir...</td></tr>}
          {!loading && !visibleRows.length && <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-600">{error ? 'Məlumatları yenidən yükləmək üçün «Yenilə» düyməsini basın.' : !groups.length ? (scheduleStatus === 'loading' ? 'Dərs cədvəli yüklənir...' : scheduleStatus === 'error' ? 'Dərs cədvəli yüklənmədi. «Yenilə» düyməsini basın.' : 'Təyin edilmiş dərs tapılmadı.') : !rows.length ? 'Bu dərs üzrə nəticə yoxdur.' : 'Axtarışa uyğun kursant tapılmadı.'}</td></tr>}
          {!loading && visibleRows.map((row) => {
            const expanded = expandedStudentId === row.studentId;
            return [
              <tr key={`${row.studentId}-main`} className={`border-t border-slate-200 transition-colors hover:bg-slate-200 ${expanded ? 'bg-slate-50' : ''}`}>
                <td className="px-4 py-3.5"><button type="button" onClick={() => setExpandedStudentId(expanded ? null : row.studentId)} aria-expanded={expanded} className="text-left font-semibold text-slate-900 hover:text-brand hover:underline">{row.studentName}</button><span className="mt-0.5 block text-xs text-meta">{row.gradeCount} qiymət{row.studentNumber ? ` · № ${row.studentNumber}` : ''}</span></td>
                <td className={`px-4 py-3.5 font-semibold tabular-nums ${row.average === null ? 'text-slate-900' : gradeTone(row.average)}`}>{row.average ?? '—'} <span className="text-xs font-normal text-meta">/ 10</span></td>
                <td className="px-4 py-3.5"><div className="flex flex-wrap gap-1.5">{row.midtermScores.length ? row.midtermScores.map((score, index) => <span key={index} className="rounded-md border border-brand-muted bg-brand-soft px-2 py-1 text-xs text-brand" title={`${ordinal(index + 1)} aralıq imtahan`}><span className="mr-1">{ordinal(index + 1)} aralıq:</span><b>{score ?? '—'}</b></span>) : <span className="text-xs text-meta">Hələ yoxdur</span>}</div></td>
                <td className="px-4 py-3.5"><div className="flex items-baseline gap-1"><span className="text-base font-bold tabular-nums text-slate-900">{row.preExamTotal}</span><span className="text-xs text-meta">/ {row.preExamMax}</span></div><div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true"><div className={`h-full rounded-full ${row.admitted ? 'bg-brand' : 'bg-warning'}`} style={{ width: scoreWidth(row.preExamTotal, row.preExamMax) }} /></div></td>
                <td className="px-4 py-3.5"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${row.admitted ? 'border border-success-border bg-success-soft text-success-strong' : 'border border-warning-border bg-warning-soft text-warning-strong'}`}>{row.admitted ? <CheckCircle2 className="h-3.5 w-3.5 text-success" /> : <AlertCircle className="h-3.5 w-3.5 text-warning" />}{row.admitted ? 'Buraxılıb' : 'Diqqət tələb edir'}</span></td>
                <td className="px-4 py-3.5"><button type="button" onClick={() => setExpandedStudentId(expanded ? null : row.studentId)} aria-label={`${row.studentName}: balın tərkibi`} aria-expanded={expanded} className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} /></button></td>
              </tr>,
              expanded && <tr key={`${row.studentId}-detail`} className="border-t border-slate-200 bg-slate-50"><td colSpan={6} className="px-4 py-4"><div className="grid gap-4 md:grid-cols-[1fr_1fr_1fr_1.5fr]">
                <div><p className="text-xs text-slate-700">Dərs qiymətləri</p><p className="mt-1 font-semibold text-slate-900">{row.activityScore} <span className="text-xs font-normal text-meta">/ {row.activityMax} bal</span></p></div>
                <div><p className="text-xs text-slate-700">Sərbəst işlər</p><p className="mt-1 font-semibold text-slate-900">{row.freeWorkScore} <span className="text-xs font-normal text-meta">bal</span></p></div>
                <div><p className="text-xs text-slate-700">Aralıq imtahanlar</p><p className="mt-1 font-semibold text-slate-900">{row.midtermTotal} <span className="text-xs font-normal text-meta">bal</span></p></div>
                <div className={`rounded-lg px-3 py-2 text-xs ${row.admitted ? 'border border-success-border bg-success-soft text-success-strong' : 'border border-warning-border bg-warning-soft text-warning-strong'}`}>
                  {row.admitted ? 'İmtahana buraxılış şərtləri yerinə yetirilib.' : row.admissionIssues.length ? row.admissionIssues.join(' · ') : 'Buraxılış şərtləri hələ yerinə yetirilməyib.'}
                  {rules && <span className="mt-1 block text-slate-700">Minimum: {rules.admissionMinScore} bal və {rules.admissionMinGrades} qiymət</span>}
                  {!row.admitted && activeGroup && onOpenJournal && <button type="button" onClick={() => onOpenJournal({ course: activeGroup.course, team: activeGroup.team, subject: activeGroup.subject, studentId: row.studentId })} className="mt-2 block rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-hover active:bg-brand-deep">Jurnalda aç</button>}
                </div>
              </div></td></tr>,
            ];
          })}
        </tbody>
      </table></div>
      {!loading && rows.length > 0 && <div className="border-t border-slate-200 px-4 py-2.5 text-xs text-meta">Göstərilir: {visibleRows.length} / {rows.length} kursant</div>}
    </div>
  </section>;
}
