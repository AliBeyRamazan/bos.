// The grades' overview: a course's journal grades summed up by week, platoon and subject (one
// request per course and period), and the charts the grades page draws from them: the subject ×
// platoon heatmap, the weekly trend against the course, the platoons by birləşmə and a cadet's line.
import { useMemo } from 'react';
import { fetchGradeOverview, type GradeOverviewResponse, type GradeOverviewRow } from '@/app/lib/statistics-api';
import { useCourseOverview } from '@/app/lib/use-overview';
import { isItSubject, type PlatoonGroup } from '@/app/lib/platoon-groups';
import { cn } from '@/app/components/ui/utils';
import { HeatLegend as ChartHeatLegend, HeatTable, TrendChart, UnitBars, type HeatCell, type HeatRow, type HeatStep } from '@/app/components/statistics/insight-charts';
import { ordinal } from '@backend/services/ordinals';
import { formatCount } from '@/app/lib/format';

// ---------------------------------------------------------------------------------------------
// Data

export type Totals = { count: number; sum: number; bands: [number, number, number, number] };
const emptyTotals = (): Totals => ({ count: 0, sum: 0, bands: [0, 0, 0, 0] });
export const averageOf = (totals?: Totals | null) => (totals?.count ? Math.round((totals.sum / totals.count) * 10) / 10 : null);
// The share of qeyri-kafi (0–4) grades, %.
export const failShareOf = (totals?: Totals | null) => (totals?.count ? Math.round((totals.bands[0] / totals.count) * 1000) / 10 : null);

// The rows' totals by a key (null leaves a row out): by platoon and subject for the heatmap, by
// week for a trend, by platoon for the comparison.
export function totalsBy(rows: GradeOverviewRow[], keyOf: (row: GradeOverviewRow) => string | null) {
  const map = new Map<string, Totals>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null) continue;
    let totals = map.get(key);
    if (!totals) {
      totals = emptyTotals();
      map.set(key, totals);
    }
    totals.count += row[3];
    totals.sum += row[4];
    for (let band = 0; band < 4; band += 1) totals.bands[band] += row[5 + band];
  }
  return map;
}

export function useGradeOverview(course: number, from: string, to: string) {
  return useCourseOverview<GradeOverviewResponse>('grades', fetchGradeOverview, course, from, to);
}

const count = (value: number) => formatCount(value);

// ---------------------------------------------------------------------------------------------
// Heatmap

// The heatmap's steps are the grade an average rounds to (half up): əla from 8.5, yaxşı from 6.5,
// kafi from 4.5, qeyri-kafi below. Whole-number steps painted 6.9 and 7.0 as different levels; these
// keep one grade one colour. Navy darkens as the grade rises; qeyri-kafi takes the status red.
export const HEAT_STEPS: HeatStep[] = [
  { min: 8.5, className: 'bg-brand text-white', label: 'əla · 8.5+' },
  { min: 6.5, className: 'bg-ramp-5 text-slate-900', label: 'yaxşı · 6.5–8.5' },
  { min: 4.5, className: 'bg-brand-soft text-slate-900', label: 'kafi · 4.5–6.5' },
  { min: -Infinity, className: 'bg-danger-soft text-danger-strong ring-1 ring-inset ring-danger-border', label: 'qeyri-kafi · 4.5-dən aşağı' },
];

export function HeatLegend() {
  return <ChartHeatLegend steps={HEAT_STEPS} label="Rənglərin mənası: orta qiymət" />;
}

const heatCell = (totals: Totals | undefined, title: string): HeatCell | null => {
  const average = averageOf(totals);
  return totals && average !== null ? { value: average, text: average.toFixed(1), title: `${title}: orta ${average.toFixed(1)} · ${count(totals.count)} qiymət · 0–4: ${failShareOf(totals)}%` } : null;
};

