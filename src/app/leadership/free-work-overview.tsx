// "Ümumi baxış" of the free works: one course at a glance. The subjects' works against the platoons
// (birləşmələr in order, the İT platoons together), how much of the given work each platoon has
// handed in, how hard each question was, and the cadets who still owe a work. A cell or a platoon
// opens the extract on it.
import { useMemo, useState } from 'react';
import { ClipboardCheck, FileQuestion, Grid3x3, ListChecks, TriangleAlert, UserRoundX, Users } from 'lucide-react';
import { useExamOptions } from '@/app/lib/session-store';
import { fetchFreeWorkSummary, type FreeWorkSummaryResponse } from '@/app/lib/statistics-api';
import { useCourseOverview } from '@/app/lib/use-overview';
import { isItSubject } from '@/app/lib/platoon-groups';
import { ItTag, useItPlatoons, usePlatoonGroups } from '@/app/components/platoon-picker';
import { inputClass, labelClass, useExtractScope } from '@/app/components/extract-shared';
import { HEAT_STEPS } from '@/app/components/statistics/grade-insights';
import { HeatLegend, HeatTable, UnitBars, type HeatCell, type HeatRow } from '@/app/components/statistics/insight-charts';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import { Select } from '@/app/components/ui/select';
import { WorkspaceEmpty, WorkspaceMetric } from '@/app/components/workspace-ui';
import { CourseSwitch } from '@/app/leadership/grades-overview';
import { cn } from '@/app/components/ui/utils';
import { ordinal } from '@backend/services/ordinals';
import { formatCount } from '@/app/lib/format';
import { gradeBandRange } from '@backend/services/academySettings';

export type FreeWorkFocus = { course: string; team: string; subject?: string };

type Cell = { works: number; sum: number; cadets: number; bands: number[] };
const count = (value: number) => formatCount(value);
const tenth = (value: number) => Math.round(value * 10) / 10;
const card = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const averageOf = (cell?: Cell | null) => (cell?.works ? tenth(cell.sum / cell.works) : null);
const add = (target: Cell, cell: Cell) => {
  target.works += cell.works;
  target.sum += cell.sum;
  target.cadets += cell.cadets;
  cell.bands.forEach((value, band) => (target.bands[band] += value));
  return target;
};
const empty = (): Cell => ({ works: 0, sum: 0, cadets: 0, bands: [0, 0, 0, 0] });

