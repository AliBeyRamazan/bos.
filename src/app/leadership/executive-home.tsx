// Leadership's home page: how the academy is doing, read at a glance. Nothing here asks for an
// action or counts what is wrong: the warnings are in "Xəbərdarlıqlar", the teachers' requests are
// the inspectors' alone, the weekly summary is in "Hesabatlar" and the backups in "İdarəetmə".
import { UpcomingEvents } from '@/app/components/calendar-events';
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowRight, CalendarDays, ClipboardCheck, GraduationCap, TrendingUp, UserCheck, UsersRound } from 'lucide-react';
import { ScoreGain, WeekRate, todayLine, useLeadershipOverview } from '@/app/components/leadership-overview';
import type { LeadershipOverview } from '@/app/lib/statistics-api';
import { WorkspaceNotice } from '@/app/components/workspace-ui';
import { chooseExtractScope } from '@/app/components/extract-shared';
import { formatCount } from '@/app/lib/format';
import type { Page } from '@/app/leadership/sections';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import academyCampusOutline from '@/assets/academy-campus-outline.svg';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { PAIRS, bakuMinutes, bakuToday, durationLabel, minutesOf, pairLabel, useClock, weekdayOf } from '@/app/lib/academy-time';
import { ItTag, useItPlatoons, type ScheduleMeta } from '@/app/components/platoon-picker';
import { AcademyQuote, useBranding } from '@/app/components/branding';

const shortDate = (iso: string) => formatDate(iso).slice(0, 5);
const ABSENCE_LABELS: Array<[string, string]> = [
  ['xəstə', 'Xəstə'],
  ['qayıb', 'Qayıb (üzrsüz)'],
  ['ezamiyyət', 'Ezamiyyətdə'],
  ['xidmət', 'Xidmətdə'],
  ['məzuniyyət', 'Məzuniyyətdə'],
];

type Figures = LeadershipOverview['totals'];

// A figure that counts up to its value when the page opens (once per value); straight to the value
// when the reader asked the system for less motion.
function useCountUp(target: number | null, decimals = 0) {
  const [shown, setShown] = useState<number | null>(target);
  useEffect(() => {
    if (target === null) { setShown(null); return; }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(target); return; }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 900);
      setShown(target * (1 - (1 - progress) ** 3));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown === null ? null : Number(shown.toFixed(decimals));
}

const dayNumber = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
};

// The teaching semester from the timetable: its first and last lesson in today's half-year (the
// academy's terms run January–June and July–December), the week it is in and how far it has gone.
function semesterOf(schedule: ScheduleEntry[], today: string, lessonDays?: string[]) {
  const [year, month] = today.split('-').map(Number);
  const autumn = month >= 7;
  const from = `${year}-${autumn ? '07' : '01'}-01`;
  const to = `${year}-${autumn ? '12-31' : '06-30'}`;
  let first = '';
  let last = '';
  const dates = lessonDays && lessonDays.length ? lessonDays : schedule.map((lesson) => lesson.date);
  for (const date of dates) {
    if (!date || date < from || date > to) continue;
    if (!first || date < first) first = date;
    if (!last || date > last) last = date;
  }
  if (!first || !last) return null;
  const length = dayNumber(last) - dayNumber(first) + 1;
  const passed = dayNumber(today) - dayNumber(first);
  const weeks = Math.ceil(length / 7);
  return {
    name: autumn ? 'Payız semestri' : 'Yaz semestri',
    first,
    last,
    weeks,
    week: Math.min(weeks, Math.max(1, Math.floor(passed / 7) + 1)),
    progress: Math.min(1, Math.max(0, passed / Math.max(1, length - 1))),
    before: passed < 0,
    over: dayNumber(today) > dayNumber(last),
  };
}
type CourseRow = LeadershipOverview['courses'][number];

