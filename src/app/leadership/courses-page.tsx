// "Kurslar və taqımlar": every course and platoon with its figures, down to the cadets. The figures
// come from the home page's endpoint and are drawn with its cells and change marks, so a number
// reads the same on both pages: a card per course, the chosen course's platoons as a table and the
// cadets of one platoon beside the table (under it on narrower screens).
import { Fragment, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { BookOpenCheck, CalendarDays, Check, ClipboardX, HeartHandshake, Layers, ListOrdered, RefreshCw, Search, TrendingDown, TrendingUp, UserRoundX, Users, X, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { fetchCurriculum, fetchLeadershipOverview, fetchPlatoonOverview, type CurriculumResponse, type LeadershipOverview, type OverviewFigures, type PlatoonOverview } from '@/app/lib/statistics-api';
import { eventCourses, useCalendarEvents } from '@/app/lib/calendar-api';
import { familyLabel, guardianLabel, needsSocialAttention } from '@backend/services/family';
import { exportTableAsExcel, exportTableAsPdf, type ExportTable } from '@/app/lib/table-export';
import { AttendanceRate, ExportMenu, RateIcon, SortableTh, rateTone, type SortDir } from '@/app/components/extract-shared';
import { ScoreGain, WeekRate, CountButton, FiguresCells, HelpHint, SCORE_HINT, scoreGainText, weekRateText, scoreGain } from '@/app/components/leadership-overview';
import { DrillDialog, useCadetProfile, type Drill } from '@/app/components/overview-drilldown';
import { WorkspaceEmpty, WorkspaceNotice, workButton, workInput } from '@/app/components/workspace-ui';
import type { Role } from '@/app/leadership/sections';
import { ItTag, usePlatoonGroups } from '@/app/components/platoon-picker';
import { semesterText } from '@/app/lib/academy-time';
import { CompareUnits } from '@/app/leadership/compare-units';

type CourseRow = LeadershipOverview['courses'][number];
type TeamRow = LeadershipOverview['teams'][number];
type Cadet = PlatoonOverview['students'][number];
type Sort<K extends string> = { key: K; dir: SortDir };
type TeamKey = 'team' | 'students' | 'averageScore' | 'attendanceRate' | 'risk' | 'unfilled';
type CadetKey = 'studentName' | 'studentNumber' | 'averageScore' | 'attendanceRate' | 'risk';
type CadetFilter = 'all' | 'risk' | 'social';
type OpenPlatoon = { course: number; team: number; filter: CadetFilter };

const cell = 'px-4 py-2.5';
const SCORE_TITLE = 'İmtahanaqədər bal (50) + semestr imtahanı (50)';
const place = (course: number, team: number) => `${ordinal(course)} kurs, ${ordinal(team)} taqım`;
const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
const chipButton = (active: boolean) =>
  `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${active ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`;
const linkButton = 'text-xs font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover';

// One column's order. A missing value (no scores or attendance marks yet) goes last in either
// direction, so "ən zəif" never starts with a platoon or a cadet that has nothing to compare.
function compareValues(left: number | string | null, right: number | string | null, dir: SortDir) {
  if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
  const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), 'az', { numeric: true });
  return dir === 'asc' ? order : -order;
}

// A column's first click puts the rows that need attention on top (the lowest score and attendance,
// the most risk cadets and unfilled lessons); a second click turns the order round.
function nextSort<K extends string>(previous: Sort<K>, key: K, worstFirst: Partial<Record<K, SortDir>>): Sort<K> {
  if (previous.key === key) return { key, dir: previous.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: worstFirst[key] || 'asc' };
}

const TEAM_VALUE: Record<TeamKey, (row: TeamRow) => number | null> = {
  team: (row) => row.team,
  students: (row) => row.students,
  averageScore: (row) => row.averageScore,
  attendanceRate: (row) => row.attendanceRate,
  risk: (row) => row.risk,
  unfilled: (row) => row.unfilled,
};
const TEAM_FIRST: Partial<Record<TeamKey, SortDir>> = { risk: 'desc', unfilled: 'desc' };

const CADET_VALUE: Record<CadetKey, (row: Cadet) => number | string | null> = {
  studentName: (row) => row.studentName,
  studentNumber: (row) => row.studentNumber || null,
  averageScore: (row) => row.averageScore,
  attendanceRate: (row) => row.attendanceRate,
  risk: (row) => row.riskReasons.length,
};
const CADET_FIRST: Partial<Record<CadetKey, SortDir>> = { risk: 'desc' };

// The quick orders above the platoon table: by number, or by the 100-point average from either end.
const QUICK_SORTS: Array<{ key: string; label: string; icon: LucideIcon; sort: Sort<TeamKey> }> = [
  { key: 'number', label: 'Nömrə üzrə', icon: ListOrdered, sort: { key: 'team', dir: 'asc' } },
  { key: 'weakest', label: 'Ən zəif', icon: TrendingDown, sort: { key: 'averageScore', dir: 'asc' } },
  { key: 'best', label: 'Ən yaxşı', icon: TrendingUp, sort: { key: 'averageScore', dir: 'desc' } },
];

// The platoons at both ends of the course by the 100-point average, counted as in the home page's
// ranking: up to three at each end, never more than half of the platoons that have scores.
function rankEnds(teams: TeamRow[]) {
  const ranked = teams.filter((row) => row.averageScore !== null).sort((a, b) => (b.averageScore as number) - (a.averageScore as number));
  const count = ranked.length < 2 ? 0 : Math.min(3, Math.floor(ranked.length / 2));
  return {
    best: new Set(ranked.slice(0, count).map((row) => row.team)),
    weakest: new Set(ranked.slice(ranked.length - count).map((row) => row.team)),
  };
}

