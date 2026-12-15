import { Fragment, useEffect, useState, type ComponentType } from 'react';
import { ArrowRight, ChevronDown, ChevronRight, ClipboardX, Download, FileDown, FileText, FileWarning, HelpCircle, Inbox, UserRoundX } from 'lucide-react';
import { toast } from 'sonner';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { fetchLeadershipOverview, type LeadershipOverview, type OverviewFigures } from '@/app/lib/statistics-api';
import { exportTableAsPdf } from '@/app/lib/table-export';
import { saveXlsx } from '@/app/lib/download';
import { fetchAuditLog, type AuditEntry } from '@/app/lib/audit-api';
import { academicTerm } from '@/app/components/exams/exam-protocol';
import { DrillDialog, useCadetProfile, type Drill } from '@/app/components/overview-drilldown';
import { AttendanceRate, useDismiss } from '@/app/components/extract-shared';
import { formatScheduleTeacherLabel } from '@/app/lib/schedule-teacher-label';
import { semesterText } from '@/app/lib/semester';

const WEEKDAYS = ['bazar', 'bazar ertəsi', 'çərşənbə axşamı', 'çərşənbə', 'cümə axşamı', 'cümə', 'şənbə'];

// Reread every few minutes while the page is in view, so a screen left open shows the day as it goes.
// Background reads do not count as the user's activity: an open page does not keep a session alive.
const OVERVIEW_REFRESH_MS = 5 * 60_000;

export function useLeadershipOverview() {
  const [overview, setOverview] = useState<LeadershipOverview | null>(null);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchLeadershipOverview()
      .then((data) => {
        if (cancelled) return;
        setOverview(data);
        setError('');
        setUpdatedAt(new Date());
      })
      .catch((loadError) => !cancelled && setError(loadError instanceof Error ? loadError.message : 'Məlumatlar yüklənmədi'));
    return () => {
      cancelled = true;
    };
  }, [version]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setVersion((value) => value + 1);
    }, OVERVIEW_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);
  return { overview, error, updatedAt, refresh: () => setVersion((value) => value + 1) };
}

export function todayLine(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(year, month - 1, day).getDay()];
  return `${formatDate(iso)}, ${weekday} · ${academicTerm(iso)}`;
}

type AttentionItem = {
  key: string;
  label: string;
  hint: string;
  value: number | null;
  icon: ComponentType<{ className?: string }>;
  tone: 'amber' | 'rose';
  onOpen: () => void;
};

// What needs a decision today: each card opens the place where it is handled.
export function AttentionRow({ items }: { items: AttentionItem[] }) {
  return (
    <section aria-label="Diqqət tələb edir" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => {
        const active = (item.value ?? 0) > 0;
        const tone = item.tone === 'rose' ? 'text-danger' : 'text-warning';
        return (
          <button
            key={item.key}
            type="button"
            onClick={item.onOpen}
            className="group flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50"
          >
            <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${active ? (item.tone === 'rose' ? 'bg-danger-soft' : 'bg-warning-soft') : 'bg-slate-100'}`}>
              <item.icon className={`h-5 w-5 ${active ? tone : 'text-slate-400'}`} />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block text-2xl font-bold leading-tight ${active ? 'text-slate-900' : 'text-meta'}`}>{item.value ?? '—'}</span>
              <span className="block text-sm font-semibold text-slate-800">{item.label}</span>
              <span className="block truncate text-xs text-slate-600">{item.hint}</span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition-colors group-hover:text-slate-600" />
          </button>
        );
      })}
    </section>
  );
}

export const attentionIcons = { Inbox, ClipboardX, UserRoundX, FileWarning };

const th = 'px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700';
const ROLE_LABELS: Record<string, string> = { admin: 'Rəhbərlik', inspector: 'İnspektor', teacher: 'Müəllim' };