// How much of the pair on now has gone, as a ring.
function ProgressRing({ value }: { value: number }) {
  const radius = 9;
  const length = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0 -rotate-90 text-live-on-dark" aria-hidden="true">
      <circle cx="12" cy="12" r={radius} fill="none" stroke="currentColor" strokeOpacity={0.22} strokeWidth={2.5} />
      <circle cx="12" cy="12" r={radius} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeDasharray={length} strokeDashoffset={length * (1 - value)} className="transition-[stroke-dashoffset] duration-700" />
    </svg>
  );
}

// Today, live, in the banner: the pair going on with its platoons and the minutes left of it, the
// next pair during a break, the day's lessons once they are over. Nothing on a day without lessons.
function LiveLine({ schedule, scheduleMeta }: { schedule: ScheduleEntry[]; scheduleMeta?: ScheduleMeta | null }) {
  const now = useClock(15_000);
  const today = bakuToday(now);
  const minutes = bakuMinutes(now);
  const { totalLessons, pairs } = useMemo(() => {
    if (schedule.length === 0 && scheduleMeta && scheduleMeta.today === today) {
      return {
        totalLessons: scheduleMeta.todayLessonsCount,
        pairs: PAIRS
          .map(([start, end], index) => ({
            index,
            start: minutesOf(start),
            end: minutesOf(end),
            from: start,
            platoons: scheduleMeta.todayPairCounts[start] || 0,
          }))
          .filter((pair) => pair.platoons > 0),
      };
    }
    const lessons = schedule.filter((entry) => entry.date === today);
    return {
      totalLessons: lessons.length,
      pairs: PAIRS
        .map(([start, end], index) => ({ index, start: minutesOf(start), end: minutesOf(end), from: start, platoons: lessons.filter((entry) => entry.startTime === start).length }))
        .filter((pair) => pair.platoons > 0),
    };
  }, [schedule, scheduleMeta, today]);
  if (!totalLessons) return null;
  const current = pairs.find((pair) => minutes >= pair.start && minutes < pair.end);
  const next = pairs.find((pair) => minutes < pair.start);
  let body: ReactNode;
  if (current) {
    body = (
      <>
        <ProgressRing value={(minutes - current.start) / (current.end - current.start)} />
        <span><b className="font-semibold text-white">İndi {pairLabel(current.index)}</b> · {current.platoons} taqımda dərs gedir · bitməsinə {durationLabel(current.end - minutes)}</span>
      </>
    );
  } else if (next) {
    body = (
      <>
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-slate-300" />
        <span>{pairs.some((pair) => pair.end <= minutes) ? 'Fasilə' : 'Dərslər hələ başlamayıb'} · <b className="font-semibold text-white">{pairLabel(next.index)}</b> saat {next.from}, {durationLabel(next.start - minutes)} sonra</span>
      </>
    );
  } else {
    body = (
      <>
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-gold" />
        <span>Bu günün dərsləri bitdi · {totalLessons} dərs keçildi</span>
      </>
    );
  }
  return (
    <p className="mt-4 inline-flex max-w-full items-center gap-2.5 rounded-full bg-white/[0.08] py-1.5 pl-2 pr-4 text-xs text-slate-200 ring-1 ring-white/15 backdrop-blur-sm" data-testid="home-live" data-state={current ? 'now' : next ? 'next' : 'over'}>
      {body}
    </p>
  );
}

function Tile({ icon: Icon, label, value, unit, note, loading }: {
  icon: typeof UsersRound;
  label: string;
  value: string;
  unit?: string;
  note?: ReactNode;
  loading: boolean;
}) {
  // "1906", "28.4" or "94.3%" count up; words ("Dərs yoxdur") stay as they are.
  const match = /^(\d+(?:\.(\d+))?)(%?)$/.exec(value);
  const counted = useCountUp(match ? Number(match[1]) : null, match?.[2]?.length || 0);
  const display = match && counted !== null ? `${counted.toFixed(match[2]?.length || 0)}${match[3]}` : value;
  return (
    <div className="work-metric" data-spotlight="">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-700">{label}</p>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl work-tint"><Icon className="h-4 w-4" /></span>
      </div>
      {loading ? (
        <span className="mt-2 block h-8 w-24 animate-pulse rounded-lg bg-slate-100" />
      ) : (
        <p className="data-in mt-1 text-[28px] font-bold leading-tight tracking-tight text-slate-900 tabular-nums">
          {display}
          {unit && <span className="ml-1 text-sm font-medium text-meta">{unit}</span>}
        </p>
      )}
      {note && !loading && <p className="mt-1 text-[11px] text-slate-600">{note}</p>}
    </div>
  );
}

