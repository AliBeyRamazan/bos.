// "Ümumi baxış" of the grades: one course at a glance. Its subjects against its platoons (the
// birləşmələr in order, the İT platoons together), the weeks of the period and the platoons side by
// side; a cell or a platoon opens the extract on it.
import { useMemo, useState } from 'react';
import { BarChart3, ClipboardCheck, Grid3x3, TriangleAlert, TrendingUp, Users } from 'lucide-react';
import { useExamOptions } from '@/app/lib/session-store';
import { usePlatoonGroups } from '@/app/components/platoon-picker';
import { PERIODS, inputClass, labelClass, periodRange, useExtractScope, useSharedPeriod, type Period } from '@/app/components/extract-shared';
import { GradeHeatmap, HeatLegend, PlatoonBars, WeeklyTrend, averageOf, failShareOf, totalsBy, useGradeOverview } from '@/app/components/statistics/grade-insights';
import { Select } from '@/app/components/ui/select';
import { DateField } from '@/app/components/ui/date-field';
import { useSlidingPill } from '@/app/components/ui/sliding-pill';
import { WorkspaceEmpty, WorkspaceMetric } from '@/app/components/workspace-ui';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { formatCount } from '@/app/lib/format';
import { gradeBandRange } from '@backend/services/academySettings';

export type ExtractFocus = { course: string; team: string; subject?: string; period: Period; dateFrom: string; dateTo: string };

// A figure is read only from enough grades: a subject or platoon with a handful of marks is not "the weakest".
const MIN_GRADES = 15;
const count = (value: number) => formatCount(value);