function RecentActivity({ onOpenAudit }: { onOpenAudit?: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchAuditLog({ limit: 7 })
      .then((data) => !cancelled && setEntries(data.entries))
      .catch(() => !cancelled && setEntries([]));
    return () => {
      cancelled = true;
    };
  }, []);
  const time = (iso: string) => new Date(iso).toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit' });
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="recent-activity">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h3 className="font-bold text-slate-900">Son əməliyyatlar</h3>
        {onOpenAudit && (
          <button type="button" onClick={onOpenAudit} className="text-xs font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">
            Hamısı
          </button>
        )}
      </div>
      {entries === null ? (
        <p className="px-4 py-6 text-sm text-slate-600">Yüklənir...</p>
      ) : entries.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-600">Hələ əməliyyat yoxdur.</p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {entries.map((entry) => (
            <li key={entry.id} className="px-4 py-2.5 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className={`font-semibold ${entry.action === 'Uğursuz giriş cəhdi' ? 'text-danger' : 'text-slate-900'}`}>{entry.action}</span>
                <span className="shrink-0 text-xs text-meta">{formatDate(entry.at)} {time(entry.at)}</span>
              </div>
              <p className="truncate text-xs text-slate-600">
                {[
                  `${entry.actorName || entry.actorUsername}${entry.actorRole && ROLE_LABELS[entry.actorRole] ? ` (${ROLE_LABELS[entry.actorRole]})` : ''}`.trim(),
                  entry.target,
                ].filter(Boolean).join(' · ')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The 100-point score only grows during a semester, so its change is the points gained in the last
// teaching week, shown without a judgement. Attendance shows the last week's own rate beside the
// semester's, marked when it fell below it. Files use a plain hyphen: the PDF font has no "−".
export function scoreGain(now: number | null, before: number | null) {
  return now === null || before === null ? null : Math.round((now - before) * 10) / 10;
}
export const scoreGainText = (gain: number | null, forFile = false) =>
  gain === null ? '' : `${gain >= 0 ? '+' : forFile ? '-' : '−'}${Math.abs(gain)} bal son həftədə`;
export const weekRateText = (week: number | null | undefined) => (week === null || week === undefined ? '' : `son həftə ${week}%`);

export function ScoreGain({ now, before, since }: { now: number | null; before: number | null; since: string }) {
  const gain = scoreGain(now, before);
  if (gain === null) return null;
  return (
    <span className="ml-1.5 whitespace-nowrap text-[11px] font-semibold text-slate-600" title={`Son tədris həftəsində toplanan bal (${formatDate(since)} tarixində: ${before})`}>
      {gain >= 0 ? '+' : '−'}{Math.abs(gain)} bal / həftə
    </span>
  );
}

export function WeekRate({ semester, week, since }: { semester: number | null; week: number | null | undefined; since: string }) {
  if (week === null || week === undefined || semester === null) return null;
  const tone = week < semester - 0.5 ? 'text-danger' : week > semester + 0.5 ? 'text-success' : 'text-slate-600';
  return (
    <span className={`ml-1.5 whitespace-nowrap text-[11px] font-semibold ${tone}`} title={`Son tədris həftəsinin öz davamiyyəti (${formatDate(since)} tarixindən sonra); semestr üzrə: ${semester}%`}>
      {week < semester - 0.5 ? '▼ ' : week > semester + 0.5 ? '▲ ' : ''}son həftə {week}%
    </span>
  );
}

// Eight weeks of a course's average score: one 2px line, the last week marked, a tooltip per week.
function Sparkline({ points }: { points: Array<{ date: string; score: number | null }> }) {
  const values = points.filter((point) => point.score !== null) as Array<{ date: string; score: number }>;
  if (values.length < 2) return <span className="text-xs text-meta">—</span>;
  const width = 96;
  const height = 28;
  const pad = 4;
  const min = Math.min(...values.map((point) => point.score));
  const max = Math.max(...values.map((point) => point.score));
  const span = max - min || 1;
  const x = (index: number) => pad + (index * (width - pad * 2)) / (values.length - 1);
  const y = (score: number) => height - pad - ((score - min) / span) * (height - pad * 2);
  const path = values.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.score).toFixed(1)}`).join(' ');
  const last = values[values.length - 1];
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Son ${values.length} həftə: ${values[0].score} → ${last.score}`}
      className="overflow-visible"
    >
      <path d={path} fill="none" className="stroke-brand-hover" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(last.score)} r={3} className="fill-brand-hover stroke-white" strokeWidth={2} />
      {values.map((point, index) => (
        <rect key={point.date} x={x(index) - 6} y={0} width={12} height={height} fill="transparent">
          <title>{`${formatDate(point.date)}: ${point.score}`}</title>
        </rect>
      ))}
    </svg>
  );
}

