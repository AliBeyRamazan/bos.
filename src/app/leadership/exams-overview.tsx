// "Ümumi baxış" of the exams: one course at a glance this semester. Its subjects against its platoons
// (birləşmələr in order, the İT platoons together) by admission, by the pre-exam points or by the
// semester totals; how far the midterm results are entered; the letters; and the cadets not
// admitted, with why. A cell opens the midterm results of that platoon and subject.
import { useMemo, useState } from 'react';
import { BadgeCheck, ClipboardList, FileCheck2, Grid3x3, ListChecks, ShieldAlert, TriangleAlert, Users } from 'lucide-react';
import { fetchExamOverview, type ExamOverviewResponse } from '@/app/lib/exams-api';
import { useExamOptions } from '@/app/lib/session-store';
import { useCourseOverview } from '@/app/lib/use-overview';
import { isItSubject } from '@/app/lib/platoon-groups';
import { ItTag, useItPlatoons, usePlatoonGroups } from '@/app/components/platoon-picker';
import { labelClass, useExtractScope } from '@/app/components/extract-shared';
import { HeatLegend, HeatTable, type HeatCell, type HeatRow, type HeatStep } from '@/app/components/statistics/insight-charts';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import { useSlidingPill } from '@/app/components/ui/sliding-pill';
import { WorkspaceEmpty, WorkspaceMetric } from '@/app/components/workspace-ui';
import { CourseSwitch } from '@/app/leadership/grades-overview';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { semesterText } from '@/app/lib/academy-time';
import { formatCount } from '@/app/lib/format';
import { academySettings } from '@backend/services/academySettings';

export type ExamFocus = { course: string; team: string; subject: string };
type Metric = 'admission' | 'preExam' | 'total';
// [cadets, admitted, pre-exam sum, midterms entered, midterms in the scheme, exams entered, total sum, passed, failed]
type Cell = number[];

const count = (value: number) => formatCount(value);
const tenth = (value: number) => Math.round(value * 10) / 10;
const card = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const zero = (): Cell => [0, 0, 0, 0, 0, 0, 0, 0, 0];

const METRICS: Array<{ key: Metric; label: string; hint: string }> = [
  { key: 'admission', label: 'Buraxılış', hint: 'İmtahana buraxılan kursantların payı' },
  { key: 'preExam', label: 'İmtahanaqədər bal', hint: 'Qiymətlər, sərbəst işlər və aralıq imtahanlardan toplanan bal (50 üzrə)' },
  { key: 'total', label: 'Yekun bal', hint: 'Semestr imtahanından sonra yekun bal (100 üzrə)' },
];

// One hue from light to dark as the measure rises; the step that means trouble in the status red.
const STEPS: Record<Metric, HeatStep[]> = {
  admission: [
    { min: 95, className: 'bg-brand text-white', label: '95–100%' },
    { min: 90, className: 'bg-ramp-3 text-white', label: '90–95%' },
    { min: 80, className: 'bg-ramp-5 text-slate-900', label: '80–90%' },
    { min: 70, className: 'bg-warning-soft text-warning-strong ring-1 ring-inset ring-warning-border', label: '70–80%' },
    { min: -Infinity, className: 'bg-danger-soft text-danger-strong ring-1 ring-inset ring-danger-border', label: '70%-dən aşağı' },
  ],
  // Below the admission's points (by default 17) in the status red.
  get preExam() {
    const pass = academySettings().rules.admissionMinScore;
    return [
      { min: 40, className: 'bg-brand text-white', label: '40–50' },
      { min: 35, className: 'bg-ramp-3 text-white', label: '35–40' },
      { min: 30, className: 'bg-ramp-5 text-slate-900', label: '30–35' },
      { min: 25, className: 'bg-brand-muted text-slate-900', label: '25–30' },
      ...(pass < 25 ? [{ min: pass, className: 'bg-brand-soft text-slate-900', label: `${pass}–25` }] : []),
      { min: -Infinity, className: 'bg-danger-soft text-danger-strong ring-1 ring-inset ring-danger-border', label: `${pass}-dən aşağı` },
    ];
  },
  // The letters' totals are the academy's (Texniki panel; by default A 91+, B 81, C 71, D 61, E 51).
  get total() {
    const { A, B, C, D, E } = academySettings().grading.letters;
    return [
      { min: A, className: 'bg-brand text-white', label: `A (${A}+)` },
      { min: B, className: 'bg-ramp-3 text-white', label: `B (${B}–${A - 1})` },
      { min: C, className: 'bg-ramp-5 text-slate-900', label: `C (${C}–${B - 1})` },
      { min: D, className: 'bg-brand-muted text-slate-900', label: `D (${D}–${C - 1})` },
      { min: E, className: 'bg-brand-soft text-slate-900', label: `E (${E}–${D - 1})` },
      { min: -Infinity, className: 'bg-danger-soft text-danger-strong ring-1 ring-inset ring-danger-border', label: `F (${E}-dən aşağı)` },
    ];
  },
};

