// "Ümumi baxış" of the attendance: one course at a glance. Its subjects against its platoons (the
// birləşmələr in order, the İT platoons together), the weeks against each other, why the cadets
// were away, the platoons side by side and the cadets most often qayıb; a cell or a platoon opens
// the extract on it.
import { useMemo, useState } from 'react';
import { Grid3x3, ListX, PieChart, TrendingUp, TriangleAlert, UserCheck, UserRoundX, Users } from 'lucide-react';
import { useExamOptions } from '@/app/lib/session-store';
import { ItTag, useItPlatoons, usePlatoonGroups } from '@/app/components/platoon-picker';
import { ATTENDANCE_ALERT_BELOW, ATTENDANCE_WARN_BELOW, PERIODS, inputClass, labelClass, periodRange, rateTone, RateIcon, useExtractScope, useSharedPeriod, type Period } from '@/app/components/extract-shared';
import { HeatLegend } from '@/app/components/statistics/insight-charts';
import {
  ATTENDANCE_STEPS,
  AbsenceReasons,
  AttendanceHeatmap,
  AttendancePlatoons,
  AttendanceTrend,
  attendanceTotalsBy,
  absentShareOf,
  excusedOf,
  rateOf,
  useAttendanceOverview,
} from '@/app/components/statistics/attendance-insights';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import { Select } from '@/app/components/ui/select';
import { DateField } from '@/app/components/ui/date-field';
import { WorkspaceEmpty, WorkspaceMetric } from '@/app/components/workspace-ui';
import { CourseSwitch, type ExtractFocus } from '@/app/leadership/grades-overview';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { formatCount } from '@/app/lib/format';

// A platoon is "the lowest" only with enough rows behind its rate.
const MIN_ROWS = 50;
const count = (value: number) => formatCount(value);
const card = 'rounded-xl border border-slate-200 bg-white shadow-sm';