// A count that opens its list; zero stays plain.
export function CountButton({ value, tone, label, onOpen }: { value: number; tone: string; label: string; onOpen: () => void }) {
  if (!value) return <span className="text-meta">0</span>;
  return (
    <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(); }} aria-label={label} className={`font-semibold underline decoration-dotted underline-offset-4 hover:decoration-solid ${tone}`}>
      {value}
    </button>
  );
}

const cell = 'px-4 py-2.5';

export function FiguresCells({
  row,
  since,
  bold = false,
  scope,
  onDrill,
}: {
  row: OverviewFigures;
  since: string;
  bold?: boolean;
  scope?: { course: number; team?: number };
  onDrill?: (drill: Drill) => void;
}) {
  const strong = bold ? 'font-bold text-slate-900' : 'text-slate-700';
  const where = scope ? (scope.team ? `${ordinal(scope.course)} kurs, ${ordinal(scope.team)} taqım` : `${ordinal(scope.course)} kurs`) : '';
  return (
    <>
      <td className={`${cell} ${strong}`}>{row.students}</td>
      <td className={`${cell} whitespace-nowrap ${bold ? 'font-bold text-slate-900' : 'font-semibold text-slate-900'}`}>
        {row.averageScore ?? '—'}
        <ScoreGain now={row.averageScore} before={row.averageScoreWeekAgo} since={since} />
      </td>
      <td className={`${cell} whitespace-nowrap ${strong}`}>
        {row.attendanceRate === null ? '—' : <AttendanceRate rate={row.attendanceRate} />}
        <WeekRate semester={row.attendanceRate} week={row.attendanceRateLastWeek} since={since} />
      </td>
      <td className={cell}>
        {scope && onDrill ? (
          <CountButton value={row.risk} tone="text-danger" label={`Risk qrupu: ${where}`} onOpen={() => onDrill({ kind: 'risk', ...scope })} />
        ) : (
          <span className={row.risk ? 'font-semibold text-danger' : 'text-meta'}>{row.risk}</span>
        )}
      </td>
      <td className={cell}>
        {scope && onDrill ? (
          <CountButton value={row.unfilled} tone="text-warning-strong" label={`Doldurulmamış dərslər: ${where}`} onOpen={() => onDrill({ kind: 'unfilled', ...scope })} />
        ) : (
          <span className={row.unfilled ? 'font-semibold text-warning-strong' : 'text-meta'}>{row.unfilled}</span>
        )}
      </td>
    </>
  );
}

