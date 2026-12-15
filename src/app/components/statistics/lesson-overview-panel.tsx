// "Dərslərin icmalı": the lessons held so far and whether their journals are written, filtered by
// course, platoon, teacher, dates and status. A lesson opens in the read-only journal.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpenCheck, CalendarCheck2, CircleCheck, CircleDashed, Download, FileText, RefreshCw, Search, Users } from 'lucide-react';
import { fetchLessonOverview, type LessonOverviewResponse } from '@/app/lib/statistics-api';
import { bakuToday, weekdayOf } from '@/app/lib/academy-time';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { LESSON_KIND_LABELS, normalizeLessonKind } from '@backend/services/lessonKinds';
import { Select } from '@/app/components/ui/select';
import { ItTag, platoonOptions, useItPlatoons, usePlatoonGroups } from '@/app/components/platoon-picker';
import { DateField } from '@/app/components/ui/date-field';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { WorkspaceEmpty, WorkspaceMetric, WorkspaceNotice, workButton, workInput } from '@/app/components/workspace-ui';
import { toast } from 'sonner';
import { exportTableAsExcel, exportTableAsPdf, type ExportTable } from '@/app/lib/table-export';
import { ExportableExtractTable, type GradeExtractRow } from '@/app/components/statistics/extract-table';

type Lesson = LessonOverviewResponse['recentLessons'][number];
type Status = 'all' | 'filled' | 'unfilled';
export type OverviewLesson = { course: number; team: number; subject: string; lecture: boolean; date: string };

const fold = (value: string) => value.toLocaleLowerCase('az').replace(/ı/g, 'i');
const kindLabel = (kind: string | null | undefined) => {
  const normalized = normalizeLessonKind(kind);
  return normalized ? LESSON_KIND_LABELS[normalized] : '';
};

// A bar segment with its top corners rounded, standing on the baseline.
function topRounded(x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height);
  return `M${x},${y + height} V${y + r} Q${x},${y} ${x + r},${y} H${x + width - r} Q${x + width},${y} ${x + width},${y + r} V${y + height} Z`;
}