// A course's average score over the last weeks. Every course uses the same scale, so the cards
// compare honestly; one 2px line, the last week marked, a crosshair and a tooltip per week.
function TrendChart({ row, yMax }: { row: CourseRow; yMax: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 320;
  const height = 124;
  const pad = { left: 26, right: 14, top: 12, bottom: 22 };
  const points = row.trend;
  const count = points.length;
  const x = (index: number) => pad.left + (count <= 1 ? 0 : (index / (count - 1)) * (width - pad.left - pad.right));
  const y = (value: number) => pad.top + (1 - value / yMax) * (height - pad.top - pad.bottom);
  const known = points.map((point, index) => ({ ...point, index })).filter((point): point is { date: string; score: number; index: number } => point.score !== null);
  if (known.length < 2) return <p className="flex h-[124px] items-center justify-center text-xs text-meta">Dinamika üçün hələ kifayət qədər həftə yoxdur.</p>;
  const line = known.map((point, order) => `${order ? 'L' : 'M'}${x(point.index).toFixed(1)},${y(point.score).toFixed(1)}`).join(' ');
  const area = `${line} L${x(known[known.length - 1].index).toFixed(1)},${y(0).toFixed(1)} L${x(known[0].index).toFixed(1)},${y(0).toFixed(1)} Z`;
  const last = known[known.length - 1];
  const hovered = known.find((point) => point.index === hover) || null;
  const onMove = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * width;
    let nearest = known[0];
    for (const point of known) if (Math.abs(x(point.index) - at) < Math.abs(x(nearest.index) - at)) nearest = point;
    setHover(nearest.index);
  };
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto w-full touch-none"
        role="img"
        aria-label={`${ordinal(row.course)} kurs: orta bal ${shortDate(known[0].date)} tarixində ${known[0].score}, ${shortDate(last.date)} tarixində ${last.score}`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {[0, yMax / 2, yMax].map((value) => (
          <g key={value}>
            <line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} className="stroke-slate-200" strokeWidth={1} />
            <text x={pad.left - 6} y={y(value) + 3} textAnchor="end" className="fill-meta text-[9px] tabular-nums">{value}</text>
          </g>
        ))}
        <path d={area} className="fade-in fill-brand-soft" />
        <path d={line} pathLength={1} fill="none" className="draw-line stroke-brand" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {hovered && <line x1={x(hovered.index)} x2={x(hovered.index)} y1={pad.top} y2={height - pad.bottom} className="stroke-slate-400" strokeWidth={1} strokeDasharray="3 3" />}
        <circle cx={x(last.index)} cy={y(last.score)} r={4} className="fade-in fill-brand stroke-white [animation-delay:900ms]" strokeWidth={2} />
        {hovered && hovered.index !== last.index && <circle cx={x(hovered.index)} cy={y(hovered.score)} r={4} className="fill-white stroke-brand" strokeWidth={2} />}
        <text x={pad.left} y={height - 6} className="fill-meta text-[9px]">{shortDate(points[0].date)}</text>
        <text x={width - pad.right} y={height - 6} textAnchor="end" className="fill-meta text-[9px]">{shortDate(points[count - 1].date)}</text>
      </svg>
      {hovered && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+8px)] whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: `${(x(hovered.index) / width) * 100}%`, top: `${(y(hovered.score) / height) * 100}%` }}
        >
          <p className="font-semibold tabular-nums text-slate-900">{hovered.score} <span className="font-normal text-meta">/ 100</span></p>
          <p className="text-meta">{formatDate(hovered.date)} tarixinə</p>
        </div>
      )}
    </div>
  );
}