// A row of the Excel or PDF file, with the columns and change texts of the home page's report.
const FIGURE_COLUMNS = ['Kursant', 'Orta bal (100)', 'Dəyişmə', 'Davamiyyət', 'Dəyişmə', 'Risk qrupu', 'Doldurulmamış dərs'];
const figuresLine = (label: string, row: OverviewFigures) => [
  label,
  row.students,
  row.averageScore,
  scoreGainText(scoreGain(row.averageScore, row.averageScoreWeekAgo), true),
  row.attendanceRate === null ? '' : `${row.attendanceRate}%`,
  weekRateText(row.attendanceRateLastWeek),
  row.risk,
  row.unfilled,
];

// Both files are built from the table as shown: Excel in the browser, PDF by the server's font.
async function saveTable(table: ExportTable, format: 'pdf' | 'excel') {
  try {
    if (format === 'pdf') await exportTableAsPdf(table);
    else await exportTableAsExcel(table);
  } catch (error) {
    toast.error(messageOf(error, 'Fayl hazırlanmadı'));
  }
}

// The home page's figures; "Yenidən cəhd et" loads them again after a failure.
function useOverview() {
  const [overview, setOverview] = useState<LeadershipOverview | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setError('');
    fetchLeadershipOverview()
      .then((data) => {
        if (!cancelled) setOverview(data);
      })
      .catch((loadError) => {
        if (!cancelled) setError(messageOf(loadError, 'Kursların göstəriciləri yüklənmədi'));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  return { overview, error, retry: () => setAttempt((value) => value + 1) };
}

function Pulse({ className }: { className: string }) {
  return <span aria-hidden="true" className={`block animate-pulse rounded-lg bg-slate-100 ${className}`} />;
}

// The page's shape while the figures load: four course cards and the platoon table.
function CoursesSkeleton() {
  return (
    <div role="status" className="space-y-5" data-testid="courses-loading">
      <span className="sr-only">Yüklənir...</span>
      <Pulse className="h-4 w-full max-w-xl" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="rounded-[1.15rem] border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <Pulse className="h-6 w-24" />
            <Pulse className="mt-2 h-3 w-36" />
            <div className="mt-5 grid grid-cols-2 gap-3">
              <Pulse className="h-12" />
              <Pulse className="h-12" />
            </div>
            <Pulse className="mt-4 h-[86px]" />
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">
              <Pulse className="h-9" />
              <Pulse className="h-9" />
            </div>
          </div>
        ))}
      </div>
      <div className="work-surface space-y-2.5 p-4 sm:p-5">
        <Pulse className="mb-4 h-5 w-52" />
        {Array.from({ length: 7 }, (_, index) => <Pulse key={index} className="h-9" />)}
      </div>
    </div>
  );
}

// As tall as the loaded list's box: the list opened under the table is scrolled into view while it
// loads, and a shorter placeholder would leave the page too short to bring it to the top.
function TableSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" className="min-h-[max(16rem,calc(100dvh-21rem))] space-y-2 p-4">
      <span className="sr-only">Kursantlar yüklənir...</span>
      {Array.from({ length: rows }, (_, index) => <Pulse key={index} className="h-9" />)}
    </div>
  );
}

// Below this range the line keeps its slope honest: a change of a point or two stays a small rise
// instead of filling the whole height, as an automatic scale would draw it.
const MIN_TREND_SPAN = 4;

// A course's average score at the end of each of the last weeks: the home page's sparkline (one 2px
// line, the last week marked, weeks without scores left out), wide enough to read. The pointer picks
// the nearest week and the line above the chart names its score; without a pointer it shows the
// first and the last week.
function TrendChart({ points }: { points: CourseRow['trend'] }) {
  const [active, setActive] = useState<number | null>(null);
  const weeks = points.flatMap((point) => (point.score === null ? [] : [{ date: point.date, score: point.score }]));
  if (weeks.length < 2) {
    return (
      <div>
        <p className="text-[11px] font-medium text-slate-600">Orta bal · həftələr üzrə</p>
        <p className="mt-1.5 flex h-16 items-center justify-center rounded-lg bg-slate-50 text-xs text-meta">Dinamika üçün ən azı iki həftəlik bal lazımdır</p>
      </div>
    );
  }
  const scores = weeks.map((week) => week.score);
  let low = Math.min(...scores);
  let high = Math.max(...scores);
  if (high - low < MIN_TREND_SPAN) {
    const middle = (high + low) / 2;
    low = middle - MIN_TREND_SPAN / 2;
    high = middle + MIN_TREND_SPAN / 2;
  }
  const lastIndex = weeks.length - 1;
  const first = weeks[0];
  const last = weeks[lastIndex];
  // Positions are percents of the box, so the chart takes the card's width; the margins keep the
  // dots inside it.
  const x = (index: number) => 3 + (index * 94) / lastIndex;
  const y = (score: number) => 12 + (1 - (score - low) / (high - low)) * 76;
  const path = weeks.map((week, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)},${y(week.score).toFixed(2)}`).join(' ');
  const shown = active === null ? null : weeks[active];
  const pick = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * 100;
    setActive(Math.max(0, Math.min(lastIndex, Math.round(((at - 3) / 94) * lastIndex))));
  };
  const dot = (index: number, size: string) => (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-hover ring-2 ring-white ${size}`}
      style={{ left: `${x(index)}%`, top: `${y(weeks[index].score)}%` }}
    />
  );
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-[11px]">
        <span className="font-medium text-slate-600">Orta bal · son {weeks.length} həftə</span>
        <span className="whitespace-nowrap tabular-nums text-slate-600">
          {shown ? (
            <>
              <b className="font-semibold text-slate-900">{shown.score}</b> · {formatDate(shown.date)}
            </>
          ) : (
            <>
              {first.score} → <b className="font-semibold text-slate-900">{last.score}</b>
            </>
          )}
        </span>
      </div>
      <div
        role="img"
        aria-label={`Son ${weeks.length} həftədə orta bal: ${first.score} → ${last.score}`}
        onPointerMove={pick}
        onPointerDown={pick}
        // A finger lifts as soon as it taps, so on touch screens the chosen week stays named.
        onPointerLeave={(event) => event.pointerType !== 'touch' && setActive(null)}
        className="relative mt-1.5 h-16 touch-pan-y"
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
          <line x1="0" y1="100" x2="100" y2="100" className="stroke-slate-200" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <path d={path} fill="none" className="stroke-brand-hover" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {active !== null && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-slate-300" style={{ left: `${x(active)}%` }} />
        )}
        {dot(lastIndex, 'size-2.5')}
        {active !== null && active !== lastIndex && dot(active, 'size-2')}
      </div>
    </div>
  );
}

