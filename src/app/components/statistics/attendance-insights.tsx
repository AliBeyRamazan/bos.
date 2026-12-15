// The attendance overview: a course's attendance rows summed up by week, platoon, subject and
// status (one request per course and period), and the charts the attendance page draws from them.
import { useMemo } from 'react';
import { fetchAttendanceOverview, type AttendanceOverviewResponse, type AttendanceOverviewRow } from '@/app/lib/statistics-api';
import { useCourseOverview } from '@/app/lib/use-overview';
import { isItSubject, type PlatoonGroup } from '@/app/lib/platoon-groups';
import { HeatTable, TrendChart, UnitBars, type HeatCell, type HeatRow, type HeatStep } from '@/app/components/statistics/insight-charts';
import { cn } from '@/app/components/ui/utils';
import { ATTENDANCE_ALERT_BELOW, ATTENDANCE_WARN_BELOW } from '@/app/components/extract-shared';
import { ordinal } from '@backend/services/ordinals';
import { formatCount } from '@/app/lib/format';

export type AttendanceTotals = { rows: number; present: number; absent: number; sick: number; trip: number; leave: number; service: number };
const emptyTotals = (): AttendanceTotals => ({ rows: 0, present: 0, absent: 0, sick: 0, trip: 0, leave: 0, service: 0 });
const tenth = (value: number) => Math.round(value * 10) / 10;
// The share of the rows marked present, %; a cadet away for an excused reason counts as away, as on the extract.
export const rateOf = (totals?: AttendanceTotals | null) => (totals?.rows ? tenth((totals.present / totals.rows) * 100) : null);
// The share of the rows marked qayıb (away without an excuse), %.
export const absentShareOf = (totals?: AttendanceTotals | null) => (totals?.rows ? tenth((totals.absent / totals.rows) * 100) : null);
export const excusedOf = (totals: AttendanceTotals) => totals.sick + totals.trip + totals.leave + totals.service;

export function attendanceTotalsBy(rows: AttendanceOverviewRow[], keyOf: (row: AttendanceOverviewRow) => string | null) {
  const map = new Map<string, AttendanceTotals>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null) continue;
    let totals = map.get(key);
    if (!totals) {
      totals = emptyTotals();
      map.set(key, totals);
    }
    totals.rows += row[3];
    totals.present += row[4];
    totals.absent += row[5];
    totals.sick += row[6];
    totals.trip += row[7];
    totals.leave += row[8];
    totals.service += row[9];
  }
  return map;
}

export const sumAttendance = (list: Array<AttendanceTotals | undefined>) => list.reduce<AttendanceTotals>((sum, totals) => (totals ? {
  rows: sum.rows + totals.rows,
  present: sum.present + totals.present,
  absent: sum.absent + totals.absent,
  sick: sum.sick + totals.sick,
  trip: sum.trip + totals.trip,
  leave: sum.leave + totals.leave,
  service: sum.service + totals.service,
} : sum), emptyTotals());

export function useAttendanceOverview(course: number, from: string, to: string) {
  return useCourseOverview<AttendanceOverviewResponse>('attendance', fetchAttendanceOverview, course, from, to);
}

const count = (value: number) => formatCount(value);

// The site's thresholds for a rate (ATTENDANCE_WARN_BELOW, ATTENDANCE_ALERT_BELOW): below 85% red,
// below 90% amber, and from 90% navy from light to dark as the rate rises.
export const ATTENDANCE_STEPS: HeatStep[] = [
  { min: 98, className: 'bg-brand text-white', label: '98–100%' },
  { min: 96, className: 'bg-ramp-3 text-white', label: '96–98%' },
  { min: 93, className: 'bg-ramp-5 text-slate-900', label: '93–96%' },
  { min: 90, className: 'bg-brand-muted text-slate-900', label: '90–93%' },
  { min: 85, className: 'bg-warning-soft text-warning-strong ring-1 ring-inset ring-warning-border', label: '85–90%' },
  { min: -Infinity, className: 'bg-danger-soft text-danger-strong ring-1 ring-inset ring-danger-border', label: '85%-dən aşağı' },
];

const heatCell = (totals: AttendanceTotals | undefined, title: string): HeatCell | null => {
  const rate = rateOf(totals);
  return totals && rate !== null
    ? { value: rate, text: String(Math.round(rate)), title: `${title}: davamiyyət ${rate}% · ${count(totals.rows)} qeyd · qayıb ${count(totals.absent)} · üzrlü ${count(excusedOf(totals))}` }
    : null;
};

// Subjects down the side (the İT specialization's apart), platoons across by birləşmə; each cell the
// platoon's attendance in the subject, %.
export function AttendanceHeatmap({ data, groups, onOpen }: { data: AttendanceOverviewResponse; groups: PlatoonGroup[]; onOpen: (team: number, subject: string) => void }) {
  const cells = useMemo(() => attendanceTotalsBy(data.rows, (row) => `${row[1]}|${row[2]}`), [data]);
  const bySubject = useMemo(() => attendanceTotalsBy(data.rows, (row) => String(row[2])), [data]);
  const byTeam = useMemo(() => attendanceTotalsBy(data.rows, (row) => String(row[1])), [data]);
  const all = useMemo(() => attendanceTotalsBy(data.rows, () => 'all').get('all'), [data]);
  const rows = useMemo<HeatRow[]>(() => {
    const listed = data.subjects.map((subject, index) => ({ key: String(index), label: subject })).filter((row) => bySubject.has(row.key));
    return [
      ...listed.filter((row) => !isItSubject(row.label)),
      ...listed.filter((row) => isItSubject(row.label)).map((row) => ({ ...row, section: 'İT ixtisası fənləri' })),
    ];
  }, [data, bySubject]);
  return (
    <HeatTable
      caption="Fənlər və taqımlar üzrə davamiyyət, faizlə"
      rows={rows}
      groups={groups}
      steps={ATTENDANCE_STEPS}
      cell={(team, row) => heatCell(cells.get(`${team}|${row.key}`), `${ordinal(team)} taqım · ${row.label}`)}
      rowTotal={(row) => heatCell(bySubject.get(row.key), row.label)}
      columnTotal={(team) => heatCell(byTeam.get(String(team)), `${ordinal(team)} taqım`)}
      grandTotal={heatCell(all, 'Kurs')}
      onOpen={(team, row) => onOpen(team, row.label)}
      testId="attendance-heatmap"
      cellTestId="attendance-heat-cell"
    />
  );
}