// A course's results open on that course: the shared course of the results screens is set first.
const QUICK_LINKS: Array<[Page, string]> = [['grades', 'Qiymətlər'], ['attendance', 'Davamiyyət'], ['exams', 'İmtahanlar']];

function CourseCard({ row, yMax, since, onOpen, onOpenSection }: { row: CourseRow; yMax: number; since: string; onOpen: () => void; onOpenSection: (page: Page) => void }) {
  return (
    <article className="work-surface reveal flex flex-col p-5" data-spotlight="" data-testid="home-course">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">{ordinal(row.course)} kurs</h3>
          <p className="mt-0.5 text-xs text-meta">{row.students} kursant · {row.teams} taqım</p>
        </div>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl work-tint"><GraduationCap className="h-4 w-4" /></span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <dt className="text-[11px] font-medium text-meta" title="İmtahanaqədər bal və semestr imtahanı, 100 bal üzrə; jurnal qiymətinin ortası (10 bal) «Qiymətlər»dədir">Toplanmış bal (100)</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{row.averageScore ?? '—'}<ScoreGain now={row.averageScore} before={row.averageScoreWeekAgo} since={since} /></dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-meta">Davamiyyət</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{row.attendanceRate === null ? '—' : `${row.attendanceRate}%`}<WeekRate semester={row.attendanceRate} week={row.attendanceRateLastWeek} since={since} /></dd>
        </div>
      </dl>
      <p className="mt-4 text-[11px] font-medium text-meta">Toplanmış balın dinamikası</p>
      <div className="mt-1"><TrendChart row={row} yMax={yMax} /></div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" onClick={onOpen} className="inline-flex items-center gap-1.5 rounded-lg text-sm font-semibold text-brand hover:text-brand-hover">
          Taqımlara bax <ArrowRight className="h-4 w-4" />
        </button>
        <span className="flex flex-wrap gap-x-2.5 text-xs" data-testid="home-course-links">
          {QUICK_LINKS.map(([page, label]) => (
            <button key={page} type="button" onClick={() => { chooseExtractScope(String(row.course)); onOpenSection(page); }} className="text-xs font-semibold text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-brand">{label}</button>
          ))}
        </span>
      </div>
    </article>
  );
}