// A count at the foot of a course card, tinted like the home page's attention cards when not zero.
function CardCount({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: number; tone: 'danger' | 'warning' }) {
  const tile = value === 0 ? 'bg-slate-100 text-slate-400' : tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning';
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${tile}`}>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className={`block text-base font-bold leading-tight ${value ? 'text-slate-900' : 'text-meta'}`}>{value}</span>
        <span className="block truncate text-[11px] text-slate-600">{label}</span>
      </span>
    </div>
  );
}

// A course at a glance. The whole card chooses the course whose platoons are listed under the
// cards; the course name is the button for the keyboard.
function CourseCard({ row, since, selected, onSelect }: { row: CourseRow; since: string; selected: boolean; onSelect: () => void }) {
  return (
    <article
      onClick={onSelect}
      data-testid={`course-card-${row.course}`}
      className={`flex min-w-0 cursor-pointer flex-col rounded-[1.15rem] border bg-white p-4 shadow-sm transition-[border-color,box-shadow] sm:p-5 ${selected ? 'border-brand ring-1 ring-brand' : 'border-slate-200 hover:border-slate-400'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="leading-tight">
            {/* Buttons take their font from the base styles, not from the heading. */}
            <button
              type="button"
              aria-pressed={selected}
              onClick={(event) => {
                event.stopPropagation();
                onSelect();
              }}
              className="text-left text-lg font-bold leading-tight text-slate-900"
            >
              {ordinal(row.course)} kurs
            </button>
          </h3>
          <p className="mt-1 text-xs text-slate-600">{row.students} kursant · {row.teams} taqım</p>
        </div>
        <span aria-hidden="true" className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${selected ? 'bg-brand text-white' : 'bg-brand-soft text-brand'}`}>
          {selected ? <Check className="h-4 w-4" /> : <Layers className="h-4 w-4" />}
        </span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-slate-600" title={SCORE_TITLE}>Orta bal (100)</p>
          <p className="mt-0.5">
            <span className="text-2xl font-bold tracking-tight text-slate-900">{row.averageScore ?? '—'}</span>
            <ScoreGain now={row.averageScore} before={row.averageScoreWeekAgo} since={since} />
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-slate-600">Davamiyyət</p>
          <p className="mt-0.5">
            {row.attendanceRate === null ? (
              <span className="text-2xl font-bold text-meta">—</span>
            ) : (
              <span className={`text-2xl font-bold tracking-tight ${rateTone(row.attendanceRate)}`}>
                <RateIcon rate={row.attendanceRate} />
                {row.attendanceRate}%
              </span>
            )}
            <WeekRate semester={row.attendanceRate} week={row.attendanceRateLastWeek} since={since} />
          </p>
        </div>
      </div>
      <div className="mt-4">
        <TrendChart points={row.trend} />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">
        <CardCount icon={UserRoundX} label="Risk qrupu" value={row.risk} tone="danger" />
        <CardCount icon={ClipboardX} label="Doldurulmamış dərs" value={row.unfilled} tone="warning" />
      </div>
    </article>
  );
}

// "ən zəif" / "ən yaxşı" next to a platoon: the words carry the meaning, the colour repeats it. In a
// narrow table the chip moves under the platoon's name instead of widening the column.
function RankChip({ tone }: { tone: 'danger' | 'success' }) {
  return tone === 'danger' ? (
    <span title="Kursda orta balı ən aşağı olan taqımlardan biri" className="ml-2 inline-block whitespace-nowrap rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-[10px] font-semibold leading-tight text-danger-strong">
      ən zəif
    </span>
  ) : (
    <span title="Kursda orta balı ən yüksək olan taqımlardan biri" className="ml-2 inline-block whitespace-nowrap rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[10px] font-semibold leading-tight text-success-strong">
      ən yaxşı
    </span>
  );
}

// The server words a risk reason as "<fənn>: orta qiymət <n>" or "<n> dərsdə üzürsüz iştirak
// etməyib". Unexcused absences come first, then the subjects from the lowest average up, so the
// most urgent reasons are the ones shown before "+N".
const LOW_AVERAGE = /: orta qiymət ([\d.]+)$/;
const REASONS_SHOWN = 3;
const reasonWeight = (reason: string) => {
  const match = LOW_AVERAGE.exec(reason);
  return match ? Number(match[1]) : -1;
};

function ReasonChips({ reasons }: { reasons: string[] }) {
  const [all, setAll] = useState(false);
  if (!reasons.length) return <span className="text-meta">—</span>;
  const ordered = [...reasons].sort((a, b) => reasonWeight(a) - reasonWeight(b));
  // One more chip takes the room of the "+1" button, so a single hidden reason is shown instead.
  const folded = ordered.length > REASONS_SHOWN + 1;
  const shown = folded && !all ? ordered.slice(0, REASONS_SHOWN) : ordered;
  return (
    <span className="flex flex-wrap gap-1.5">
      {shown.map((reason) => (
        <span key={reason} className="rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger-strong [overflow-wrap:normal]">
          {reason}
        </span>
      ))}
      {folded && (
        <button
          type="button"
          onClick={() => setAll((value) => !value)}
          aria-expanded={all}
          title={all ? undefined : ordered.slice(REASONS_SHOWN).join('\n')}
          className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold leading-normal text-slate-700 hover:bg-slate-100 hover:text-slate-900"
        >
          {all ? 'Az göstər' : `+${ordered.length - REASONS_SHOWN} səbəb`}
        </button>
      )}
    </span>
  );
}

// The platoon's own line from the table, repeated over its cadets: on a narrow screen the table is
// far above the list.
function PlatoonFigures({ row, since }: { row: TeamRow; since: string }) {
  const item = (label: string, value: ReactNode) => (
    <div className="min-w-0">
      <p className="text-[11px] text-slate-600">{label}</p>
      <p className="mt-0.5 whitespace-nowrap text-sm">{value}</p>
    </div>
  );
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:grid-cols-4 sm:px-5">
      {item(
        'Orta bal (100)',
        <>
          <span className="font-bold text-slate-900">{row.averageScore ?? '—'}</span>
          <ScoreGain now={row.averageScore} before={row.averageScoreWeekAgo} since={since} />
        </>
      )}
      {item(
        'Davamiyyət',
        <>
          {row.attendanceRate === null ? <span className="text-meta">—</span> : <AttendanceRate rate={row.attendanceRate} />}
          <WeekRate semester={row.attendanceRate} week={row.attendanceRateLastWeek} since={since} />
        </>
      )}
      {item('Risk qrupu', <span className={row.risk ? 'font-semibold text-danger' : 'text-meta'}>{row.risk}</span>)}
      {item('Doldurulmamış dərs', <span className={row.unfilled ? 'font-semibold text-warning-strong' : 'text-meta'}>{row.unfilled}</span>)}
    </div>
  );
}

// The platoon's curriculum so far (its MTP hours against its timetable) and the coming events of
// its course's calendar.
function PlatoonPlan({ course, team, today }: { course: number; team: number; today: string }) {
  const [plan, setPlan] = useState<CurriculumResponse | null>(null);
  const events = useCalendarEvents().filter((event) => event.end >= today && (event.courses.length === 0 || event.courses.includes(course))).slice(0, 3);
  useEffect(() => {
    let alive = true;
    setPlan(null);
    fetchCurriculum(course, team).then((response) => alive && setPlan(response)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [course, team]);
  const planned = plan?.subjects.reduce((sum, row) => sum + (row.planned?.total || 0), 0) || 0;
  const held = plan?.subjects.reduce((sum, row) => sum + row.held.total, 0) || 0;
  const short = (plan?.subjects || []).filter((row) => row.planned && row.scheduled.total < row.planned.total - 2);
  const pace = plan?.weeks.total ? Math.round((plan.weeks.current / plan.weeks.total) * 100) : 0;
  return (
    <div className="grid gap-3 border-b border-slate-200 px-4 py-3 text-xs sm:grid-cols-2 sm:px-5" data-testid="platoon-plan">
      <div>
        <p className="flex items-center gap-1.5 font-semibold text-slate-800"><BookOpenCheck className="h-3.5 w-3.5 text-brand" aria-hidden="true" />Tədris planı</p>
        {plan ? (
          <>
            <p className="mt-1 text-slate-700"><b className="tabular-nums text-slate-900">{Math.round(held)}</b> / {planned} saat keçilib · <b className="tabular-nums text-slate-900">{planned ? Math.round((held / planned) * 100) : 0}%</b> <span className="text-meta">(semestrin {pace}%-i)</span></p>
            {short.length > 0 ? (
              <p className="mt-1 text-warning-strong">Cədvəldə plandan az: {short.slice(0, 3).map((row) => `${row.subject} (${row.scheduled.total}/${row.planned!.total})`).join(', ')}{short.length > 3 ? ` +${short.length - 3}` : ''}</p>
            ) : <p className="mt-1 text-success">Cədvəl MTP saatlarını tam əhatə edir</p>}
          </>
        ) : <p className="mt-1 text-meta">Hesablanır...</p>}
      </div>
      <div>
        <p className="flex items-center gap-1.5 font-semibold text-slate-800"><CalendarDays className="h-3.5 w-3.5 text-brand" aria-hidden="true" />Yaxın tədbirlər</p>
        {events.length ? (
          <ul className="mt-1 space-y-0.5 text-slate-700">
            {events.map((event) => <li key={`${event.start}-${event.name}`}><b className="tabular-nums">{formatDate(event.start).slice(0, 5)}</b> · {event.name}{event.courses.length === 0 ? '' : ` (${eventCourses(event)})`}</li>)}
          </ul>
        ) : <p className="mt-1 text-meta">Semestrin sonuna qədər tədbir yoxdur</p>}
      </div>
    </div>
  );
}

// The cadets of one platoon, opened from the table. The list is loaded once per visit and kept in
// the cache, so going back to a platoon shows it at once.
function PlatoonCadets({ course, team, figures, since, today, filter, cache, onFilterChange, onClose }: {
  course: number;
  team: number;
  figures: TeamRow | null;
  since: string;
  today: string;
  filter: CadetFilter;
  cache: Map<string, PlatoonOverview>;
  onFilterChange: (filter: CadetFilter) => void;
  onClose: () => void;
}) {
  const cacheKey = `${course}:${team}`;
  const [data, setData] = useState<PlatoonOverview | null>(() => cache.get(cacheKey) || null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [sort, setSort] = useState<Sort<CadetKey>>({ key: 'averageScore', dir: 'asc' });
  const [exporting, setExporting] = useState(false);
  const profile = useCadetProfile();

  useEffect(() => {
    if (cache.has(cacheKey)) return;
    let cancelled = false;
    setError('');
    fetchPlatoonOverview(course, team)
      .then((result) => {
        if (cancelled) return;
        cache.set(cacheKey, result);
        setData(result);
      })
      .catch((loadError) => {
        if (!cancelled) setError(messageOf(loadError, 'Taqımın kursantları yüklənmədi'));
      });
    return () => {
      cancelled = true;
    };
  }, [cache, cacheKey, course, team, attempt]);

  const cadets = data?.students || [];
  const riskCount = cadets.filter((cadet) => cadet.riskReasons.length > 0).length;
  const socialCount = cadets.filter((cadet) => needsSocialAttention(cadet.family)).length;
  const rows = cadets
    .filter((cadet) => filter === 'all' || (filter === 'risk' ? cadet.riskReasons.length > 0 : needsSocialAttention(cadet.family)))
    .sort((a, b) => compareValues(CADET_VALUE[sort.key](a), CADET_VALUE[sort.key](b), sort.dir) || a.studentName.localeCompare(b.studentName, 'az'));

  const exportCadets = async (format: 'pdf' | 'excel') => {
    setExporting(true);
    await saveTable(
      {
        title: place(course, team),
        subtitle: [
          filter === 'risk' ? 'Risk qrupundakı kursantlar' : filter === 'social' ? 'Sosial vəziyyət üzrə kursantlar' : 'Kursantlar',
          data ? semesterText(data.semester, today) || `Cari semestr: ${formatDate(data.range.startDate)} — ${formatDate(today)}` : '',
        ].filter(Boolean).join(' · '),
        columns: ['Kursant', 'Vəsiqə', 'Orta bal (100)', 'Davamiyyət', 'Risk səbəbləri', 'Ailə vəziyyəti', 'Himayə'],
        rows: rows.map((cadet) => [
          cadet.studentName,
          cadet.studentNumber,
          cadet.averageScore,
          cadet.attendanceRate === null ? '' : `${cadet.attendanceRate}%`,
          cadet.riskReasons.join('; '),
          familyLabel(cadet.family),
          guardianLabel(cadet.family),
        ]),
        fileBase: `${course}-kurs-${team}-taqim-kursantlar`,
      },
      format
    );
    setExporting(false);
  };

  const sortTh = (key: CadetKey, label: string, hint?: string) => (
    <SortableTh label={label} hint={hint} active={sort.key === key} dir={sort.dir} onClick={() => setSort((previous) => nextSort(previous, key, CADET_FIRST))} />
  );

  let body: ReactNode;
  if (error) {
    body = (
      <div className="p-4">
        <WorkspaceNotice
          action={
            <button type="button" onClick={() => setAttempt((value) => value + 1)} className={workButton}>
              <RefreshCw className="h-4 w-4" />
              Yenidən cəhd et
            </button>
          }
        >
          {error}
        </WorkspaceNotice>
      </div>
    );
  } else if (!data) {
    body = <TableSkeleton rows={6} />;
  } else if (rows.length === 0) {
    body = filter !== 'all' && cadets.length > 0 ? (
      <WorkspaceEmpty
        icon={Check}
        title={filter === 'risk' ? 'Risk qrupunda kursant yoxdur' : 'Natamam ailədən və ya himayədə kursant yoxdur'}
        action={<button type="button" onClick={() => onFilterChange('all')} className={linkButton}>Bütün kursantlar</button>}
      />
    ) : (
      <WorkspaceEmpty icon={Users} title="Taqımda kursant yoxdur" />
    );
  } else {
    // On a phone the table scrolls sideways anyway, so it is made wide enough for the reason chips
    // to stay on one or two lines instead of turning each row into a tall column of chips.
    body = (
      <table className="w-full min-w-[760px] text-sm sm:min-w-[640px]">
        <thead className="sticky top-0 z-10 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]">
          <tr>
            {sortTh('studentName', 'Kursant')}
            {sortTh('studentNumber', 'Vəsiqə')}
            {sortTh('averageScore', 'Orta bal (100)', SCORE_TITLE)}
            {sortTh('attendanceRate', 'Davamiyyət')}
            {sortTh('risk', 'Risk səbəbləri')}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((cadet) => (
            <tr key={cadet.studentId} className="align-top hover:bg-slate-50">
              <td className={cell}>
                <button
                  type="button"
                  onClick={() => void profile.open(cadet.studentId)}
                  className="whitespace-nowrap text-left text-sm font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover"
                >
                  {cadet.studentName}
                </button>
                {needsSocialAttention(cadet.family) && (
                  <span className="mt-1 block w-fit rounded bg-warning-soft px-1.5 py-px text-[10px] font-semibold text-warning-strong" title={[familyLabel(cadet.family), guardianLabel(cadet.family), cadet.family?.note].filter(Boolean).join(' · ')}>
                    {[cadet.family?.status && cadet.family.status !== 'tam' ? (cadet.family.status === 'valideynsiz' ? 'Valideynsiz' : 'Natamam ailə') : '', cadet.family?.guardian ? 'Himayədə' : ''].filter(Boolean).join(' · ')}
                  </span>
                )}
              </td>
              <td className={`${cell} whitespace-nowrap tabular-nums text-slate-700`}>{cadet.studentNumber || '—'}</td>
              <td className={`${cell} font-semibold tabular-nums text-slate-900`}>{cadet.averageScore ?? '—'}</td>
              <td className={`${cell} whitespace-nowrap text-slate-700`}>
                {cadet.attendanceRate === null ? <span className="text-meta">—</span> : <AttendanceRate rate={cadet.attendanceRate} />}
              </td>
              <td className={cell}>
                <ReasonChips reasons={cadet.riskReasons} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <section id="platoon-cadets" aria-labelledby="platoon-cadets-title" className="work-surface overflow-hidden" data-testid="platoon-cadets">
      {profile.dialog}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h3 id="platoon-cadets-title" className="text-base font-bold text-slate-900">{place(course, team)}</h3>
          <p className="mt-1 text-xs text-slate-600">{data ? `${cadets.length} kursant` : 'Kursantlar yüklənir...'} · kursantın adına basın — profili açılır</p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <ExportMenu label={exporting ? 'Hazırlanır...' : 'İxrac'} disabled={exporting || rows.length === 0} onExport={(format) => void exportCadets(format)} />
          <button
            type="button"
            onClick={onClose}
            aria-label="Kursantların siyahısını bağla"
            title="Bağla"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {figures && <PlatoonFigures row={figures} since={since} />}
      <PlatoonPlan course={course} team={team} today={today} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 sm:px-5">
        <div role="group" aria-label="Göstərilən kursantlar" className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => onFilterChange('all')} className={chipButton(filter === 'all')}>
            <Users className="h-3.5 w-3.5" />
            Hamısı <span className="tabular-nums">{data ? cadets.length : '...'}</span>
          </button>
          <button type="button" aria-pressed={filter === 'risk'} onClick={() => onFilterChange('risk')} className={chipButton(filter === 'risk')}>
            <UserRoundX className="h-3.5 w-3.5" />
            Risk qrupu <span className="tabular-nums">{data ? riskCount : '...'}</span>
          </button>
          <button type="button" aria-pressed={filter === 'social'} onClick={() => onFilterChange('social')} className={chipButton(filter === 'social')}>
            <HeartHandshake className="h-3.5 w-3.5" />
            Sosial vəziyyət <span className="tabular-nums">{data ? socialCount : '...'}</span>
          </button>
        </div>
        {sort.key === 'averageScore' && sort.dir === 'asc' && <span className="text-[11px] text-slate-600">Ən aşağı baldan yuxarıya</span>}
      </div>
      {/* Short enough for the whole list to stay on screen while it sticks beside the table. */}
      <div className="max-h-[max(16rem,calc(100dvh-21rem))] overflow-auto">{body}</div>
    </section>
  );
}

// The chosen course's platoons with a search by number and quick orders, and the cadets of the
// platoon opened from the table.
function CoursePlatoons({ overview, course }: { overview: LeadershipOverview; course: CourseRow }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort<TeamKey>>({ key: 'team', dir: 'asc' });
  const [open, setOpen] = useState<OpenPlatoon | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [exporting, setExporting] = useState(false);
  const [cache] = useState(() => new Map<string, PlatoonOverview>());
  const panelRef = useRef<HTMLDivElement>(null);
  // The search and the order stay when another course is chosen; the open platoon belongs to its
  // course and closes.
  const opened = open && open.course === course.course ? open : null;

  const teams = useMemo(() => overview.teams.filter((row) => row.course === course.course), [overview, course.course]);
  const ends = useMemo(() => rankEnds(teams), [teams]);
  // Each platoon's birləşmə (lecture group) and the İT platoons, as the teachers' journal groups them.
  const platoonGroups = usePlatoonGroups(course.course, teams.map((row) => row.team));
  const groupOf = useMemo(() => new Map(platoonGroups.flatMap((group) => group.teams.map((team) => [Number(team), group] as const))), [platoonGroups]);
  // "3", "3-cü", "3, 7 12": every platoon whose number starts with one of the typed numbers.
  const wanted = query.split(/[\s,;]+/).map((part) => part.replace(/\D/g, '')).filter(Boolean);
  const rows = teams
    .filter((row) => wanted.length === 0 || wanted.some((part) => String(row.team).startsWith(part)))
    .sort((a, b) => compareValues(TEAM_VALUE[sort.key](a), TEAM_VALUE[sort.key](b), sort.dir) || a.team - b.team);

  const openKey = opened ? `${opened.course}:${opened.team}:${opened.filter}` : '';
  useEffect(() => {
    const panel = panelRef.current;
    if (!openKey || !panel) return;
    // Under the table (narrow screens) the list opens out of sight, so it is brought into view;
    // beside the table it is already on screen and nothing moves.
    if (panel.getBoundingClientRect().top > window.innerHeight - 160) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [openKey]);

  const openPlatoon = (team: number, filter: CadetFilter) =>
    setOpen((previous) => {
      const same = Boolean(previous && previous.course === course.course && previous.team === team);
      // A second click on the platoon closes its list; its risk count only narrows the list.
      return same && filter === 'all' ? null : { course: course.course, team, filter };
    });

  const exportPlatoons = async (format: 'pdf' | 'excel') => {
    setExporting(true);
    await saveTable(
      {
        title: `${ordinal(course.course)} kurs — taqımlar`,
        subtitle: [
          semesterText(overview.semester, overview.today) || `Cari semestr: ${formatDate(overview.range.startDate)} — ${formatDate(overview.today)}`,
          `Dəyişmə: son tədris həftəsi (${formatDate(overview.weekAgo)} tarixindən)`,
          wanted.length ? `Taqımlar: ${wanted.join(', ')}` : '',
        ].filter(Boolean).join(' · '),
        columns: ['Taqım', ...FIGURE_COLUMNS],
        rows: [...rows.map((row) => figuresLine(`${ordinal(row.team)} taqım`, row)), figuresLine('Kurs üzrə', course)],
        fileBase: `${course.course}-kurs-taqimlar-${overview.today}`,
      },
      format
    );
    setExporting(false);
  };

  const sortTh = (key: TeamKey, label: string, hint?: string) => (
    <SortableTh label={label} hint={hint} active={sort.key === key} dir={sort.dir} onClick={() => setSort((previous) => nextSort(previous, key, TEAM_FIRST))} />
  );

  return (
    <div className="@container">
      <DrillDialog drill={drill} onClose={() => setDrill(null)} />
      {/* The cadets go beside the table only where both tables fit without scrolling sideways
          (the menu open on a 1770px screen is enough); otherwise they open under it. */}
      <div className="grid items-start gap-5 @min-[88rem]:grid-cols-[minmax(0,7fr)_minmax(0,6fr)]">
        <section aria-labelledby="course-platoons-title" className="work-surface min-w-0 overflow-hidden" data-testid="course-platoons">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="min-w-0">
              <h3 id="course-platoons-title" className="flex flex-wrap items-center gap-1.5 text-base font-bold text-slate-900">
                {ordinal(course.course)} kurs — taqımlar
                <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-700">{teams.length}</span>
                <HelpHint label="Cədvəl haqqında">
                  {SCORE_HINT}
                  <span className="mt-1.5 block"><b className="text-slate-800">+N bal / həftə</b> — son tədris həftəsində toplanan bal; <b className="text-slate-800">son həftə</b> — həmin həftənin öz davamiyyəti.</span>
                  <span className="mt-1.5 block"><b className="text-slate-800">Risk qrupu</b> — semestr imtahanına buraxılması təhlükədə olanlar: imkanı qalmayan və ya indiki templə çatmayan.</span>
                  <span className="mt-1.5 block"><b className="text-slate-800">ən zəif / ən yaxşı</b> — kursda orta balı ən aşağı və ən yüksək olan taqımlar.</span>
                  <span className="mt-1.5 block">Taqıma basın — kursantları açılır; risk sayına basın — risk qrupundakı kursantlar; doldurulmamış dərs sayına basın — dərslərin siyahısı.</span>
                </HelpHint>
              </h3>
              <p className="mt-1 text-xs text-slate-600">Taqıma basın — kursantları açılır. Sütun başlığına basın — sıralanır.</p>
            </div>
            <div className="ml-auto">
              <ExportMenu label={exporting ? 'Hazırlanır...' : 'İxrac'} disabled={exporting || rows.length === 0} onExport={(format) => void exportPlatoons(format)} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
            <label className="relative block w-full sm:w-64">
              <span className="sr-only">Taqım nömrəsi ilə axtarış</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                inputMode="numeric"
                placeholder="Taqım nömrəsi: 3 və ya 3, 7"
                className={`${workInput} pl-9 pr-9`}
                data-testid="platoon-search"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Axtarışı təmizlə"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </label>
            <div role="group" aria-label="Tez sıralama" className="flex flex-wrap gap-1.5">
              {QUICK_SORTS.map(({ key, label, icon: Icon, sort: preset }) => {
                const active = sort.key === preset.key && sort.dir === preset.dir;
                return (
                  <button key={key} type="button" aria-pressed={active} onClick={() => setSort(preset)} className={chipButton(active)}>
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                );
              })}
            </div>
            <span role="status" className="ml-auto text-[11px] text-slate-600">
              {wanted.length ? `${rows.length} / ${teams.length} taqım` : `${teams.length} taqım`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="border-b border-slate-300 bg-slate-100">
                <tr>
                  {sortTh('team', 'Taqım')}
                  {sortTh('students', 'Kursant')}
                  {sortTh('averageScore', 'Orta bal (100)', SCORE_TITLE)}
                  {sortTh('attendanceRate', 'Davamiyyət')}
                  {sortTh('risk', 'Risk qrupu')}
                  {sortTh('unfilled', 'Doldurulmamış dərs')}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <WorkspaceEmpty
                        icon={Search}
                        title="Bu nömrə ilə taqım yoxdur"
                        description="Nömrəni dəyişin və ya axtarışı təmizləyin."
                        action={<button type="button" onClick={() => setQuery('')} className={linkButton}>Axtarışı təmizlə</button>}
                      />
                    </td>
                  </tr>
                ) : (
                  rows.map((row, position) => {
                    const isOpen = opened?.team === row.team;
                    const weakest = ends.weakest.has(row.team);
                    const best = ends.best.has(row.team);
                    const group = groupOf.get(row.team);
                    // In platoon order the birləşmələr read as sections, the İT platoons last.
                    const heading = sort.key === 'team' && group && (group.teams.length > 1 || group.it) && group !== groupOf.get(rows[position - 1]?.team ?? -1) ? group : null;
                    return (
                      <Fragment key={row.team}>
                      {heading && (
                        <tr className="bg-slate-50" data-testid="platoon-group-heading">
                          <th colSpan={6} scope="colgroup" className={`px-4 py-1.5 text-left text-[10px] font-bold uppercase tracking-[0.12em] ${heading.it ? 'text-brand' : 'text-meta'}`}>
                            {heading.it ? 'İT ixtisası' : `Birləşmə: ${heading.label}`}
                          </th>
                        </tr>
                      )}
                      <tr
                        key={row.team}
                        onClick={() => openPlatoon(row.team, 'all')}
                        className={`cursor-pointer ${isOpen ? 'bg-brand-soft shadow-[inset_3px_0_0_var(--color-brand)]' : 'hover:bg-slate-200'}`}
                        data-testid={`platoon-row-${row.team}`}
                      >
                        <td className={cell}>
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={isOpen ? 'platoon-cadets' : undefined}
                            onClick={(event) => {
                              event.stopPropagation();
                              openPlatoon(row.team, 'all');
                            }}
                            className="whitespace-nowrap text-sm font-semibold text-brand-hover underline decoration-dotted decoration-brand-hover/40 underline-offset-4 hover:text-brand hover:decoration-solid hover:decoration-brand-hover"
                          >
                            {ordinal(row.team)} taqım
                          </button>
                          {group?.it && <ItTag className="ml-1.5" />}
                          {weakest && <RankChip tone="danger" />}
                          {best && <RankChip tone="success" />}
                        </td>
                        <td className={`${cell} tabular-nums text-slate-700`}>{row.students}</td>
                        <td className={`${cell} whitespace-nowrap`}>
                          <span className={`font-semibold tabular-nums ${weakest ? 'text-danger' : best ? 'text-success' : 'text-slate-900'}`}>{row.averageScore ?? '—'}</span>
                          <ScoreGain now={row.averageScore} before={row.averageScoreWeekAgo} since={overview.weekAgo} />
                        </td>
                        <td className={`${cell} whitespace-nowrap text-slate-700`}>
                          {row.attendanceRate === null ? <span className="text-meta">—</span> : <AttendanceRate rate={row.attendanceRate} />}
                          <WeekRate semester={row.attendanceRate} week={row.attendanceRateLastWeek} since={overview.weekAgo} />
                        </td>
                        <td className={cell}>
                          <CountButton value={row.risk} tone="text-danger" label={`Risk qrupu: ${place(course.course, row.team)}`} onOpen={() => openPlatoon(row.team, 'risk')} />
                        </td>
                        <td className={cell}>
                          <CountButton
                            value={row.unfilled}
                            tone="text-warning-strong"
                            label={`Doldurulmamış dərslər: ${place(course.course, row.team)}`}
                            onOpen={() => setDrill({ kind: 'unfilled', course: course.course, team: row.team })}
                          />
                        </td>
                      </tr>
                      </Fragment>
                    );
                  })
                )}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 bg-slate-50">
                <tr>
                  <td className={`${cell} whitespace-nowrap font-bold text-slate-900`}>
                    Kurs üzrə <span className="text-xs font-normal text-meta">{course.teams} taqım</span>
                  </td>
                  <FiguresCells row={course} since={overview.weekAgo} bold />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <div ref={panelRef} className="min-w-0 scroll-mt-4 @min-[88rem]:sticky @min-[88rem]:top-4">
          {opened ? (
            <PlatoonCadets
              key={`${opened.course}:${opened.team}`}
              course={opened.course}
              team={opened.team}
              figures={teams.find((row) => row.team === opened.team) || null}
              since={overview.weekAgo}
              today={overview.today}
              filter={opened.filter}
              cache={cache}
              onFilterChange={(filter) => setOpen({ ...opened, filter })}
              onClose={() => setOpen(null)}
            />
          ) : (
            <div className="work-surface hidden @min-[88rem]:block">
              <WorkspaceEmpty icon={Users} title="Taqım seçin" description="Cədvəldə taqıma basın — kursantları burada açılır: orta bal, davamiyyət və risk səbəbləri." />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function CoursesPanel({ role, initialCourse }: { role: Role; initialCourse?: number }) {
  const { overview, error, retry } = useOverview();
  // A course opened from the home page starts chosen.
  const [chosen, setChosen] = useState<number | null>(initialCourse ?? null);

  if (error) {
    return (
      <WorkspaceNotice
        action={
          <button type="button" onClick={retry} className={workButton}>
            <RefreshCw className="h-4 w-4" />
            Yenidən cəhd et
          </button>
        }
      >
        {error}
      </WorkspaceNotice>
    );
  }
  if (!overview) return <CoursesSkeleton />;
  // The first course is chosen until another card is clicked.
  const course = overview.courses.find((row) => row.course === chosen) || overview.courses[0];
  if (!course) {
    return (
      <section className="work-surface">
        <WorkspaceEmpty
          icon={Layers}
          title={role === 'inspector' ? 'Təhkim olunmuş kurslarda kursant yoxdur' : 'Hələ kursant yoxdur'}
          description={
            role === 'inspector'
              ? 'Kurs təhkim olunduqda onun taqımları və göstəriciləri burada görünəcək.'
              : 'Kursantlar əlavə olunduqda kurslar, taqımlar və onların göstəriciləri burada görünəcək.'
          }
        />
      </section>
    );
  }
  return (
    <div className="space-y-5" data-testid="courses-panel">
      <p className="px-1 text-xs leading-relaxed text-slate-600">
        {semesterText(overview.semester, overview.today) || `Cari semestr: ${formatDate(overview.range.startDate)} — ${formatDate(overview.today)}`} · dəyişmə: son tədris həftəsi ({formatDate(overview.weekAgo)} tarixindən) ·{' '}
        {overview.courses.length} kurs, {overview.totals.teams} taqım, {overview.totals.students} kursant
      </p>
      <div role="group" aria-label="Kurslar" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {overview.courses.map((row) => (
          <CourseCard key={row.course} row={row} since={overview.weekAgo} selected={row.course === course.course} onSelect={() => setChosen(row.course)} />
        ))}
      </div>
      <CoursePlatoons overview={overview} course={course} />
      <CompareUnits overview={overview} />
    </div>
  );
}