const LETTERS = [
  { letter: 'A', label: 'Əla' },
  { letter: 'B', label: 'Çox yaxşı' },
  { letter: 'C', label: 'Yaxşı' },
  { letter: 'D', label: 'Kafi' },
  { letter: 'E', label: 'Qənaətbəxş' },
  { letter: 'F', label: 'Qeyri-kafi' },
];

function MetricSwitch({ value, onChange, totalsKnown }: { value: Metric; onChange: (metric: Metric) => void; totalsKnown: boolean }) {
  const { ref, pill } = useSlidingPill<HTMLDivElement>(value);
  return (
    <div ref={ref} role="group" aria-label="Xanalarda göstərilən" data-sliding={pill ? '' : undefined} className="relative inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5">
      {pill}
      {METRICS.map((metric) => (
        <button key={metric.key} type="button" aria-pressed={value === metric.key} title={metric.hint} disabled={metric.key === 'total' && !totalsKnown} onClick={() => onChange(metric.key)} className={cn('rounded-md px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40', value === metric.key ? 'bg-brand text-white' : 'text-slate-700 hover:text-slate-900')}>
          {metric.label}
        </button>
      ))}
    </div>
  );
}

function valueOf(metric: Metric, cell: Cell) {
  if (metric === 'admission') return cell[0] ? tenth((cell[1] / cell[0]) * 100) : null;
  if (metric === 'preExam') return cell[0] ? tenth(cell[2] / cell[0]) : null;
  return cell[5] ? tenth(cell[6] / cell[5]) : null;
}

function describe(cell: Cell, title: string) {
  const parts = [`${count(cell[1])} / ${count(cell[0])} buraxılıb`, `imtahanaqədər ${tenth(cell[2] / Math.max(1, cell[0]))} bal`];
  if (cell[4]) parts.push(`aralıq: ${count(cell[3])} / ${count(cell[4])} nəticə`);
  if (cell[5]) parts.push(`yekun ${tenth(cell[6] / cell[5])} · keçib ${count(cell[7])}, kəsilib ${count(cell[8])}`);
  return `${title}: ${parts.join(' · ')}`;
}