export function CourseSwitch({ courses, value, onChange }: { courses: number[]; value: string; onChange: (course: string) => void }) {
  const { ref, pill } = useSlidingPill<HTMLDivElement>(value);
  return (
    <div ref={ref} role="group" aria-label="Kurs" data-sliding={pill ? '' : undefined} className="relative inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
      {pill}
      {courses.map((course) => (
        <button
          key={course}
          type="button"
          aria-pressed={value === String(course)}
          onClick={() => onChange(String(course))}
          className={cn('min-h-9 rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors', value === String(course) ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900')}
        >
          {ordinal(course)} kurs
        </button>
      ))}
    </div>
  );
}

export function GradesOverview({ onOpenExtract }: { onOpenExtract: (focus: ExtractFocus) => void }) {
  const { options, error: optionsError } = useExamOptions();
  // The course is the extracts' own choice, so the extract opens on the course looked at here.
  const scope = useExtractScope(options);
  // The period is the results screens' shared one; own dates ("custom") stay this screen's.
  const [sharedPeriod, setSharedPeriod] = useSharedPeriod();
  const [ownDates, setOwnDates] = useState(false);
  const period: Period = ownDates ? 'custom' : sharedPeriod;
  const setPeriod = (next: Period) => {
    setOwnDates(next === 'custom');
    setSharedPeriod(next);
  };
  const [dates, setDates] = useState({ dateFrom: '', dateTo: '' });

  const range = period === 'custom' ? { from: dates.dateFrom, to: dates.dateTo } : periodRange(period, scope.semester);
  const validRange = Boolean(range.from && range.to && range.from <= range.to);
  const { data, loading, error } = useGradeOverview(validRange ? Number(scope.course) : 0, range.from, range.to);
  const teams = useMemo(() => (data?.teams.length ? data.teams : scope.teams).map(String), [data, scope.teams]);
  const groups = usePlatoonGroups(scope.course, teams);
  const byWeek = useMemo(() => (data ? totalsBy(data.rows, (row) => data.weeks[row[0]]) : new Map()), [data]);
  const byTeam = useMemo(() => (data ? totalsBy(data.rows, (row) => String(row[1])) : new Map()), [data]);
  const total = useMemo(() => (data ? totalsBy(data.rows, () => 'all').get('all') : undefined), [data]);
  const weakest = useMemo(() => {
    if (!data) return { subject: null, team: null };
    const bySubject = totalsBy(data.rows, (row) => data.subjects[row[2]]);
    const lowest = <K,>(map: Map<K, NonNullable<typeof total>>) => [...map.entries()]
      .filter(([, totals]) => totals.count >= MIN_GRADES)
      .sort((left, right) => (averageOf(left[1]) ?? 0) - (averageOf(right[1]) ?? 0))[0] || null;
    return { subject: lowest(bySubject), team: lowest(byTeam) };
  }, [data, byTeam]);
  const open = (team: string, subject?: string) => onOpenExtract({ course: scope.course, team, subject, period, dateFrom: range.from, dateTo: range.to });
  const average = averageOf(total);
  const share = failShareOf(total);

  return (
    <div className="space-y-5" data-testid="grades-overview">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="İcmalın seçimləri">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className={labelClass}>Kurs</span>
            <CourseSwitch courses={options?.courses || []} value={scope.course} onChange={(course) => scope.setCourse(course)} />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block w-44">
              <span className={labelClass}>Dövr</span>
              <Select aria-label="İcmalın dövrü" value={period} onChange={(event) => setPeriod(event.target.value as Period)} className={inputClass}>
                {PERIODS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </Select>
            </label>
            {period === 'custom' && (
              <>
                <label className="block w-40"><span className={labelClass}>Başlanğıc</span><DateField aria-label="İcmalın başlanğıc tarixi" value={dates.dateFrom} onChange={(dateFrom) => setDates((current) => ({ ...current, dateFrom }))} className={inputClass} /></label>
                <label className="block w-40"><span className={labelClass}>Son</span><DateField aria-label="İcmalın bitmə tarixi" value={dates.dateTo} onChange={(dateTo) => setDates((current) => ({ ...current, dateTo }))} className={inputClass} /></label>
              </>
            )}
          </div>
        </div>
        {validRange && <p className="mt-3 text-xs text-slate-600">{formatDate(range.from)} — {formatDate(range.to)} · jurnal qiymətləri (sərbəst işlər ayrıca hesablanır)</p>}
      </section>

      {(error || optionsError) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error || optionsError}</div>}
      {!validRange && period === 'custom' && <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-600">Başlanğıc və son tarixi seçin.</p>}

      {validRange && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="grades-overview-figures">
            <WorkspaceMetric label="Orta qiymət" icon={ClipboardCheck} loading={loading} value={average === null ? '—' : average.toFixed(1)} hint={total ? `${count(total.count)} jurnal qiyməti` : 'Bu dövrdə qiymət yoxdur'} />
            <WorkspaceMetric label="Qeyri-kafi qiymətlər" icon={TriangleAlert} tone={share !== null && share >= 15 ? 'danger' : 'blue'} loading={loading} value={share === null ? '—' : `${share}%`} hint={total ? `${gradeBandRange(0)} bal: ${count(total.bands[0])} qiymət` : undefined} />
            <WorkspaceMetric label="Ən aşağı fənn ortası" icon={BarChart3} loading={loading} value={weakest.subject ? (averageOf(weakest.subject[1]) as number).toFixed(1) : '—'} hint={weakest.subject?.[0] || undefined} />
            <WorkspaceMetric label="Ən aşağı taqım ortası" icon={Users} loading={loading} value={weakest.team ? (averageOf(weakest.team[1]) as number).toFixed(1) : '—'} hint={weakest.team ? `${ordinal(weakest.team[0])} taqım` : undefined} />
          </div>

          <section className="rounded-xl border border-slate-200 bg-white shadow-sm" aria-labelledby="grades-heatmap-title">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4">
              <div>
                <h3 id="grades-heatmap-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Grid3x3 className="h-4 w-4 text-brand" />Fənlər və taqımlar</h3>
                <p className="mt-1 text-xs text-slate-600">Hər xana taqımın fənn üzrə orta qiymətidir; taqımlar birləşmələr üzrə, İT ixtisası ayrıca. Xananı seçin: çıxarış açılır.</p>
              </div>
              <HeatLegend />
            </div>
            <div className="px-3 py-3">
              {loading ? <WorkspaceEmpty loading title="İcmal yüklənir" /> : data && data.rows.length ? (
                <GradeHeatmap data={data} groups={groups} onOpen={(team, subject) => open(String(team), subject)} />
              ) : <WorkspaceEmpty icon={Grid3x3} title="Bu dövrdə qiymət yoxdur" description="Başqa dövr seçin." />}
            </div>
          </section>

          {data && data.rows.length > 0 && !loading && (
            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="grades-weeks-title">
                <h3 id="grades-weeks-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><TrendingUp className="h-4 w-4 text-brand" />Həftələr üzrə</h3>
                <p className="mb-3 mt-1 text-xs text-slate-600">Kursun həftələr üzrə orta qiyməti; altında {gradeBandRange(0)} qiymətlərinin payı.</p>
                <WeeklyTrend weeks={data.weeks} series={byWeek} seriesLabel={`${ordinal(scope.course)} kurs`} />
              </section>
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="grades-platoons-title">
                <h3 id="grades-platoons-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Users className="h-4 w-4 text-brand" />Birləşmələr və taqımlar</h3>
                <p className="mb-3 mt-1 text-xs text-slate-600">Taqımın bütün fənlər üzrə orta qiyməti və {gradeBandRange(0)} qiymətlərinin payı. Taqımı seçin: çıxarış açılır.</p>
                <PlatoonBars groups={groups} byTeam={byTeam} onOpen={(team) => open(team)} />
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