// The weeks of the chosen attendance as a line against the course's (dashed); the share of qayıb
// rows week by week as small bars of their own underneath.
export function AttendanceTrend({ weeks, series, reference, seriesLabel, referenceLabel }: {
  weeks: string[];
  series: Map<string, AttendanceTotals>;
  reference?: Map<string, AttendanceTotals>;
  seriesLabel: string;
  referenceLabel?: string;
}) {
  return (
    <TrendChart
      weeks={weeks}
      series={series}
      reference={reference}
      value={(totals) => rateOf(totals)}
      format={(value) => `${Math.round(value * 10) / 10}%`}
      scale={{ min: 0, max: 100, pad: 1, step: 1 }}
      seriesLabel={seriesLabel}
      referenceLabel={referenceLabel}
      strip={{ value: (totals) => absentShareOf(totals), label: 'Qayıb payı', fill: 'fill-danger/70', legend: 'bg-danger/70', format: (value) => `${Math.round(value * 10) / 10}%` }}
      describe={(totals) => `${rateOf(totals)}% · ${count(totals.rows)} qeyd · qayıb ${count(totals.absent)} · üzrlü ${count(excusedOf(totals))}`}
      testId="attendance-trend"
    />
  );
}

// Each birləşmə (and the İT platoons) with its platoons' attendance as dots on a track from the
// lowest rate shown to 100%; the qayıb rows' share beside each.
export function AttendancePlatoons({ groups, byTeam, onOpen }: { groups: PlatoonGroup[]; byTeam: Map<string, AttendanceTotals>; onOpen?: (team: string) => void }) {
  const rates = groups.flatMap((group) => group.teams.map((team) => rateOf(byTeam.get(team)))).filter((rate): rate is number => rate !== null);
  const low = Math.max(0, Math.floor(Math.min(...rates, 100) / 5) * 5 - 5);
  return (
    <UnitBars
      groups={groups}
      dots
      axis={[`${low}%`, '100%']}
      testId="attendance-platoons"
      noteLabel="Qayıb payı"
      onOpen={onOpen}
      groupFigure={(group) => {
        const rate = rateOf(sumAttendance(group.teams.map((team) => byTeam.get(team))));
        return <><b className={cn('tabular-nums', rate !== null && rate < ATTENDANCE_ALERT_BELOW ? 'text-danger' : rate !== null && rate < ATTENDANCE_WARN_BELOW ? 'text-warning-strong' : 'text-slate-900')}>{rate === null ? '—' : `${rate}%`}</b></>;
      }}
      bar={(team) => {
        const totals = byTeam.get(team);
        const rate = rateOf(totals);
        const share = absentShareOf(totals);
        if (rate === null) return null;
        return {
          share: (rate - low) / Math.max(1, 100 - low),
          text: `${rate}%`,
          low: rate < 85,
          note: share === null ? undefined : `${share}%`,
          noteLow: share !== null && share >= 3,
          label: `${ordinal(team)} taqım: davamiyyət ${rate}%, qayıb ${share}%`,
        };
      }}
    />
  );
}

// Why the cadets were away: qayıb (without an excuse, in red) and the excused reasons, by their share.
export function AbsenceReasons({ totals }: { totals: AttendanceTotals }) {
  const away = totals.rows - totals.present;
  const reasons = [
    { key: 'absent', label: 'Qayıb (üzrsüz)', value: totals.absent, danger: true },
    { key: 'sick', label: 'Xəstə', value: totals.sick },
    { key: 'trip', label: 'Ezamiyyət', value: totals.trip },
    { key: 'leave', label: 'Məzuniyyət', value: totals.leave },
    { key: 'service', label: 'Xidmət', value: totals.service },
  ].sort((left, right) => right.value - left.value);
  const max = Math.max(1, ...reasons.map((reason) => reason.value));
  return (
    <ul className="space-y-2.5" data-testid="absence-reasons">
      {reasons.map((reason) => (
        <li key={reason.key} className="grid grid-cols-[7.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm" title={`${reason.label}: ${count(reason.value)} qeyd${away ? ` · olmayanların ${Math.round((reason.value / away) * 100)}%-i` : ''}`}>
          <span className={reason.danger ? 'font-medium text-danger' : 'text-slate-700'}>{reason.label}</span>
          <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-slate-100">
            <span className={cn('grow-x block h-full rounded-full', reason.danger ? 'bg-danger' : 'bg-ramp-3')} style={{ width: `${(reason.value / max) * 100}%` }} />
          </span>
          <span className="text-right font-semibold tabular-nums text-slate-900">{count(reason.value)}{away > 0 && <span className="ml-1 text-[11px] font-normal text-meta">{Math.round((reason.value / away) * 100)}%</span>}</span>
        </li>
      ))}
    </ul>
  );
}