export function ExamsOverview({ onOpenResults }: { onOpenResults: (focus: ExamFocus) => void }) {
  const { options, error: optionsError } = useExamOptions();
  const scope = useExtractScope(options);
  const [metric, setMetric] = useState<Metric>('admission');
  const profile = useCadetProfile();
  const itPlatoons = useItPlatoons();

  const { data, loading, error } = useCourseOverview<ExamOverviewResponse>('exams', (course) => fetchExamOverview(course), Number(scope.course) || 0, 'semester', 'semester');
  const teams = useMemo(() => (data?.teams.length ? data.teams : scope.teams).map(String), [data, scope.teams]);
  const groups = usePlatoonGroups(scope.course, teams);
  const cells = useMemo(() => new Map((data?.cells || []).map(([team, subject, ...values]) => [`${team}|${subject}`, values])), [data]);
  const sumWhere = (filter: (team: number, subject: number) => boolean) => {
    const total = zero();
    for (const [key, values] of cells) {
      const [team, subject] = key.split('|').map(Number);
      if (filter(team, subject)) values.forEach((value, index) => (total[index] += value));
    }
    return total;
  };
  const total = useMemo(() => sumWhere(() => true), [cells]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalsKnown = total[5] > 0;
  const shown: Metric = metric === 'total' && !totalsKnown ? 'admission' : metric;
  const rows = useMemo<HeatRow[]>(() => {
    const listed = (data?.subjects || []).map((subject, index) => ({ key: String(index), label: subject }));
    return [
      ...listed.filter((row) => !isItSubject(row.label)),
      ...listed.filter((row) => isItSubject(row.label)).map((row) => ({ ...row, section: 'İT ixtisası fənləri' })),
    ];
  }, [data]);
  const heatCell = (cell: Cell | undefined, title: string): HeatCell | null => {
    if (!cell) return null;
    const value = valueOf(shown, cell);
    if (value === null) return null;
    return { value, text: shown === 'admission' ? String(Math.round(value)) : value.toFixed(1), title: describe(cell, title) };
  };
  const admission = valueOf('admission', total);
  const midtermShare = total[4] ? Math.round((total[3] / total[4]) * 1000) / 10 : null;
  // How far each subject's midterm results are entered across the course.
  const midtermBySubject = useMemo(() => (data?.subjects || []).map((subject, index) => {
    const cell = sumWhere((_, cellSubject) => cellSubject === index);
    return { subject, entered: cell[3], due: cell[4] };
  }).filter((item) => item.due > 0).sort((left, right) => left.entered / left.due - right.entered / right.due), [data, cells]); // eslint-disable-line react-hooks/exhaustive-deps
  const letterCount = Object.values(data?.letters || {}).reduce((sum, value) => sum + value, 0);
  const letterMax = Math.max(1, ...Object.values(data?.letters || {}));

  return (
    <div className="space-y-5" data-testid="exams-overview">
      {profile.dialog}
      <section className={`${card} p-4`} aria-label="İcmalın seçimləri">
        <span className={labelClass}>Kurs</span>
        <CourseSwitch courses={options?.courses || []} value={scope.course} onChange={(course) => scope.setCourse(course)} />
        {data && <p className="mt-3 text-xs text-slate-600">{data.semester ? semesterText(data.semester) : `Semestr: ${formatDate(data.range.startDate)} — ${formatDate(data.range.endDate)}`} · imtahana buraxılış: ən azı {data.rules.admissionMinScore} bal və {data.rules.admissionMinGrades} qiymət ({data.rules.preExamMax} bal üzrə)</p>}
      </section>

      {(error || optionsError) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error || optionsError}</div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="exams-overview-figures">
        <WorkspaceMetric label="İmtahana buraxılış" icon={BadgeCheck} tone={admission !== null && admission < 80 ? 'amber' : 'emerald'} loading={loading} value={admission === null ? '—' : `${admission}%`} hint={data ? `${count(total[1])} / ${count(total[0])} kursant-fənn` : undefined} />
        <WorkspaceMetric label="İmkanı qalmayıb" icon={ShieldAlert} tone={data && (data.unreachableCount ?? 0) > 0 ? 'danger' : 'blue'} loading={loading} value={data ? count(data.unreachableCount ?? 0) : '—'} hint={data ? `kursant-fənn · ${count(data.notAdmittedCount)} hələ şərti ödəmir` : 'kursant-fənn'} />
        <WorkspaceMetric label="Aralıq imtahan nəticələri" icon={ClipboardList} loading={loading} value={midtermShare === null ? '—' : `${midtermShare}%`} hint={total[4] ? `${count(total[3])} / ${count(total[4])} sxem üzrə daxil edilib` : 'sxemlərdə aralıq imtahan yoxdur'} />
        <WorkspaceMetric label="Semestr imtahanı" icon={FileCheck2} loading={loading} value={totalsKnown ? tenth(total[6] / total[5]).toFixed(1) : '—'} hint={totalsKnown ? `orta yekun bal · keçib ${count(total[7])}, kəsilib ${count(total[8])}` : 'hələ nəticə daxil edilməyib'} />
      </div>

      <section className={card} aria-labelledby="exams-heatmap-title">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4">
          <div>
            <h3 id="exams-heatmap-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Grid3x3 className="h-4 w-4 text-brand" />Fənlər və taqımlar</h3>
            <p className="mt-1 text-xs text-slate-600">{METRICS.find((item) => item.key === shown)!.hint}; taqımlar birləşmələr üzrə, İT ixtisası ayrıca. Xananı seçin: aralıq imtahan nəticələri açılır.</p>
          </div>
          <MetricSwitch value={shown} onChange={setMetric} totalsKnown={totalsKnown} />
        </div>
        <div className="border-b border-slate-200 px-4 py-2.5"><HeatLegend steps={STEPS[shown]} label={`Rənglərin mənası: ${METRICS.find((item) => item.key === shown)!.label.toLocaleLowerCase('az')}`} /></div>
        <div className="px-3 py-3">
          {loading ? <WorkspaceEmpty loading title="İcmal yüklənir" /> : data && data.cells.length ? (
            <HeatTable
              caption="Fənlər və taqımlar üzrə imtahan göstəriciləri"
              rows={rows}
              groups={groups}
              steps={STEPS[shown]}
              cell={(team, row) => heatCell(cells.get(`${team}|${row.key}`), `${ordinal(team)} taqım · ${row.label}`)}
              rowTotal={(row) => heatCell(sumWhere((_, subject) => subject === Number(row.key)), row.label)}
              columnTotal={(team) => heatCell(sumWhere((cellTeam) => cellTeam === team), `${ordinal(team)} taqım`)}
              grandTotal={heatCell(total, 'Kurs')}
              onOpen={(team, row) => onOpenResults({ course: scope.course, team: String(team), subject: row.label })}
              testId="exams-heatmap"
              cellTestId="exams-heat-cell"
            />
          ) : <WorkspaceEmpty icon={Grid3x3} title="Bu semestr üçün hələ məlumat yoxdur" />}
        </div>
      </section>

      {data && data.cells.length > 0 && !loading && (
        <>
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            <section className={`${card} p-4`} aria-labelledby="exams-midterms-title" data-testid="exams-midterms">
              <h3 id="exams-midterms-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><ListChecks className="h-4 w-4 text-brand" />Aralıq imtahan nəticələri</h3>
              <p className="mb-3 mt-1 text-xs text-slate-600">Fənnin sxemindəki aralıq imtahanlardan daxil edilmiş nəticələr; ən az daxil edilənlər yuxarıda.</p>
              {midtermBySubject.length ? (
                <ul className="space-y-2">
                  {midtermBySubject.map((item) => {
                    const share = Math.round((item.entered / item.due) * 100);
                    return (
                      <li key={item.subject} className="grid grid-cols-[minmax(0,1fr)_7rem_4.5rem] items-center gap-3 text-sm" title={`${item.subject}: ${count(item.entered)} / ${count(item.due)} nəticə`}>
                        <span className="truncate text-slate-800">{item.subject}</span>
                        <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-slate-100">
                          <span className="grow-x block h-full rounded-full bg-ramp-3" style={{ width: `${share}%` }} />
                        </span>
                        <span className="text-right text-xs font-semibold tabular-nums text-slate-900">{share}%</span>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="text-sm text-slate-600">Bu kursun fənlərinin sxemlərində aralıq imtahan yoxdur.</p>}
            </section>
            <section className={`${card} p-4`} aria-labelledby="exams-letters-title" data-testid="exams-letters">
              <h3 id="exams-letters-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Users className="h-4 w-4 text-brand" />Yekun qiymətlər</h3>
              <p className="mb-3 mt-1 text-xs text-slate-600">{letterCount ? `${count(letterCount)} kursant-fənn üzrə semestr nəticəsi` : 'Semestr imtahanının nəticələri daxil ediləndə burada görünəcək.'}</p>
              {letterCount > 0 && (
                <ul className="flex h-40 items-end gap-3">
                  {LETTERS.map(({ letter, label }, index) => {
                    const value = data.letters[letter] || 0;
                    return (
                      <li key={letter} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${letter} (${label}): ${count(value)}`}>
                        <span className="sr-only">{letter}, {label}: {count(value)}</span>
                        <span aria-hidden="true" className="text-[11px] font-semibold tabular-nums text-slate-700">{value || ''}</span>
                        <span aria-hidden="true" className={cn('grow-y w-full max-w-12 rounded-t-[5px]', letter === 'F' ? 'bg-danger' : 'bg-ramp-3')} style={{ height: `${value ? Math.max(4, (value / letterMax) * 110) : 2}px`, animationDelay: `${index * 40}ms` }} />
                        <span aria-hidden="true" className="text-xs font-bold text-slate-800">{letter}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {data.notAdmitted.length > 0 && (
            <section className={card} aria-labelledby="exams-not-admitted-title" data-testid="exams-not-admitted">
              <div className="border-b border-slate-200 px-4 py-4">
                <h3 id="exams-not-admitted-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><TriangleAlert className="h-4 w-4 text-danger" />İmtahana buraxılmayanlar</h3>
                <p className="mt-1 text-xs text-slate-600">{count(data.notAdmittedCount)} kursant-fənn{data.notAdmittedCount > data.notAdmitted.length ? `; ilk ${data.notAdmitted.length}-i göstərilir` : ''}. Kursantı seçin: profili açılır.</p>
              </div>
              <div className="max-h-[30rem] overflow-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="sticky top-0 border-b border-slate-300 bg-slate-100">
                    <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                      <th className="px-4 py-2.5">Kursant</th>
                      <th className="px-4 py-2.5">Taqım</th>
                      <th className="px-4 py-2.5">Fənn</th>
                      <th className="px-4 py-2.5 text-right">Bal</th>
                      <th className="px-4 py-2.5 text-right">Qiymət</th>
                      <th className="px-4 py-2.5">Səbəb</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {data.notAdmitted.map((row) => (
                      <tr key={`${row.studentId}-${row.subject}`} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <button type="button" onClick={() => void profile.open(row.studentId)} className="text-left">
                            <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand">{row.studentName}</span>
                            <span className="block text-xs text-slate-600">{row.studentNumber}</span>
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{ordinal(row.team)} taqım{itPlatoons.has(`${scope.course}|${row.team}`) && <ItTag className="ml-1.5" />}</td>
                        <td className="max-w-[16rem] px-4 py-2.5 text-slate-800">{row.subject}</td>
                        <td className={cn('px-4 py-2.5 text-right font-semibold tabular-nums', row.preExamTotal < data.rules.admissionMinScore ? 'text-danger' : 'text-slate-900')}>{row.preExamTotal}</td>
                        <td className={cn('px-4 py-2.5 text-right font-semibold tabular-nums', row.gradeCount < data.rules.admissionMinGrades ? 'text-danger' : 'text-slate-900')}>{row.gradeCount}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">{row.issues.join('; ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