// Subjects down the side (the İT specialization's under their own heading), platoons across by
// birləşmə (the İT platoons together last); each cell the platoon's average in the subject.
export function GradeHeatmap({ data, groups, onOpen }: {
  data: GradeOverviewResponse;
  groups: PlatoonGroup[];
  onOpen: (team: number, subject: string) => void;
}) {
  const cells = useMemo(() => totalsBy(data.rows, (row) => `${row[1]}|${row[2]}`), [data]);
  const bySubject = useMemo(() => totalsBy(data.rows, (row) => String(row[2])), [data]);
  const byTeam = useMemo(() => totalsBy(data.rows, (row) => String(row[1])), [data]);
  const all = useMemo(() => totalsBy(data.rows, () => 'all').get('all'), [data]);
  const rows = useMemo<HeatRow[]>(() => {
    const listed = data.subjects.map((subject, index) => ({ key: String(index), label: subject })).filter((row) => bySubject.has(row.key));
    return [
      ...listed.filter((row) => !isItSubject(row.label)),
      ...listed.filter((row) => isItSubject(row.label)).map((row) => ({ ...row, section: 'İT ixtisası fənləri' })),
    ];
  }, [data, bySubject]);
  return (
    <HeatTable
      caption="Fənlər və taqımlar üzrə orta qiymətlər"
      rows={rows}
      groups={groups}
      steps={HEAT_STEPS}
      totalLabel="Orta"
      cell={(team, row) => heatCell(cells.get(`${team}|${row.key}`), `${ordinal(team)} taqım · ${row.label}`)}
      rowTotal={(row) => heatCell(bySubject.get(row.key), row.label)}
      columnTotal={(team) => heatCell(byTeam.get(String(team)), `${ordinal(team)} taqım`)}
      grandTotal={heatCell(all, 'Kurs')}
      onOpen={(team, row) => onOpen(team, row.label)}
      testId="grade-heatmap"
      cellTestId="grade-heat-cell"
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Weekly trend

// The weeks of the chosen grades as a line against the course's (dashed); the share of qeyri-kafi
// grades week by week as small bars of their own underneath.
export function WeeklyTrend({ weeks, series, reference, seriesLabel, referenceLabel }: {
  weeks: string[];
  series: Map<string, Totals>;
  reference?: Map<string, Totals>;
  seriesLabel: string;
  referenceLabel?: string;
}) {
  return (
    <TrendChart
      weeks={weeks}
      series={series}
      reference={reference}
      value={(totals) => averageOf(totals)}
      format={(value) => String(Math.round(value * 10) / 10)}
      scale={{ min: 0, max: 10, pad: 0.5, step: 1 }}
      seriesLabel={seriesLabel}
      referenceLabel={referenceLabel}
      strip={{ value: (totals) => failShareOf(totals), label: '0–4 qiymətlərinin payı', fill: 'fill-danger/70', legend: 'bg-danger/70', format: (value) => `${Math.round(value)}%` }}
      describe={(totals) => `${averageOf(totals)?.toFixed(1)} · ${count(totals.count)} qiymət · 0–4: ${failShareOf(totals)}%`}
      testId="grade-trend"
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Platoons by birləşmə

const sumOf = (list: Array<Totals | undefined>) => list.filter((totals): totals is Totals => Boolean(totals)).reduce<Totals>((sum, totals) => ({
  count: sum.count + totals.count,
  sum: sum.sum + totals.sum,
  bands: sum.bands.map((value, band) => value + totals.bands[band]) as Totals['bands'],
}), emptyTotals());

// Each birləşmə (and the İT platoons) with its platoons' averages as bars on the 10-point scale;
// the share of qeyri-kafi grades beside each. A platoon opens the extract when onOpen is given.
export function PlatoonBars({ groups, byTeam, onOpen }: {
  groups: PlatoonGroup[];
  byTeam: Map<string, Totals>;
  onOpen?: (team: string) => void;
}) {
  return (
    <UnitBars
      groups={groups}
      testId="platoon-bars"
      noteLabel="0–4 qiymətlərinin payı"
      onOpen={onOpen}
      groupFigure={(group) => {
        const average = averageOf(sumOf(group.teams.map((team) => byTeam.get(team))));
        return <>orta <b className={cn('tabular-nums', average !== null && average < 4.5 ? 'text-danger' : 'text-slate-900')}>{average?.toFixed(1) ?? '—'}</b></>;
      }}
      bar={(team) => {
        const totals = byTeam.get(team);
        const average = averageOf(totals);
        const share = failShareOf(totals);
        if (average === null) return null;
        return { share: average / 10, text: average.toFixed(1), low: average < 4.5, note: share === null ? undefined : `${Math.round(share)}%`, noteLow: share !== null && share >= 15, label: `${ordinal(team)} taqım: orta ${average.toFixed(1)}` };
      }}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// A cadet's grades as a line

// The grades in date order on the 10-point scale; a qeyri-kafi grade is a red dot, the last one navy.
export function Sparkline({ values }: { values: number[] }) {
  const width = 132;
  const height = 30;
  if (!values.length) return <span className="text-meta">—</span>;
  const x = (index: number) => 3 + (values.length <= 1 ? (width - 6) / 2 : (index / (values.length - 1)) * (width - 6));
  const y = (value: number) => 3 + (1 - value / 10) * (height - 6);
  const line = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} aria-hidden="true" className="block">
      <line x1={3} x2={width - 3} y1={y(4.5)} y2={y(4.5)} className="stroke-danger-border" strokeWidth={1} strokeDasharray="2 3" />
      <path d={line} fill="none" className="stroke-ramp-3" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      {values.map((value, index) => value <= 4 && <circle key={index} cx={x(index)} cy={y(value)} r={2.2} className="fill-danger" />)}
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.6} className="fill-brand" />
    </svg>
  );
}