export function AttendanceOverview({ onOpenExtract }: { onOpenExtract: (focus: ExtractFocus) => void }) {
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
  const profile = useCadetProfile();
  const itPlatoons = useItPlatoons();

  const range = period === 'custom' ? { from: dates.dateFrom, to: dates.dateTo } : periodRange(period, scope.semester);
  const validRange = Boolean(range.from && range.to && range.from <= range.to);
  const { data, loading, error } = useAttendanceOverview(validRange ? Number(scope.course) : 0, range.from, range.to);
  const teams = useMemo(() => (data?.teams.length ? data.teams : scope.teams).map(String), [data, scope.teams]);
  const groups = usePlatoonGroups(scope.course, teams);
  const byWeek = useMemo(() => (data ? attendanceTotalsBy(data.rows, (row) => data.weeks[row[0]]) : new Map()), [data]);
  const byTeam = useMemo(() => (data ? attendanceTotalsBy(data.rows, (row) => String(row[1])) : new Map()), [data]);
  const total = useMemo(() => (data ? attendanceTotalsBy(data.rows, () => 'all').get('all') : undefined), [data]);
  const lowest = useMemo(() => [...byTeam.entries()]
    .filter(([, totals]) => totals.rows >= MIN_ROWS)
    .sort((left, right) => (rateOf(left[1]) ?? 100) - (rateOf(right[1]) ?? 100))[0] || null, [byTeam]);
  const open = (team: string, subject?: string) => onOpenExtract({ course: scope.course, team, subject, period, dateFrom: range.from, dateTo: range.to });
  const rate = rateOf(total);
  const absentShare = absentShareOf(total);

  return (
    <div className="space-y-5" data-testid="attendance-overview">
      {profile.dialog}
      <section className={`${card} p-4`} aria-label="İcmalın seçimləri">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className={labelClass}>Kurs</span>
            <CourseSwitch courses={options?.courses || []} value={scope.course} onChange={(course) => scope.setCourse(course)} />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block w-44">
              <span className={labelClass}>Dövr</span>
              <Select aria-label="Davamiyyət icmalının dövrü" value={period} onChange={(event) => setPeriod(event.target.value as Period)} className={inputClass}>
                {PERIODS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </Select>
            </label>
            {period === 'custom' && (
              <>
                <label className="block w-40"><span className={labelClass}>Başlanğıc</span><DateField aria-label="Davamiyyət icmalının başlanğıc tarixi" value={dates.dateFrom} onChange={(dateFrom) => setDates((current) => ({ ...current, dateFrom }))} className={inputClass} /></label>
                <label className="block w-40"><span className={labelClass}>Son</span><DateField aria-label="Davamiyyət icmalının bitmə tarixi" value={dates.dateTo} onChange={(dateTo) => setDates((current) => ({ ...current, dateTo }))} className={inputClass} /></label>
              </>
            )}
          </div>
        </div>
        {validRange && <p className="mt-3 text-xs text-slate-600">{formatDate(range.from)} — {formatDate(range.to)} · jurnallarda yazılmış davamiyyət: mühazirə və məşğələlər</p>}
      </section>

      {(error || optionsError) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error || optionsError}</div>}
      {!validRange && period === 'custom' && <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-600">Başlanğıc və son tarixi seçin.</p>}

      {validRange && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="attendance-overview-figures">
            <WorkspaceMetric label="Davamiyyət" icon={UserCheck} tone={rate !== null && rate < ATTENDANCE_ALERT_BELOW ? 'danger' : rate !== null && rate < ATTENDANCE_WARN_BELOW ? 'amber' : 'emerald'} loading={loading} value={rate === null ? '—' : `${rate}%`} hint={total ? `${count(total.rows)} qeyd` : 'Bu dövrdə qeyd yoxdur'} />
            <WorkspaceMetric label="Qayıb (üzrsüz)" icon={UserRoundX} tone={absentShare !== null && absentShare >= 3 ? 'danger' : 'blue'} loading={loading} value={total ? count(total.absent) : '—'} hint={absentShare === null ? undefined : `qeydlərin ${absentShare}%-i`} />
            <WorkspaceMetric label="Üzrlü səbəblə" icon={ListX} loading={loading} value={total ? count(excusedOf(total)) : '—'} hint="xəstə, ezamiyyət, məzuniyyət, xidmət" />
            <WorkspaceMetric label="Ən aşağı taqım" icon={Users} loading={loading} value={lowest ? `${rateOf(lowest[1])}%` : '—'} hint={lowest ? `${ordinal(lowest[0])} taqım` : undefined} />
          </div>

          <section className={card} aria-labelledby="attendance-heatmap-title">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4">
              <div>
                <h3 id="attendance-heatmap-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Grid3x3 className="h-4 w-4 text-brand" />Fənlər və taqımlar</h3>
                <p className="mt-1 text-xs text-slate-600">Hər xana taqımın fənn üzrə davamiyyətidir, faizlə; taqımlar birləşmələr üzrə, İT ixtisası ayrıca. Xananı seçin: çıxarış açılır.</p>
              </div>
              <HeatLegend steps={ATTENDANCE_STEPS} label="Rənglərin mənası: davamiyyət" />
            </div>
            <div className="px-3 py-3">
              {loading ? <WorkspaceEmpty loading title="İcmal yüklənir" /> : data && data.rows.length ? (
                <AttendanceHeatmap data={data} groups={groups} onOpen={(team, subject) => open(String(team), subject)} />
              ) : <WorkspaceEmpty icon={Grid3x3} title="Bu dövrdə davamiyyət qeydi yoxdur" description="Başqa dövr seçin." />}
            </div>
          </section>

          {data && data.rows.length > 0 && !loading && total && (
            <>
              <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                <section className={`${card} p-4`} aria-labelledby="attendance-weeks-title">
                  <h3 id="attendance-weeks-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><TrendingUp className="h-4 w-4 text-brand" />Həftələr üzrə</h3>
                  <p className="mb-3 mt-1 text-xs text-slate-600">Kursun həftələr üzrə davamiyyəti; altında qayıb qeydlərinin payı.</p>
                  <AttendanceTrend weeks={data.weeks} series={byWeek} seriesLabel={`${ordinal(scope.course)} kurs`} />
                </section>
                <section className={`${card} p-4`} aria-labelledby="attendance-reasons-title">
                  <h3 id="attendance-reasons-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><PieChart className="h-4 w-4 text-brand" />Dərsdə olmamağın səbəbləri</h3>
                  <p className="mb-4 mt-1 text-xs text-slate-600">{count(total.rows - total.present)} qeyd; faiz dərsdə olmayanların içində.</p>
                  <AbsenceReasons totals={total} />
                </section>
              </div>

              <section className={`${card} p-4`} aria-labelledby="attendance-platoons-title">
                <h3 id="attendance-platoons-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Users className="h-4 w-4 text-brand" />Birləşmələr və taqımlar</h3>
                <p className="mb-3 mt-1 text-xs text-slate-600">Nöqtə taqımın davamiyyətidir; yanında qayıb qeydlərinin payı. Taqımı seçin: çıxarış açılır.</p>
                <AttendancePlatoons groups={groups} byTeam={byTeam} onOpen={(team) => open(team)} />
              </section>

              {data.absentees.length > 0 && (
                <section className={card} aria-labelledby="attendance-absentees-title" data-testid="attendance-absentees">
                  <div className="border-b border-slate-200 px-4 py-4">
                    <h3 id="attendance-absentees-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><TriangleAlert className="h-4 w-4 text-danger" />Ən çox qayıb olan kursantlar</h3>
                    <p className="mt-1 text-xs text-slate-600">Bu dövrdə üzrsüz buraxılmış dərslərə görə. Kursantı seçin: profili açılır.</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead className="border-b border-slate-300 bg-slate-100">
                        <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                          <th className="px-4 py-2.5">Kursant</th>
                          <th className="px-4 py-2.5">Taqım</th>
                          <th className="px-4 py-2.5 text-right">Qayıb</th>
                          <th className="px-4 py-2.5 text-right">Üzrlü</th>
                          <th className="px-4 py-2.5 text-right">Qeyd</th>
                          <th className="px-4 py-2.5 text-right">Davamiyyət</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {data.absentees.map((row) => {
                          const own = row.total ? Math.round(((row.total - row.absent - row.excused) / row.total) * 1000) / 10 : 0;
                          return (
                            <tr key={row.studentId} className="hover:bg-slate-50">
                              <td className="px-4 py-2.5">
                                <button type="button" onClick={() => void profile.open(row.studentId)} className="text-left">
                                  <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand">{row.studentName}</span>
                                  <span className="block text-xs text-slate-600">{row.studentNumber}</span>
                                </button>
                              </td>
                              <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{ordinal(row.team)} taqım{itPlatoons.has(`${scope.course}|${row.team}`) && <ItTag className="ml-1.5" />}</td>
                              <td className="px-4 py-2.5 text-right font-bold tabular-nums text-danger">{row.absent}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{row.excused}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{row.total}</td>
                              <td className={cn('px-4 py-2.5 text-right font-semibold tabular-nums', rateTone(own))}><RateIcon rate={own} />{own}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