// The two weeks up to the chosen end day: per day, the lessons whose journal is written (blue) and
// not written (amber), stacked with a gap; a tooltip per day and the same figures as a hidden table.
function DailyChart({ lessons, end }: { lessons: Array<{ date: string; filled?: boolean }>; end: string }) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at the box's own width in pixels, so the labels keep their size on any screen.
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(720);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setBoxWidth(Math.max(320, Math.round(box.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const days = useMemo(() => {
    const [year, month, day] = end.split('-').map(Number);
    const list = Array.from({ length: 14 }, (_, index) => ({
      date: new Date(Date.UTC(year, month - 1, day - 13 + index)).toISOString().slice(0, 10),
      written: 0,
      unwritten: 0,
    }));
    const byDate = new Map(list.map((entry) => [entry.date, entry]));
    for (const lesson of lessons) {
      const entry = byDate.get(lesson.date);
      if (!entry) continue;
      if (lesson.filled) entry.written += 1;
      else entry.unwritten += 1;
    }
    return list;
  }, [lessons, end]);
  const max = Math.max(1, ...days.map((entry) => entry.written + entry.unwritten));
  const top = Math.ceil(max / 10) * 10 || 10;
  const width = boxWidth;
  const height = 180;
  const pad = { left: 34, right: 8, top: 10, bottom: 26 };
  const slot = (width - pad.left - pad.right) / days.length;
  const barWidth = Math.min(36, slot * 0.6);
  const y = (value: number) => pad.top + (1 - value / top) * (height - pad.top - pad.bottom);
  const hovered = hover === null ? null : days[hover];
  return (
    <section className="work-surface p-4 sm:p-5" data-testid="lessons-by-day">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Son iki həftə</h3>
          <p className="mt-0.5 text-xs text-slate-600">{formatDate(days[0].date)} – {formatDate(days[days.length - 1].date)}: günlər üzrə keçirilən dərslər</p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-700">
          <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-ramp-3" />Yazılıb</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-warning" />Yazılmayıb</span>
        </div>
      </div>
      <div ref={boxRef} className="relative mt-3">
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block max-w-full" role="img" aria-label="Son iki həftədə günlər üzrə yazılmış və yazılmamış dərslər" onMouseLeave={() => setHover(null)}>
          {[0, top / 2, top].map((value) => (
            <g key={value}>
              <line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} className="stroke-slate-200" strokeWidth={1} />
              <text x={pad.left - 6} y={y(value) + 3} textAnchor="end" className="fill-meta text-[10px] tabular-nums">{value}</text>
            </g>
          ))}
          {days.map((entry, index) => {
            const x = pad.left + index * slot + (slot - barWidth) / 2;
            const total = entry.written + entry.unwritten;
            const writtenTop = y(entry.written);
            const allTop = y(total);
            // A 2px surface gap between the two segments when both are there.
            const gap = entry.written && entry.unwritten ? 2 : 0;
            return (
              <g key={entry.date} onMouseEnter={() => setHover(index)}>
                <rect x={pad.left + index * slot} y={pad.top} width={slot} height={height - pad.top - pad.bottom} fill="transparent" />
                {/* The bar grows out of the baseline when the chart appears, the days one after another. */}
                <g className="grow-y-svg" style={{ animationDelay: `${index * 30}ms` }}>
                  {entry.written > 0 && <path d={entry.unwritten ? `M${x},${y(0)} V${writtenTop} H${x + barWidth} V${y(0)} Z` : topRounded(x, writtenTop, barWidth, y(0) - writtenTop, 4)} className="fill-ramp-3" />}
                  {entry.unwritten > 0 && <path d={topRounded(x, allTop, barWidth, Math.max(1.5, writtenTop - allTop - gap), 4)} className="fill-warning" />}
                </g>
                {/* Narrow boxes label every other day, always the last one. */}
                {(slot >= 38 || index % 2 === (days.length - 1) % 2) && (
                  <text x={x + barWidth / 2} y={height - 8} textAnchor="middle" className={`text-[10px] tabular-nums ${total ? 'fill-slate-600' : 'fill-slate-400'}`}>{formatDate(entry.date).slice(0, 5)}</text>
                )}
                {hover === index && <rect x={pad.left + index * slot + 1} y={pad.top} width={slot - 2} height={height - pad.top - pad.bottom} className="fill-slate-900/[0.04]" />}
              </g>
            );
          })}
        </svg>
        {hovered && hover !== null && (
          <div
            className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
            style={{ left: `${((pad.left + (hover + 0.5) * slot) / width) * 100}%` }}
          >
            <p className="font-semibold text-slate-900">{formatDate(hovered.date)}, {weekdayOf(hovered.date, 'lower')}</p>
            {hovered.written + hovered.unwritten ? (
              <p className="mt-0.5 text-slate-700">{hovered.written + hovered.unwritten} dərs · yazılıb {hovered.written} · yazılmayıb {hovered.unwritten}</p>
            ) : <p className="mt-0.5 text-meta">Dərs olmayıb</p>}
          </div>
        )}
        <div className="sr-only"><table>
          <caption>Günlər üzrə dərslər</caption>
          <thead><tr><th>Tarix</th><th>Yazılıb</th><th>Yazılmayıb</th></tr></thead>
          <tbody>{days.map((entry) => <tr key={entry.date}><td>{formatDate(entry.date)}</td><td>{entry.written}</td><td>{entry.unwritten}</td></tr>)}</tbody>
        </table></div>
      </div>
    </section>
  );
}

export function LessonOverviewPanel({ viewerRole, onOpenLesson }: {
  viewerRole: 'admin' | 'teacher' | 'inspector';
  // Opens a lesson in the read-only journal ("Jurnala baxış").
  onOpenLesson?: (lesson: OverviewLesson) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<LessonOverviewResponse | null>(null);
  const [course, setCourse] = useState('');
  const [team, setTeam] = useState('');
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<Status>('all');

  const load = async () => {
    try {
      setLoading(true);
      setError('');
      setData(await fetchLessonOverview());
    } catch (loadError) {
      setData(null);
      setError(loadError instanceof Error ? loadError.message : 'Dərs icmalı yüklənmədi');
    } finally {
      setLoading(false);
    }
  };
  // Loaded each time the tab is opened.
  useEffect(() => {
    void load();
  }, []);

  // Only lessons held up to today: the lessons still to come have nothing to write yet.
  const today = bakuToday();
  const held = useMemo(
    () => (data?.recentLessons || [])
      // A lesson before the journal's first day (filled: null) was written on paper: not counted.
      .filter((lesson): lesson is Lesson & { date: string; course: number; team: number; filled?: boolean } => Boolean(lesson.date) && String(lesson.date) <= today && lesson.course !== null && lesson.team !== null && lesson.filled !== null)
      .sort((left, right) => right.date.localeCompare(left.date) || String(left.startTime || '').localeCompare(String(right.startTime || '')) || left.course - right.course || left.team - right.team),
    [data, today],
  );
  const courseOptions = useMemo(() => [...new Set(held.map((lesson) => lesson.course))].sort((left, right) => left - right), [held]);
  const teamOptions = useMemo(() => [...new Set(held.filter((lesson) => String(lesson.course) === course).map((lesson) => lesson.team))].sort((left, right) => left - right), [held, course]);
  const platoonGroups = usePlatoonGroups(course, teamOptions);
  const itPlatoons = useItPlatoons();
  const scoped = useMemo(() => {
    const needle = fold(query.trim());
    return held.filter((lesson) => (!course || String(lesson.course) === course)
      && (!team || String(lesson.team) === team)
      && (!from || lesson.date >= from)
      && (!to || lesson.date <= to)
      && (!needle || fold(`${lesson.teacher} ${lesson.subject}`).includes(needle)));
  }, [held, course, team, query, from, to]);
  const written = scoped.filter((lesson) => lesson.filled).length;
  const visible = status === 'all' ? scoped : scoped.filter((lesson) => Boolean(lesson.filled) === (status === 'filled'));
  const pagination = usePagination(visible, 25, `${course}|${team}|${query}|${from}|${to}|${status}`);
  // Co-teachers are written "A / B": each person counts once.
  const teachers = new Set(scoped.flatMap((lesson) => lesson.teacher.split('/').map((name) => name.trim()).filter(Boolean))).size;
  // Rounded down to a tenth, so a few unwritten lessons never read as 100%.
  const percent = scoped.length ? Math.floor((written / scoped.length) * 1000) / 10 : 0;

  // The scope of the exports, as the files name it.
  const scopeLabel = [
    course ? `${ordinal(Number(course))} kurs` : viewerRole === 'inspector' ? 'Təyin olunmuş kurslar' : 'Bütün kurslar',
    team ? `${ordinal(Number(team))} taqım` : '',
    from || to ? `${from ? formatDate(from) : 'ilk dərs'} — ${to ? formatDate(to) : formatDate(today)}` : '',
  ].filter(Boolean).join(' · ');
  const range = ['ders-icmali', course && `kurs-${course}`, team && `taqim-${team}`, from || to ? `${from || 'ilk'}_${to || today}` : ''].filter(Boolean).join('_');

  const lessonExportTable = (): ExportTable => ({
    title: 'Keçirilən dərslər',
    subtitle: scopeLabel,
    columns: ['Tarix', 'Saat', 'Kurs / taqım', 'Fənn', 'Dərs növü', 'Müəllim', 'Jurnal', 'Qiymət', 'Davamiyyət'],
    rows: visible.map((lesson) => [
      formatDate(lesson.date),
      lesson.startTime ? `${lesson.startTime}${lesson.endTime ? `–${lesson.endTime}` : ''}` : '',
      `${lesson.course}/${lesson.team}`,
      lesson.subject,
      kindLabel(lesson.lessonKind),
      lesson.teacher,
      lesson.filled ? 'Yazılıb' : 'Yazılmayıb',
      lesson.gradeCount,
      lesson.attendanceCount,
    ]),
    fileBase: `kecirilen-dersler_${range}`,
  });
  const runExport = async (format: 'excel' | 'pdf') => {
    try {
      const table = lessonExportTable();
      if (format === 'pdf') await exportTableAsPdf(table);
      else await exportTableAsExcel(table);
    } catch (exportError) {
      toast.error(exportError instanceof Error ? exportError.message : 'Fayl hazırlanmadı');
    }
  };

  // The same lessons summed per subject and per platoon.
  const subjectRows = useMemo<GradeExtractRow[]>(() => {
    const bySubject = new Map<string, { subject: string; lessonCount: number; writtenCount: number; gradeCount: number; attendanceCount: number }>();
    for (const lesson of scoped) {
      const row = bySubject.get(lesson.subject) || { subject: lesson.subject, lessonCount: 0, writtenCount: 0, gradeCount: 0, attendanceCount: 0 };
      row.lessonCount += 1;
      if (lesson.filled) row.writtenCount += 1;
      row.gradeCount += lesson.gradeCount;
      row.attendanceCount += lesson.attendanceCount;
      bySubject.set(lesson.subject, row);
    }
    return [...bySubject.values()].sort((left, right) => right.lessonCount - left.lessonCount || left.subject.localeCompare(right.subject, 'az')).map((row) => ({ ...row, unwrittenCount: row.lessonCount - row.writtenCount }));
  }, [scoped]);
  const platoonRows = useMemo<GradeExtractRow[]>(() => {
    const students = new Map((data?.courseTeamBreakdown || []).map((item) => [`${item.course}-${item.team}`, item.studentCount]));
    const byPlatoon = new Map<string, { course: number; team: number; lessonCount: number; writtenCount: number; gradeCount: number; attendanceCount: number }>();
    for (const lesson of scoped) {
      const key = `${lesson.course}-${lesson.team}`;
      const row = byPlatoon.get(key) || { course: lesson.course, team: lesson.team, lessonCount: 0, writtenCount: 0, gradeCount: 0, attendanceCount: 0 };
      row.lessonCount += 1;
      if (lesson.filled) row.writtenCount += 1;
      row.gradeCount += lesson.gradeCount;
      row.attendanceCount += lesson.attendanceCount;
      byPlatoon.set(key, row);
    }
    return [...byPlatoon.entries()]
      .sort(([, left], [, right]) => left.course - right.course || left.team - right.team)
      .map(([key, row]) => ({ id: key, ...row, studentCount: students.get(key) ?? null, unwrittenCount: row.lessonCount - row.writtenCount }));
  }, [scoped, data]);

  const label = 'mb-1.5 block text-xs font-semibold text-slate-800';
  return (
    <div className="space-y-4">
      {error && <WorkspaceNotice action={<button type="button" onClick={() => void load()} className={workButton}>Yenidən yüklə</button>}>{error}</WorkspaceNotice>}

      <section className="work-surface p-4 sm:p-5" aria-label="Dərslərin seçimi">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Keçirilən dərslər</h3>
            <p className="mt-0.5 text-xs text-slate-600">Bu günə qədər keçirilən dərslər və onların jurnalının yazılıb-yazılmadığı.</p>
          </div>
          <button type="button" onClick={() => void load()} disabled={loading} className={workButton}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-live' : ''}`} />Yenilə</button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <label className="block"><span className={label}>Kurs</span>
            <Select aria-label="Dərs icmalı kursu" value={course} onChange={(event) => { setCourse(event.target.value); setTeam(''); }} className="w-full rounded-xl border border-input bg-white px-3 py-2.5 text-sm">
              <option value="">Bütün kurslar</option>
              {courseOptions.map((value) => <option key={value} value={String(value)}>{ordinal(value)} kurs</option>)}
            </Select>
          </label>
          <label className="block"><span className={label}>Taqım</span>
            <Select aria-label="Dərs icmalı taqımı" value={team} disabled={!course} onChange={(event) => setTeam(event.target.value)} className="w-full rounded-xl border border-input bg-white px-3 py-2.5 text-sm disabled:bg-slate-100">
              <option value="">Bütün taqımlar</option>
              {platoonOptions(platoonGroups)}
            </Select>
          </label>
          <label className="col-span-2 block lg:col-span-1"><span className={label}>Müəllim və ya fənn</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input aria-label="Müəllim və ya fənn üzrə axtarış" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Ad və ya fənn" className={`${workInput} pl-9`} />
            </span>
          </label>
          <label className="block"><span className={label}>Başlanğıc tarixi</span><DateField aria-label="Dərs icmalının başlanğıc tarixi" value={from} onChange={setFrom} max={to || today} className="w-full" /></label>
          <label className="block"><span className={label}>Son tarix</span><DateField aria-label="Dərs icmalının son tarixi" value={to} onChange={setTo} min={from || undefined} max={today} className="w-full" /></label>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <WorkspaceMetric label="Keçirilən dərslər" value={scoped.length} icon={CalendarCheck2} loading={loading && !data} hint="seçilmiş kurs, taqım və tarixlər üzrə" />
        <WorkspaceMetric label="Jurnalı yazılıb" value={`${written}`} icon={CircleCheck} tone="emerald" loading={loading && !data} hint={scoped.length ? `dərslərin ${percent}%-i` : undefined} />
        <WorkspaceMetric label="Jurnalı yazılmayıb" value={scoped.length - written} icon={CircleDashed} tone="amber" loading={loading && !data} hint="qeyd edilməmiş dərslər" />
        <WorkspaceMetric label="Müəllimlər" value={teachers} icon={Users} loading={loading && !data} hint="bu dərsləri deyənlər" />
      </div>

      {held.length > 0 && <DailyChart lessons={scoped} end={to || today} />}

      <section className="work-surface overflow-hidden" aria-busy={loading}>
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jurnalın statusu">
            {([['all', 'Hamısı', scoped.length], ['filled', 'Yazılıb', written], ['unfilled', 'Yazılmayıb', scoped.length - written]] as const).map(([key, text, count]) => (
              <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}
                className={`rounded-lg px-3 py-2 text-xs font-semibold ${status === key ? 'work-selected' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}>
                {text}<span className={`ml-1.5 ${status === key ? 'text-slate-200' : 'text-meta'}`}>{count}</span>
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={!visible.length} onClick={() => void runExport('excel')} className={workButton}><Download className="h-4 w-4" />Excel</button>
            <button type="button" disabled={!visible.length} onClick={() => void runExport('pdf')} className={workButton}><FileText className="h-4 w-4" />PDF</button>
          </div>
        </div>
        {!visible.length ? (
          <WorkspaceEmpty loading={loading && !data} icon={BookOpenCheck} title={held.length ? 'Seçimə uyğun dərs yoxdur' : 'Hələ keçirilən dərs yoxdur'} description={held.length ? 'Kursu, taqımı, tarixləri və ya statusu dəyişin.' : undefined} />
        ) : (
          <div className="overflow-auto">
            <table className="work-table min-w-[980px]" data-testid="held-lessons">
              <thead><tr><th>Tarix</th><th>Saat</th><th>Kurs / taqım</th><th>Fənn</th><th>Müəllim</th><th>Jurnal</th><th className="text-right">Qiymət</th><th className="text-right">Davamiyyət</th>{onOpenLesson && <th><span className="sr-only">Jurnalda aç</span></th>}</tr></thead>
              <tbody>
                {pagination.pageRows.map((lesson) => (
                  <tr key={lesson.id}>
                    <td className="whitespace-nowrap font-medium text-slate-900">{formatDate(lesson.date)}</td>
                    <td className="whitespace-nowrap tabular-nums text-slate-700">{lesson.startTime ? `${lesson.startTime}${lesson.endTime ? `–${lesson.endTime}` : ''}` : '—'}</td>
                    <td className="whitespace-nowrap text-slate-700">{ordinal(lesson.course)} kurs, {ordinal(lesson.team)} taqım{itPlatoons.has(`${lesson.course}|${lesson.team}`) && <ItTag className="ml-1.5" />}</td>
                    <td className="max-w-[280px] text-slate-800">{lesson.subject}{kindLabel(lesson.lessonKind) && <span className="ml-1.5 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">{kindLabel(lesson.lessonKind)}</span>}</td>
                    <td className="max-w-[220px] text-slate-700">{lesson.teacher}</td>
                    <td>
                      {lesson.filled
                        ? <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-success-border bg-success-soft px-2 py-1 text-[11px] font-semibold text-success-strong"><CircleCheck className="h-3.5 w-3.5" />Yazılıb</span>
                        : <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-warning-border bg-warning-soft px-2 py-1 text-[11px] font-semibold text-warning-strong"><CircleDashed className="h-3.5 w-3.5" />Yazılmayıb</span>}
                    </td>
                    <td className="text-right tabular-nums text-slate-700">{lesson.gradeCount}</td>
                    <td className="text-right tabular-nums text-slate-700">{lesson.attendanceCount}</td>
                    {onOpenLesson && (
                      <td className="text-right">
                        <button type="button" onClick={() => onOpenLesson({ course: lesson.course, team: lesson.team, subject: lesson.subject, lecture: normalizeLessonKind(lesson.lessonKind) === 'lecture', date: lesson.date })}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50"
                          aria-label={`${formatDate(lesson.date)}, ${lesson.subject}, ${lesson.course}/${lesson.team}: jurnalda aç`}>
                          <BookOpenCheck className="h-3.5 w-3.5" />Jurnalda aç
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar {...pagination} onPageChange={pagination.setPage} label="Keçirilən dərslərin səhifələri" />
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ExportableExtractTable
          title="Fənlər üzrə"
          rows={subjectRows}
          columns={[
            { key: 'subject', label: 'Fənn' },
            { key: 'lessonCount', label: 'Dərs' },
            { key: 'writtenCount', label: 'Yazılıb' },
            { key: 'unwrittenCount', label: 'Yazılmayıb' },
            { key: 'gradeCount', label: 'Qiymət' },
            { key: 'attendanceCount', label: 'Davamiyyət' },
          ]}
          range={`${range}_fenler`}
          scope={scopeLabel}
        />
        <ExportableExtractTable
          title="Taqımlar üzrə"
          rows={platoonRows}
          columns={[
            { key: 'course', label: 'Kurs' },
            { key: 'team', label: 'Taqım' },
            { key: 'studentCount', label: 'Kursant' },
            { key: 'lessonCount', label: 'Dərs' },
            { key: 'writtenCount', label: 'Yazılıb' },
            { key: 'unwrittenCount', label: 'Yazılmayıb' },
          ]}
          range={`${range}_taqimlar`}
          scope={scopeLabel}
        />
      </div>
    </div>
  );
}