function PlatoonList({ title, rows, tone, onOpen }: {
  title: string;
  rows: LeadershipOverview['teams'];
  tone: 'good' | 'low';
  onOpen: (course: number) => void;
}) {
  const itPlatoons = useItPlatoons();
  return (
    <div>
      <p className="work-section-label">{title}</p>
      <ol className="mt-2 space-y-1.5">
        {rows.map((row, index) => (
          <li key={`${row.course}-${row.team}`}>
            <button type="button" onClick={() => onOpen(row.course)} data-spotlight="" className="lift flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left hover:border-slate-300">
              <span className="w-4 text-xs font-semibold tabular-nums text-meta">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">{ordinal(row.course)} kurs, {ordinal(row.team)} taqım{itPlatoons.has(`${row.course}|${row.team}`) && <ItTag className="ml-1.5" />}</span>
              <span className={`text-sm font-bold tabular-nums ${tone === 'good' ? 'text-success' : 'text-danger'}`}>{row.averageScore ?? '—'}</span>
              <span className="w-14 text-right text-xs tabular-nums text-slate-600">{row.attendanceRate === null ? '' : `${row.attendanceRate}%`}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Absences({ absences, onOpen }: { absences: NonNullable<LeadershipOverview['absences']>; onOpen: () => void }) {
  // Most frequent reason first; unexcused absence keeps its red, whatever its place.
  const rows = ABSENCE_LABELS.map(([key, label]) => ({ key, label, count: absences.byStatus[key] || 0 })).filter((row) => row.count > 0).sort((left, right) => right.count - left.count);
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <section className="work-surface reveal flex flex-col p-5" data-testid="home-absences">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Dərsdə olmayanlar</h3>
          <p className="mt-0.5 text-xs text-meta">{absences.isToday ? 'Bu gün' : `Son dərs günü: ${formatDate(absences.date)}, ${weekdayOf(absences.date, 'lower')}`}</p>
        </div>
        <p className="text-right"><span className="block text-2xl font-bold tabular-nums text-slate-900">{absences.cadets}</span><span className="text-[11px] text-meta">kursant</span></p>
      </div>
      <ul className="mt-4 space-y-2.5">
        {rows.map((row) => (
          <li key={row.key} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3 text-sm">
            <span className={row.key === 'qayıb' ? 'font-medium text-danger' : 'text-slate-700'}>{row.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
              <span className={`grow-x block h-full rounded-full ${row.key === 'qayıb' ? 'bg-danger' : 'bg-brand'}`} style={{ width: `${(row.count / max) * 100}%` }} />
            </span>
            <span className="text-right font-semibold tabular-nums text-slate-900">{row.count}</span>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onOpen} className="mt-auto inline-flex items-center gap-1.5 self-start pt-4 text-sm font-semibold text-brand hover:text-brand-hover">
        Davamiyyətə bax <ArrowRight className="h-4 w-4" />
      </button>
    </section>
  );
}

// Today's lessons across the academy: the pair, the platoon, the teacher and whether the journal is
// written. A lesson still ahead or going on is not yet late.
function TodayLessons({ lessons }: { lessons: LeadershipOverview['todayLessons'] }) {
  const now = bakuMinutes(useClock(60_000));
  const [all, setAll] = useState(false);
  // The unwritten lessons first when there are any; the whole day on request.
  const [only, setOnly] = useState<'late' | 'all' | null>(null);
  const state = (lesson: LeadershipOverview['todayLessons'][number]) => {
    if (lesson.filled) return { text: 'Jurnal yazılıb', tone: 'border-success-border bg-success-soft text-success-strong' };
    if (minutesOf(lesson.startTime) > now) return { text: 'Hələ başlamayıb', tone: 'border-slate-200 bg-slate-50 text-slate-600' };
    if (minutesOf(lesson.endTime) > now) return { text: 'Gedir', tone: 'border-live-border bg-live-soft text-live-strong' };
    return { text: 'Jurnal yazılmayıb', tone: 'border-danger-border bg-danger-soft text-danger-strong' };
  };
  const written = lessons.filter((lesson) => lesson.filled).length;
  const late = lessons.filter((lesson) => !lesson.filled && minutesOf(lesson.endTime) <= now);
  const filter = only ?? (late.length ? 'late' : 'all');
  const list = filter === 'late' ? late : lessons;
  const shown = all ? list : list.slice(0, 8);
  if (!lessons.length) return null;
  return (
    <section className="work-surface overflow-hidden" data-testid="home-today-lessons">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 px-5 py-3">
        <h3 className="text-base font-bold text-slate-900">Bu günün dərsləri</h3>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs text-meta">{formatCount(lessons.length)} dərs · jurnalı yazılıb: {formatCount(written)}</p>
          <span role="group" aria-label="Dərslərin seçimi" className="flex gap-1">
            {([['late', `Yazılmayıb ${formatCount(late.length)}`], ['all', `Hamısı ${formatCount(lessons.length)}`]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setOnly(key); setAll(false); }} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${filter === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}>{label}</button>
            ))}
          </span>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wide text-slate-700">
            <tr><th className="px-5 py-2">Vaxt</th><th className="px-3 py-2">Kurs / taqım</th><th className="px-3 py-2">Fənn</th><th className="px-3 py-2">Müəllim</th><th className="px-3 py-2">Otaq</th><th className="px-5 py-2">Jurnal</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((lesson) => {
              const { text, tone } = state(lesson);
              return (
                <tr key={lesson.id}>
                  <td className="whitespace-nowrap px-5 py-2 tabular-nums text-slate-700">{lesson.startTime}–{lesson.endTime}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-700">{ordinal(lesson.course)} kurs · {ordinal(lesson.team)} taqım</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{lesson.subject}</td>
                  <td className="px-3 py-2 text-slate-700">{lesson.teacher || '—'}</td>
                  <td className="px-3 py-2 text-slate-700">{lesson.room || '—'}</td>
                  <td className="px-5 py-2"><span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{text}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!list.length && <p className="px-5 py-4 text-sm text-slate-600">Keçmiş dərslərin hamısının jurnalı yazılıb.</p>}
      {list.length > 8 && (
        <button type="button" onClick={() => setAll((value) => !value)} className="w-full border-t border-slate-200 px-5 py-2.5 text-left text-sm font-semibold text-brand hover:bg-slate-50">
          {all ? 'Qısalt' : `Hamısını göstər (${formatCount(list.length)})`}
        </button>
      )}
    </section>
  );
}

function todayNote(overview: LeadershipOverview, totals: Figures) {
  if (overview.todayLessons.length) return { value: String(totals.lessonsToday), unit: 'dərs', note: `${totals.teachersToday} müəllim dərs deyir` };
  const next = overview.nextLessonDay;
  return { value: 'Dərs yoxdur', unit: '', note: next ? `Növbəti dərs günü: ${formatDate(next.date)}, ${weekdayOf(next.date, 'lower')}` : 'Yaxın günlərdə dərs yoxdur' };
}

export function ExecutiveHome({ userName, schedule, scheduleMeta, onOpenCourse, onOpenAttendance, onOpenSection }: {
  userName: string;
  schedule: ScheduleEntry[];
  scheduleMeta?: ScheduleMeta | null;
  onOpenCourse: (course: number) => void;
  onOpenAttendance: () => void;
  onOpenSection: (page: Page) => void;
}) {
  const { overview, error } = useLeadershipOverview();
  const brand = useBranding();
  const semester = useMemo(() => (overview ? semesterOf(schedule, overview.today, scheduleMeta?.lessonDays) : null), [schedule, scheduleMeta, overview]);
  const loading = !overview && !error;
  const totals = overview?.totals;
  // One scale for every course: the highest week of any course, rounded up to ten.
  const yMax = useMemo(() => {
    const values = (overview?.courses || []).flatMap((row) => row.trend.map((point) => point.score ?? 0));
    return Math.max(10, Math.ceil(Math.max(0, ...values) / 10) * 10);
  }, [overview]);
  const ranked = useMemo(() => (overview?.teams || []).filter((row) => row.averageScore !== null).sort((left, right) => (right.averageScore ?? 0) - (left.averageScore ?? 0)), [overview]);
  const shown = Math.min(3, Math.floor(ranked.length / 2));
  const today = overview && totals ? todayNote(overview, totals) : null;

  return (
    <div className="space-y-6">
      <section aria-labelledby="home-greeting" className="relative overflow-hidden rounded-3xl bg-brand-deep px-6 py-7 text-white shadow-sm sm:px-8 lg:px-10" data-testid="home-banner">
        <div aria-hidden="true" className="banner-glow" />
        <div aria-hidden="true" className="banner-grid" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 hidden w-[58%] lg:block">
          <img src={academyCampusOutline} alt="" className="h-full w-full object-contain object-right-bottom opacity-[0.16]" style={{ maskImage: 'linear-gradient(to right, transparent, black 35%)' }} />
        </div>
        <div className="relative flex flex-col gap-7 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 items-start gap-5">
            <img src={brand.logo} alt={`${brand.academyName}: gerb`} className="hidden h-16 w-16 shrink-0 object-contain sm:block" />
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-gold-light">{brand.academyName} · Rəhbərlik</p>
              <h2 id="home-greeting" className="mt-2 text-2xl font-semibold tracking-tight sm:text-[28px]">{userName ? `Xoş gəlmisiniz, ${userName}` : 'Xoş gəlmisiniz'}</h2>
              <p className="mt-1.5 text-sm text-slate-300">{overview ? todayLine(overview.today) : 'Akademiyanın göstəriciləri'}</p>
              {semester && (
                <div className="mt-5 max-w-xl" data-testid="home-semester">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
                    <span className="text-slate-200">{semester.name} · {formatDate(semester.first)} – {formatDate(semester.last)}</span>
                    <span className="font-semibold text-white">{semester.before ? 'Hələ başlamayıb' : semester.over ? 'Başa çatıb' : `${ordinal(semester.week)} həftə / ${semester.weeks}`}</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label="Semestrin gedişi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(semester.progress * 100)}>
                    <div className="grow-x h-full rounded-full bg-gold" style={{ width: `${semester.progress * 100}%` }} />
                  </div>
                </div>
              )}
              <LiveLine schedule={schedule} scheduleMeta={scheduleMeta} />
            </div>
          </div>
          <AcademyQuote tone="dark" />
        </div>
      </section>

      {error && <WorkspaceNotice>{error}</WorkspaceNotice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="home-figures">
        <Tile icon={UsersRound} label="Kursantlar" value={totals ? formatCount(totals.students) : '—'} note={overview ? `${overview.courses.length} kurs · ${totals?.teams ?? 0} taqım` : undefined} loading={loading} />
        <Tile icon={ClipboardCheck} label="Toplanmış bal" value={String(totals?.averageScore ?? '—')} unit="/ 100" note={overview && totals ? <>semestr üzrə<ScoreGain now={totals.averageScore} before={totals.averageScoreWeekAgo} since={overview.weekAgo} /></> : undefined} loading={loading} />
        <Tile icon={UserCheck} label="Davamiyyət" value={totals?.attendanceRate === null || totals?.attendanceRate === undefined ? '—' : `${totals.attendanceRate}%`} note={overview && totals ? <>semestr üzrə<WeekRate semester={totals.attendanceRate} week={totals.attendanceRateLastWeek} since={overview.weekAgo} /></> : undefined} loading={loading} />
        <Tile icon={CalendarDays} label="Bu gün" value={today?.value ?? '—'} unit={today?.unit} note={today?.note} loading={loading} />
      </div>

      {overview && <TodayLessons lessons={overview.todayLessons} />}

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900"><TrendingUp className="h-5 w-5 text-brand" />Kurslar</h3>
            <p className="text-xs text-meta">Toplanmış bal 100 bal üzrədir (imtahanaqədər bal və semestr imtahanı), semestr boyu artır; jurnal qiymətlərinin ortası (10 bal) «Qiymətlər»dədir. Qrafiklər eyni miqyasdadır.</p>
          </div>
        </div>
        {loading ? (
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">{[0, 1, 2, 3].map((key) => <div key={key} className="work-surface h-80 animate-pulse" />)}</div>
        ) : (
          <div className="data-in grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
            {(overview?.courses || []).map((row) => <CourseCard key={row.course} row={row} yMax={yMax} since={overview!.weekAgo} onOpen={() => onOpenCourse(row.course)} onOpenSection={onOpenSection} />)}
          </div>
        )}
      </section>

      {overview && (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_minmax(0,1fr)]">
          {shown > 0 && (
            <section className="work-surface reveal p-5" data-testid="home-platoons">
              <h3 className="text-base font-bold text-slate-900">Taqımlar</h3>
              <p className="mt-0.5 text-xs text-meta">Orta bala görə ən yüksək və ən aşağı nəticə göstərən taqımlar</p>
              <div className="mt-4 grid gap-5 sm:grid-cols-2">
                <PlatoonList title="Ən yaxşı" rows={ranked.slice(0, shown)} tone="good" onOpen={onOpenCourse} />
                <PlatoonList title="Ən zəif" rows={ranked.slice(-shown).reverse()} tone="low" onOpen={onOpenCourse} />
              </div>
            </section>
          )}
          {overview.absences && <Absences absences={overview.absences} onOpen={onOpenAttendance} />}
          <UpcomingEvents today={bakuToday()} />
        </div>
      )}
    </div>
  );
}
