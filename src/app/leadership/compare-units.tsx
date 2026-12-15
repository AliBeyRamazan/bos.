// "Müqayisə": two courses or platoons side by side, with the better figure of each row marked.
// The figures are the leadership overview's (this semester, the 100-point score, attendance, risk).
import { useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import type { LeadershipOverview, OverviewFigures } from '@/app/lib/statistics-api';
import { Select } from '@/app/components/ui/select';
import { workInput } from '@/app/components/workspace-ui';
import { formatCount } from '@/app/lib/format';
import { ordinal } from '@backend/services/ordinals';

type Unit = { key: string; label: string; figures: OverviewFigures & { risk?: number; unfilled?: number } };

// Higher is better for the score and attendance, lower for risk and unwritten lessons.
const ROWS: Array<{ label: string; value: (unit: Unit) => number | null; text: (value: number | null) => string; better: 'high' | 'low' | null }> = [
  { label: 'Kursantlar', value: (unit) => unit.figures.students, text: (value) => (value === null ? '—' : formatCount(value)), better: null },
  { label: 'Toplanmış bal (100)', value: (unit) => unit.figures.averageScore, text: (value) => (value === null ? '—' : value.toFixed(1)), better: 'high' },
  { label: 'Davamiyyət, semestr', value: (unit) => unit.figures.attendanceRate, text: (value) => (value === null ? '—' : `${value}%`), better: 'high' },
  { label: 'Davamiyyət, son həftə', value: (unit) => unit.figures.attendanceRateLastWeek ?? null, text: (value) => (value === null ? '—' : `${value}%`), better: 'high' },
  { label: 'Risk qrupu, kursantların payı', value: (unit) => (unit.figures.students ? Math.round(((unit.figures.risk ?? 0) / unit.figures.students) * 1000) / 10 : null), text: (value) => (value === null ? '—' : `${value}%`), better: 'low' },
  { label: 'Doldurulmamış dərslər', value: (unit) => unit.figures.unfilled ?? null, text: (value) => (value === null ? '—' : formatCount(value)), better: 'low' },
];

export function CompareUnits({ overview }: { overview: LeadershipOverview }) {
  const units = useMemo<Unit[]>(() => [
    ...overview.courses.map((row) => ({ key: `c${row.course}`, label: `${ordinal(row.course)} kurs`, figures: row })),
    ...overview.teams.map((row) => ({ key: `t${row.course}-${row.team}`, label: `${ordinal(row.course)} kurs, ${ordinal(row.team)} taqım`, figures: row })),
  ], [overview]);
  const [left, setLeft] = useState(units[0]?.key || '');
  const [right, setRight] = useState(units[1]?.key || '');
  const pair = [units.find((unit) => unit.key === left), units.find((unit) => unit.key === right)];
  if (units.length < 2) return null;
  const picker = (value: string, onChange: (next: string) => void, label: string) => (
    <Select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={`${workInput} select-grid`}>
      <optgroup label="Kurslar">{units.filter((unit) => unit.key.startsWith('c')).map((unit) => <option key={unit.key} value={unit.key}>{unit.label}</option>)}</optgroup>
      <optgroup label="Taqımlar">{units.filter((unit) => unit.key.startsWith('t')).map((unit) => <option key={unit.key} value={unit.key}>{unit.label}</option>)}</optgroup>
    </Select>
  );
  return (
    <section className="work-surface p-4 sm:p-5" aria-labelledby="compare-title" data-testid="compare-units">
      <h3 id="compare-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><ArrowLeftRight className="h-4 w-4 text-brand" />Müqayisə</h3>
      <p className="mt-1 text-xs text-slate-600">İki kursu və ya taqımı yan-yana müqayisə edin; hər sətirdə yaxşı göstərici işarələnir.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {picker(left, setLeft, 'Müqayisənin birinci tərəfi')}
        {picker(right, setRight, 'Müqayisənin ikinci tərəfi')}
      </div>
      {pair[0] && pair[1] && (
        <table className="mt-4 w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-[11px] font-bold uppercase tracking-wide text-slate-700">
            <tr><th className="py-2 pr-3">Göstərici</th><th className="px-3 py-2 text-right">{pair[0].label}</th><th className="py-2 pl-3 text-right">{pair[1].label}</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {ROWS.map((row) => {
              const values = [row.value(pair[0]!), row.value(pair[1]!)];
              const best = row.better && values[0] !== null && values[1] !== null && values[0] !== values[1]
                ? (row.better === 'high' ? (values[0] > values[1] ? 0 : 1) : (values[0] < values[1] ? 0 : 1))
                : -1;
              return (
                <tr key={row.label}>
                  <td className="py-2 pr-3 text-slate-700">{row.label}</td>
                  {values.map((value, index) => (
                    <td key={index} className={`py-2 text-right tabular-nums ${index ? 'pl-3' : 'px-3'} ${best === index ? 'font-bold text-success-strong' : 'text-slate-900'}`}>{row.text(value)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