function CourseTable({ overview, onDrill }: { overview: LeadershipOverview; onDrill: (drill: Drill) => void }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (course: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(course)) next.delete(course);
      else next.add(course);
      return next;
    });
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[680px] text-sm">
        <thead className="border-b border-slate-300 bg-slate-100">
          <tr>
            <th className={th}>Kurs / taqım</th>
            <th className={th}>Kursant</th>
            <th className={th} title="İmtahanaqədər bal (50) + semestr imtahanı (50)">Orta bal (100)</th>
            <th className={th}>Davamiyyət</th>
            <th className={th}>Risk qrupu</th>
            <th className={th}>Doldurulmamış dərs</th>
            <th className={th} title="Orta bal (100) son həftələr üzrə">Dinamika</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {overview.courses.map((row) => {
            const expanded = open.has(row.course);
            return (
              <Fragment key={row.course}>
                <tr className="cursor-pointer hover:bg-slate-200" onClick={() => toggle(row.course)}>
                  <td className={`${cell} whitespace-nowrap font-semibold text-slate-900`}>
                    <span className="inline-flex items-center gap-1.5">
                      {expanded ? <ChevronDown className="h-4 w-4 text-slate-600" /> : <ChevronRight className="h-4 w-4 text-slate-600" />}
                      <button type="button" aria-expanded={expanded} className="text-sm font-semibold" onClick={(event) => { event.stopPropagation(); toggle(row.course); }}>
                        {ordinal(row.course)} kurs
                      </button>
                      <span className="text-xs font-normal text-meta">{row.teams} taqım</span>
                    </span>
                  </td>
                  <FiguresCells row={row} since={overview.weekAgo} scope={{ course: row.course }} onDrill={onDrill} />
                  <td className={cell}><Sparkline points={row.trend} /></td>
                </tr>
                {expanded &&
                  overview.teams
                    .filter((team) => team.course === row.course)
                    .map((team) => (
                      <tr key={`${team.course}-${team.team}`} className="bg-slate-100 text-[13px]">
                        <td className={`${cell} pl-11`}>
                          <button
                            type="button"
                            onClick={() => onDrill({ kind: 'platoon', course: team.course, team: team.team })}
                            className="text-brand-hover underline decoration-dotted decoration-brand-hover/40 underline-offset-4 hover:text-brand hover:decoration-solid hover:decoration-brand-hover"
                          >
                            {ordinal(team.team)} taqım
                          </button>
                        </td>
                        <FiguresCells row={team} since={overview.weekAgo} scope={{ course: team.course, team: team.team }} onDrill={onDrill} />
                        <td className={cell} />
                      </tr>
                    ))}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot className="border-t-2 border-slate-200 bg-slate-50">
          <tr>
            <td className={`${cell} font-bold text-slate-900`}>Cəmi <span className="text-xs font-normal text-meta">{overview.totals.teams} taqım</span></td>
            <FiguresCells row={overview.totals} since={overview.weekAgo} bold />
            <td className={cell} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// The page as a report: one table (courses with their platoons) in PDF, three sheets in Excel.
function reportRows(overview: LeadershipOverview) {
  const line = (label: string, row: OverviewFigures) => [
    label,
    row.students,
    row.averageScore,
    scoreGainText(scoreGain(row.averageScore, row.averageScoreWeekAgo), true),
    row.attendanceRate === null ? '' : `${row.attendanceRate}%`,
    weekRateText(row.attendanceRateLastWeek),
    row.risk,
    row.unfilled,
  ];
  return {
    columns: ['Kurs / taqım', 'Kursant', 'Orta bal (100)', 'Dəyişmə', 'Davamiyyət', 'Dəyişmə', 'Risk qrupu', 'Doldurulmamış dərs'],
    courses: overview.courses.map((row) => line(`${ordinal(row.course)} kurs`, row)),
    teams: overview.teams.map((row) => line(`${ordinal(row.course)} kurs, ${ordinal(row.team)} taqım`, row)),
    combined: [
      ...overview.courses.flatMap((row) => [
        line(`${ordinal(row.course)} kurs`, row),
        ...overview.teams.filter((team) => team.course === row.course).map((team) => line(`   ${ordinal(team.team)} taqım`, team)),
      ]),
      line('Cəmi', overview.totals),
    ],
  };
}

function ReportMenu({ overview, attentionSummary }: { overview: LeadershipOverview; attentionSummary: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const title = 'Akademiya üzrə vəziyyət';
  const subtitle = `${todayLine(overview.today)} · Dəyişmə: son tədris həftəsi (${formatDate(overview.weekAgo)} tarixindən) · ${attentionSummary}`;
  const run = async (format: 'pdf' | 'excel') => {
    setOpen(false);
    const rows = reportRows(overview);
    try {
      setBusy(true);
      if (format === 'pdf') {
        await exportTableAsPdf({ title, subtitle, columns: rows.columns, rows: rows.combined, fileBase: `akademiya-veziyyet-${overview.today}` });
      } else {
        await saveXlsx(
          [
            {
              name: 'Xülasə',
              boldRows: [0],
              rows: [
                [title],
                ['Tarix', todayLine(overview.today)],
                ['Müqayisə tarixi', formatDate(overview.weekAgo)],
                ['Kursant', overview.totals.students],
                ['Taqım', overview.totals.teams],
                ['Orta bal (100)', overview.totals.averageScore],
                ['Davamiyyət', overview.totals.attendanceRate === null ? '' : `${overview.totals.attendanceRate}%`],
                ...attentionSummary.split(' · ').map((part) => part.split(': ')),
              ],
            },
            { name: 'Kurslar', boldRows: [0], freezeHeader: true, rows: [rows.columns, ...rows.courses, reportRows(overview).combined.at(-1)!] },
            { name: 'Taqımlar', boldRows: [0], freezeHeader: true, rows: [rows.columns, ...rows.teams] },
          ],
          `akademiya-veziyyet-${overview.today}.xlsx`
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Hesabat hazırlanmadı');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={busy}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50"
      >
        <FileDown className="h-4 w-4" /> {busy ? 'Hazırlanır...' : 'Hesabat'}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
          <button type="button" role="menuitem" onClick={() => void run('pdf')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 hover:text-slate-900">
            <FileText className="h-4 w-4 text-slate-600" /> PDF faylı
          </button>
          <button type="button" role="menuitem" onClick={() => void run('excel')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 hover:text-slate-900">
            <Download className="h-4 w-4 text-slate-600" /> Excel faylı
          </button>
        </div>
      )}
    </div>
  );
}

// Best and weakest platoons by the 100-point average (platoons without scores are left out).
function PlatoonRanking({ overview, onDrill }: { overview: LeadershipOverview; onDrill: (drill: Drill) => void }) {
  const ranked = overview.teams.filter((team) => team.averageScore !== null).sort((a, b) => b.averageScore! - a.averageScore!);
  if (ranked.length < 2) return null;
  const count = Math.min(3, Math.floor(ranked.length / 2));
  const list = (rows: typeof ranked, tone: string) => (
    <ol className="space-y-1">
      {rows.map((team) => (
        <li key={`${team.course}-${team.team}`}>
          <button
            type="button"
            onClick={() => onDrill({ kind: 'platoon', course: team.course, team: team.team })}
            className="flex w-full items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-left text-sm hover:bg-slate-100"
          >
            <span className="text-slate-700">{ordinal(team.course)} kurs, {ordinal(team.team)} taqım</span>
            <span className={`font-bold ${tone}`}>{team.averageScore}</span>
          </button>
        </li>
      ))}
    </ol>
  );
  return (
    <section className="self-start rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="platoon-ranking">
      <div className="border-b border-slate-200 px-4 py-3">
        <h3 className="flex items-center gap-1.5 font-bold text-slate-900">
          Ən yaxşı və ən zəif taqımlar
          <HelpHint label="Reytinq haqqında" align="right">
            {SCORE_HINT}
            <span className="mt-1.5 block">Taqımlar orta bala görə sıralanıb. Taqıma basın — kursantları açılır.</span>
          </HelpHint>
        </h3>
      </div>
      <div className="space-y-3 p-4">
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-success">Ən yaxşı</p>
          {list(ranked.slice(0, count), 'text-success')}
        </div>
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-danger">Ən zəif</p>
          {list(ranked.slice(-count).reverse(), 'text-danger')}
        </div>
      </div>
    </section>
  );
}

// How the table works and how the score is counted: needed once, so it sits behind a "?".
export function HelpHint({ label, children, align = 'left' }: { label: string; children: React.ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  return (
    <span ref={ref} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={label}
        title={label}
        className="rounded-full text-slate-600 hover:text-slate-900"
      >
        <HelpCircle className="h-4 w-4" />
      </button>
      {open && (
        <span
          role="note"
          className={`absolute top-6 z-20 w-80 rounded-xl border border-slate-200 bg-white p-3 text-xs font-normal leading-relaxed text-slate-600 shadow-lg ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children}
        </span>
      )}
    </span>
  );
}

export const SCORE_HINT = (
  <span className="block"><b className="text-slate-800">Orta bal (100)</b> — toplanmış bal: imtahanaqədər bal (50-yə qədər) + semestr imtahanı (50-yə qədər). Semestr imtahanı keçirilməyibsə, yalnız imtahanaqədər bal sayılır.</span>
);

const STATUS_LABELS: Record<string, string> = { qayıb: 'Qayıb (üzrsüz)', xəstə: 'Xəstə', ezamiyyət: 'Ezamiyyət', məzuniyyət: 'Məzuniyyət', xidmət: 'Xidmət' };

// Who was not in class today (or on the last day with attendance marks).
function Absences({ overview, onOpenCadet }: { overview: LeadershipOverview; onOpenCadet: (id: number) => void }) {
  const absences = overview.absences;
  const [showList, setShowList] = useState(false);
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="absences">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <h3 className="font-bold text-slate-900">Dərsdə olmayanlar</h3>
        {absences && (
          <p className="text-xs text-slate-600">
            {absences.isToday ? 'Bu gün' : `Son dərs günü: ${formatDate(absences.date)}`} · {absences.cadets} kursant
          </p>
        )}
      </div>
      {!absences ? (
        <p className="px-4 py-5 text-sm text-slate-600">Davamiyyət qeydi yoxdur.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 px-4 py-3">
            {Object.entries(absences.byStatus).sort((a, b) => b[1] - a[1]).map(([status, count]) => (
              <span key={status} className={`rounded-lg border px-2.5 py-1 text-xs ${status === 'qayıb' ? 'border-danger-border bg-danger-soft text-danger-strong' : 'border-slate-300 bg-slate-100 text-slate-700'}`}>
                {STATUS_LABELS[status] || status}: <b>{count}</b>
              </span>
            ))}
            {absences.cadets === 0 && <span className="text-sm text-slate-600">Hamı dərsdə olub.</span>}
            {absences.list.length > 0 && (
              <button
                type="button"
                onClick={() => setShowList((value) => !value)}
                aria-expanded={showList}
                className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-hover hover:bg-slate-100 hover:text-brand"
              >
                {showList ? 'Siyahını gizlət' : `Siyahını göstər (${absences.list.length})`}
                {showList ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
          {showList && absences.list.length > 0 && (
            <div className="max-h-64 overflow-auto border-t border-slate-200">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-200">
                  {absences.list.map((cadet) => (
                    <tr key={cadet.studentId}>
                      <td className="px-4 py-2">
                        <button type="button" onClick={() => onOpenCadet(cadet.studentId)} className="text-left font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">
                          {cadet.studentName}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-700">{cadet.course}/{cadet.team}</td>
                      <td className="px-4 py-2 text-slate-700">
                        {Object.entries(cadet.statuses).map(([status, count]) => `${(STATUS_LABELS[status] || status).split(' ')[0]}${count > 1 ? ` ×${count}` : ''}`).join(', ')}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-700">{cadet.subjects.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// The "Ümumi baxış" tab: courses and platoons, today's (or the next) lessons, the best and weakest
// platoons and, for leadership, the latest actions.
export function OverviewPanel({
  overview,
  error,
  showActivity,
  onOpenAudit,
  attentionSummary,
}: {
  overview: LeadershipOverview | null;
  error: string;
  showActivity: boolean;
  onOpenAudit?: () => void;
  attentionSummary: string;
}) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const profile = useCadetProfile();
  if (error) return <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error}</div>;
  if (!overview) return <p className="text-sm text-slate-600">Yüklənir...</p>;
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <DrillDialog drill={drill} onClose={() => setDrill(null)} />
      {profile.dialog}
      <div className="space-y-5 xl:col-span-2">
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="course-overview">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <div>
              <h3 className="flex items-center gap-1.5 font-bold text-slate-900">
                Kurslar üzrə vəziyyət
                <HelpHint label="Cədvəl haqqında">
                  {SCORE_HINT}
                  <span className="mt-1.5 block"><b className="text-slate-800">▲ / ▼</b> — son tədris həftəsində dəyişmə.</span>
                  <span className="mt-1.5 block">Kursa basın — taqımlar açılır; taqıma basın — kursantlar; risk və doldurulmamış dərs sayına basın — siyahı.</span>
                </HelpHint>
              </h3>
              <p className="text-xs text-slate-600">
                {semesterText(overview.semester, overview.today) || `Cari semestr: ${formatDate(overview.range.startDate)} — ${formatDate(overview.today)}`} · dəyişmə: son tədris həftəsi ({formatDate(overview.weekAgo)} tarixindən)
              </p>
            </div>
            <ReportMenu overview={overview} attentionSummary={attentionSummary} />
          </div>
          <CourseTable overview={overview} onDrill={setDrill} />
        </section>

        {overview.todayLessons.length === 0 ? (
          <section className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm" data-testid="today-lessons">
            <span className="font-bold text-slate-900">Bu gün dərs yoxdur</span>
            {overview.nextLessonDay && (
              <span className="text-slate-600">
                Növbəti dərs günü: <b className="text-slate-900">{todayLine(overview.nextLessonDay.date).split(' · ')[0]}</b> — {overview.nextLessonDay.lessons} dərs, {overview.nextLessonDay.teachers} müəllim
              </span>
            )}
          </section>
        ) : (
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="today-lessons">
            <div className="flex items-baseline justify-between border-b border-slate-200 px-4 py-3">
              <h3 className="font-bold text-slate-900">Bu günün dərsləri</h3>
              <p className="text-xs text-meta">{overview.todayLessons.length} dərs</p>
            </div>
            <div className="max-h-80 overflow-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="sticky top-0 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]">
                  <tr>
                    <th className={th}>Vaxt</th>
                    <th className={th}>Kurs/taqım</th>
                    <th className={th}>Fənn</th>
                    <th className={th}>Müəllim</th>
                    <th className={th}>Jurnal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {overview.todayLessons.map((lesson) => (
                    <tr key={lesson.id}>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-700">{lesson.startTime}{lesson.endTime ? `–${lesson.endTime}` : ''}</td>
                      <td className="px-4 py-2 text-slate-700">{lesson.course}/{lesson.team}</td>
                      <td className="px-4 py-2 font-medium text-slate-900">{lesson.subject}</td>
                      <td className="px-4 py-2 text-slate-700">{formatScheduleTeacherLabel(lesson.teacher)}</td>
                      <td className={`px-4 py-2 text-xs font-semibold ${lesson.filled ? 'text-success' : 'text-slate-600'}`}>{lesson.filled ? 'Doldurulub' : 'Hələ yox'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <Absences overview={overview} onOpenCadet={profile.open} />
      </div>
      <div className="space-y-5">
        {showActivity && <RecentActivity onOpenAudit={onOpenAudit} />}
        <PlatoonRanking overview={overview} onDrill={setDrill} />
      </div>
    </div>
  );
}