// The questions of a subject's works: the share of works that answered each one right; a question
// fewer than half got right is marked as the hard one it is.
function Questions({ item }: { item: FreeWorkSummaryResponse['questions'][number] }) {
  return (
    <figure data-testid="free-work-questions">
      <figcaption className="sr-only">{item.subject}: sualların düz cavab payı</figcaption>
      <ul className="flex h-40 items-end gap-2">
        {item.right.map((right, index) => {
          const share = item.works ? Math.round((right / item.works) * 100) : 0;
          return (
            <li key={index} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${ordinal(index + 1)} sual: ${count(right)} / ${count(item.works)} iş düz cavab verib (${share}%)`}>
              <span className="sr-only">{ordinal(index + 1)} sual: {share}% düz</span>
              <span aria-hidden="true" className={cn('text-[11px] font-semibold tabular-nums', share < 50 ? 'text-danger' : 'text-slate-700')}>{share}%</span>
              <span aria-hidden="true" className={cn('grow-y w-full max-w-10 rounded-t-[5px]', share < 50 ? 'bg-danger' : 'bg-ramp-3')} style={{ height: `${Math.max(3, share * 1.1)}px`, animationDelay: `${index * 35}ms` }} />
              <span aria-hidden="true" className="text-[11px] tabular-nums text-meta">{index + 1}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-600"><span aria-hidden="true" className="h-2 w-2 rounded-sm bg-danger" />işlərin yarısından azı düz cavab verib</p>
    </figure>
  );
}

export function FreeWorkOverview({ onOpenExtract }: { onOpenExtract: (focus: FreeWorkFocus) => void }) {
  const { options, error: optionsError } = useExamOptions();
  const scope = useExtractScope(options);
  const [questionSubject, setQuestionSubject] = useState('');
  const profile = useCadetProfile();
  const itPlatoons = useItPlatoons();

  // Free works are counted over the whole semester; the period is not a choice here.
  const { data, loading, error } = useCourseOverview<FreeWorkSummaryResponse>('free-work', (course) => fetchFreeWorkSummary(course), Number(scope.course) || 0, 'semester', 'semester');
  const teams = useMemo(() => (data?.teams.length ? data.teams : scope.teams).map(String), [data, scope.teams]);
  const groups = usePlatoonGroups(scope.course, teams);
  const cells = useMemo(() => {
    const map = new Map<string, Cell>();
    for (const [team, subject, works, sum, cadets, ...bands] of data?.cells || []) map.set(`${team}|${subject}`, { works, sum, cadets, bands });
    return map;
  }, [data]);
  const sum = (filter: (team: number, subject: number) => boolean) => {
    const total = empty();
    for (const [key, cell] of cells) {
      const [team, subject] = key.split('|').map(Number);
      if (filter(team, subject)) add(total, cell);
    }
    return total;
  };
  const total = useMemo(() => sum(() => true), [cells]); // eslint-disable-line react-hooks/exhaustive-deps
  // Given works: a subject counts in a platoon once anyone there has handed a work in.
  const given = useMemo(() => {
    const map = new Map<number, number>();
    for (const key of cells.keys()) {
      const team = Number(key.split('|')[0]);
      map.set(team, (map.get(team) || 0) + 1);
    }
    return map;
  }, [cells]);
  const completion = (team: number) => {
    const expected = (data?.cadets[String(team)] || 0) * (given.get(team) || 0);
    if (!expected) return null;
    const handed = [...cells.entries()].filter(([key]) => Number(key.split('|')[0]) === team).reduce((done, [, cell]) => done + cell.cadets, 0);
    return Math.round((handed / expected) * 1000) / 10;
  };
  const expectedAll = (data?.teams || []).reduce((sumAll, team) => sumAll + (data?.cadets[String(team)] || 0) * (given.get(team) || 0), 0);
  const completionAll = expectedAll ? Math.round((total.cadets / expectedAll) * 1000) / 10 : null;
  const average = averageOf(total);
  const questionItems = data?.questions || [];
  const question = questionItems.find((item) => item.subject === questionSubject) || [...questionItems].sort((left, right) => right.works - left.works)[0];

  const rows = useMemo<HeatRow[]>(() => {
    const listed = (data?.subjects || []).map((subject, index) => ({ key: String(index), label: subject }));
    return [
      ...listed.filter((row) => !isItSubject(row.label)),
      ...listed.filter((row) => isItSubject(row.label)).map((row) => ({ ...row, section: 'İT ixtisası fənləri' })),
    ];
  }, [data]);
  const heatCell = (cell: Cell | undefined, title: string, cadets?: number): HeatCell | null => {
    const value = averageOf(cell);
    if (!cell || value === null) return null;
    const handed = cadets ? ` · ${count(cell.cadets)} / ${count(cadets)} kursant təhvil verib` : '';
    return { value, text: value.toFixed(1), title: `${title}: orta bal ${value.toFixed(1)} · ${count(cell.works)} iş${handed} · ${gradeBandRange(0)}: ${Math.round((cell.bands[0] / cell.works) * 100)}%` };
  };

  return (
    <div className="space-y-5" data-testid="free-work-overview">
      {profile.dialog}
      <section className={`${card} p-4`} aria-label="İcmalın seçimləri">
        <span className={labelClass}>Kurs</span>
        <CourseSwitch courses={options?.courses || []} value={scope.course} onChange={(course) => scope.setCourse(course)} />
        <p className="mt-3 text-xs text-slate-600">Semestr ərzində təhvil verilmiş sərbəst işlər: hər iş 10 sualdan ibarətdir, balı düz cavabların sayıdır.</p>
      </section>

      {(error || optionsError) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error || optionsError}</div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="free-work-overview-figures">
        <WorkspaceMetric label="Təhvil verilmiş işlər" icon={ClipboardCheck} loading={loading} value={data ? count(total.works) : '—'} hint={data ? `${count(data.subjects.length)} fənn üzrə` : undefined} />
        <WorkspaceMetric label="Orta bal" icon={ListChecks} loading={loading} value={average === null ? '—' : average.toFixed(1)} hint={total.works ? `10 bal üzrə · ${gradeBandRange(0)}: ${Math.round((total.bands[0] / total.works) * 100)}%` : undefined} />
        <WorkspaceMetric label="Təhvil vermə" icon={Users} tone={completionAll !== null && completionAll < 85 ? 'amber' : 'emerald'} loading={loading} value={completionAll === null ? '—' : `${completionAll}%`} hint="verilmiş işlərin təhvil verilən payı" />
        <WorkspaceMetric label="Borcu olan kursantlar" icon={UserRoundX} tone={data && data.missingCadets > 0 ? 'amber' : 'blue'} loading={loading} value={data ? count(data.missingCadets) : '—'} hint="ən azı bir işi təhvil verməyib" />
      </div>

      <section className={card} aria-labelledby="free-work-heatmap-title">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4">
          <div>
            <h3 id="free-work-heatmap-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Grid3x3 className="h-4 w-4 text-brand" />Fənlər və taqımlar</h3>
            <p className="mt-1 text-xs text-slate-600">Hər xana taqımın fənn üzrə işlərinin orta balıdır; boş xana: o taqıma hələ iş verilməyib. Xananı seçin: çıxarış açılır.</p>
          </div>
          <HeatLegend steps={HEAT_STEPS} label="Rənglərin mənası: orta bal" />
        </div>
        <div className="px-3 py-3">
          {loading ? <WorkspaceEmpty loading title="İcmal yüklənir" /> : data && data.cells.length ? (
            <HeatTable
              caption="Fənlər və taqımlar üzrə sərbəst işlərin orta balı"
              rows={rows}
              groups={groups}
              steps={HEAT_STEPS}
              totalLabel="Orta"
              cell={(team, row) => heatCell(cells.get(`${team}|${row.key}`), `${ordinal(team)} taqım · ${row.label}`, data.cadets[String(team)])}
              rowTotal={(row) => heatCell(sum((_, subject) => subject === Number(row.key)), row.label)}
              columnTotal={(team) => heatCell(sum((cellTeam) => cellTeam === team), `${ordinal(team)} taqım`)}
              grandTotal={heatCell(total, 'Kurs')}
              onOpen={(team, row) => onOpenExtract({ course: scope.course, team: String(team), subject: row.label })}
              testId="free-work-heatmap"
              cellTestId="free-work-heat-cell"
            />
          ) : <WorkspaceEmpty icon={Grid3x3} title="Bu kursda hələ sərbəst iş yoxdur" />}
        </div>
      </section>

      {data && data.cells.length > 0 && !loading && (
        <>
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <section className={`${card} p-4`} aria-labelledby="free-work-platoons-title">
              <h3 id="free-work-platoons-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Users className="h-4 w-4 text-brand" />Təhvil vermə: birləşmələr və taqımlar</h3>
              <p className="mb-3 mt-1 text-xs text-slate-600">Taqıma verilmiş işlərin neçə faizi təhvil verilib; yanında işlərin orta balı. Taqımı seçin: çıxarış açılır.</p>
              <UnitBars
                groups={groups}
                testId="free-work-platoons"
                noteLabel="Orta bal"
                onOpen={(team) => onOpenExtract({ course: scope.course, team })}
                groupFigure={(group) => {
                  const shares = group.teams.map((team) => completion(Number(team))).filter((value): value is number => value !== null);
                  return shares.length ? <><b className="tabular-nums text-slate-900">{tenth(shares.reduce((a, b) => a + b, 0) / shares.length)}%</b> təhvil</> : '—';
                }}
                bar={(team) => {
                  const share = completion(Number(team));
                  if (share === null) return null;
                  const teamAverage = averageOf(sum((cellTeam) => cellTeam === Number(team)));
                  return { share: share / 100, text: `${share}%`, low: share < 70, note: teamAverage === null ? undefined : teamAverage.toFixed(1), noteLow: teamAverage !== null && teamAverage < 4.5, label: `${ordinal(team)} taqım: ${share}% təhvil verilib` };
                }}
              />
            </section>
            {question && (
              <section className={`${card} p-4`} aria-labelledby="free-work-questions-title">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 id="free-work-questions-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><FileQuestion className="h-4 w-4 text-brand" />Sualların çətinliyi</h3>
                    <p className="mt-1 text-xs text-slate-600">Hər sual üzrə düz cavab verən işlərin payı · {count(question.works)} iş</p>
                  </div>
                  <label className="block w-full sm:w-64">
                    <span className="sr-only">Fənn</span>
                    <Select aria-label="Sualların fənni" value={question.subject} onChange={(event) => setQuestionSubject(event.target.value)} className={inputClass}>
                      {questionItems.map((item) => <option key={item.subject} value={item.subject}>{item.subject}</option>)}
                    </Select>
                  </label>
                </div>
                <div className="mt-4"><Questions item={question} /></div>
              </section>
            )}
          </div>

          {data.missing.length > 0 && (
            <section className={card} aria-labelledby="free-work-missing-title" data-testid="free-work-missing">
              <div className="border-b border-slate-200 px-4 py-4">
                <h3 id="free-work-missing-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><TriangleAlert className="h-4 w-4 text-warning" />İşini təhvil verməyən kursantlar</h3>
                <p className="mt-1 text-xs text-slate-600">{count(data.missingCadets)} kursant; taqımına verilmiş, amma təhvil vermədiyi işlər.{data.missingCadets > data.missing.length ? ` İlk ${data.missing.length}-i göstərilir.` : ''}</p>
              </div>
              <div className="max-h-[28rem] overflow-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="sticky top-0 border-b border-slate-300 bg-slate-100">
                    <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                      <th className="px-4 py-2.5">Kursant</th>
                      <th className="px-4 py-2.5">Taqım</th>
                      <th className="px-4 py-2.5">Təhvil verilməyən işlər</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {data.missing.map((row) => (
                      <tr key={row.studentId} className="align-top hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <button type="button" onClick={() => void profile.open(row.studentId)} className="text-left">
                            <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand">{row.studentName}</span>
                            <span className="block text-xs text-slate-600">{row.studentNumber}</span>
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{ordinal(row.team)} taqım{itPlatoons.has(`${scope.course}|${row.team}`) && <ItTag className="ml-1.5" />}</td>
                        <td className="px-4 py-2.5">
                          <span className="flex flex-wrap gap-1.5">
                            {row.subjects.map((subject) => <span key={subject} className="rounded-md border border-warning-border bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning-strong">{subject}</span>)}
                          </span>
                        </td>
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
