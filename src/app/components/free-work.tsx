import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { useAcademySettings, useExamOptions } from '@/app/lib/session-store';
import { fetchFreeWorkOverview, type FreeWorkOverviewResponse } from '@/app/lib/statistics-api';
import { exportTableAsExcel, exportTableAsPdf } from '@/app/lib/table-export';
import { Select } from '@/app/components/ui/select';
import type { FreeWorkFocus } from '@/app/leadership/free-work-overview';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import {
  ExportMenu,
  GRADE_BANDS,
  ScopeFields,
  SortableTh,
  gradeBand,
  gradeChip,
  gradeTone,
  labelClass,
  inputClass,
  scopeFileName,
  scopeLabel,
  th,
  useExtractScope,
  type GradeBand,
  type SortDir,
} from '@/app/components/extract-shared';

type View = 'students' | 'works';
type Band = GradeBand | 'missing';
type FreeWork = FreeWorkOverviewResponse['records'][number];

// A free work is a sheet of 10 questions; its score is the number of right answers (0–10), on the
// same scale as grades. A cadet falls into the band of their lowest work, as on the grade extract.
const freeWorkBands = (): Array<{ key: Band; label: string; hint: string; chip: string }> => [
  ...GRADE_BANDS.map((band) => ({ key: band.key as Band, label: band.label, hint: `${band.range} bal`, chip: band.chip })),
  { key: 'missing', label: 'Təhvil verməyib', hint: 'ən azı bir fəndən işi yoxdur', chip: 'border-slate-300 bg-slate-100 text-slate-700' },
];
const round = (value: number) => Math.round(value * 10) / 10;
const isRight = (answer: number | string) => Number(answer) > 0;

function Answers({ answers }: { answers: FreeWork['answers'] }) {
  if (!answers.length) return <span className="text-meta">—</span>;
  return (
    <span className="inline-flex gap-0.5" aria-label={`${answers.filter(isRight).length} düz cavab, ${answers.length - answers.filter(isRight).length} səhv`}>
      {answers.map((answer, index) => (
        <span
          key={index}
          title={`${ordinal(index + 1)} sual: ${isRight(answer) ? 'düz' : 'səhv'}`}
          className={`h-3.5 w-3.5 rounded-[3px] ${isRight(answer) ? 'bg-success' : 'bg-danger-border'}`}
        />
      ))}
    </span>
  );
}

export function FreeWorkPanel({ focus = null }: { focus?: (FreeWorkFocus & { nonce: number }) | null } = {}) {
  const { grading } = useAcademySettings().settings;
  const { options, error: optionsError } = useExamOptions();
  const scope = useExtractScope(options);
  const [subjectChoice, setSubjectChoice] = useState('');
  const [data, setData] = useState<FreeWorkOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>('students');
  const [band, setBand] = useState<Band | 'all'>('all');
  const [sort, setSort] = useState<{ key: string; dir: SortDir }>({ key: 'average', dir: 'asc' });
  const profile = useCadetProfile();
  const bands = freeWorkBands();
  // Re-evaluate band helpers whenever the academy's grading scale changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bandOf = useCallback((score: number) => gradeBand(score), [grading]);

  // A cell or a platoon of the overview opens the extract on it.
  useEffect(() => {
    if (!focus) return;
    scope.choose(focus.course, focus.team);
    setSubjectChoice(focus.subject || '');
    // Only a new request moves the extract; the scope it sets is the extract's own afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  // A subject the new platoon does not have falls back to every subject.
  const subject = scope.subjects.includes(subjectChoice) ? subjectChoice : '';

  useEffect(() => setBand('all'), [scope.course, scope.team]);

  useEffect(() => {
    const course = Number(scope.course);
    if (!course) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchFreeWorkOverview({ course, team: scope.teamNumber, teams: scope.unit?.teams.join(','), subject: subject || undefined })
      .then((loaded) => !cancelled && setData(loaded))
      .catch((loadError) => {
        if (cancelled) return;
        setData(null);
        setError(loadError instanceof Error ? loadError.message : 'Sərbəst işlər yüklənmədi');
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [scope.course, scope.teamNumber, scope.unit, subject]);

  const records = useMemo(() => data?.records || [], [data]);
  // The platoon's subjects plus any subject a work was handed in for (e.g. one no longer taught).
  const subjects = useMemo(() => {
    const list = subject ? [subject] : [...scope.subjects];
    records.forEach((record) => !subject && record.subject && !list.includes(record.subject) && list.push(record.subject));
    return list;
  }, [subject, scope.subjects, records]);

  // A subject nobody in a platoon has handed a work for has not been given one there yet: its
  // empty cells are not "not handed in".
  const assigned = useMemo(() => new Set(records.map((record) => `${record.team}|${record.subject}`)), [records]);

  // One row per cadet of the platoon: their works in each subject (none = not handed in). A cadet
  // may hand in several works in one subject; the cell then shows their average.
  const students = useMemo(() => {
    if (!options) return [];
    const bySubject = new Map<string, FreeWork[]>();
    records.forEach((record) => {
      const key = `${record.studentId}|${record.subject}`;
      bySubject.set(key, [...(bySubject.get(key) || []), record]);
    });
    return options.students
      .filter((student) => String(student.course) === scope.course && (!scope.teamList || scope.teamList.includes(Number(student.team))))
      .map((student) => {
        const cells = subjects.map((item) => {
          const works = (bySubject.get(`${student.id}|${item}`) || []).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
          if (works.length) return { score: round(works.reduce((sum, work) => sum + work.totalScore, 0) / works.length), works, assigned: true };
          return { score: null, works, assigned: assigned.has(`${student.team}|${item}`) };
        });
        const all = cells.flatMap((cell) => cell.works);
        const average = all.length ? round(all.reduce((sum, work) => sum + work.totalScore, 0) / all.length) : null;
        const lowest = all.length ? Math.min(...all.map((work) => work.totalScore)) : null;
        return {
          id: student.id,
          name: student.fullName,
          number: student.studentNumber,
          team: student.team,
          cells,
          average,
          band: lowest === null ? null : bandOf(lowest),
          missing: cells.filter((cell) => cell.score === null && cell.assigned).length,
        };
      });
  }, [options, records, subjects, assigned, scope.course, scope.teamList, bandOf]);

  const counts = useMemo(() => {
    const result: Record<Band, number> = { fail: 0, satisfactory: 0, good: 0, excellent: 0, missing: 0 };
    if (view === 'works') records.forEach((record) => (result[bandOf(record.totalScore)] += 1));
    else students.forEach((student) => {
      if (student.missing) result.missing += 1;
      if (student.band) result[student.band] += 1;
    });
    return result;
  }, [records, students, view, bandOf]);

  const visibleStudents = useMemo(() => {
    const list = students.filter((student) =>
      band === 'all' ? true : band === 'missing' ? student.missing > 0 : student.band === band
    );
    const value = (student: (typeof students)[number]) =>
      sort.key === 'name' ? student.name
        : sort.key === 'team' ? student.team
          : sort.key === 'average' ? student.average ?? -1
            : student.cells[Number(sort.key)]?.score ?? -1;
    return list.sort((a, b) => {
      const left = value(a);
      const right = value(b);
      const order = typeof left === 'string' ? left.localeCompare(String(right), 'az') : left - Number(right);
      return (sort.dir === 'asc' ? order : -order) || a.name.localeCompare(b.name, 'az');
    });
  }, [students, band, sort]);

  const visibleWorks = useMemo(() => {
    const list = records.filter((record) => band === 'all' || band === 'missing' || bandOf(record.totalScore) === band);
    const value = (record: FreeWork) =>
      sort.key === 'name' ? record.studentName
        : sort.key === 'team' ? Number(record.team)
          : sort.key === 'subject' ? record.subject
            : sort.key === 'date' ? String(record.date || '')
              : record.totalScore;
    return list.sort((a, b) => {
      const left = value(a);
      const right = value(b);
      const order = typeof left === 'string' ? left.localeCompare(String(right), 'az') : left - Number(right);
      return (sort.dir === 'asc' ? order : -order) || a.studentName.localeCompare(b.studentName, 'az');
    });
  }, [records, band, sort, bandOf]);

  const average = records.length ? round(records.reduce((sum, record) => sum + record.totalScore, 0) / records.length) : null;
  const missingCadets = students.filter((student) => student.missing > 0).length;

  const showTeam = scope.manyTeams;
  const pickView = (next: View) => {
    setView(next);
    setBand('all');
    setSort(next === 'students' ? { key: 'average', dir: 'asc' } : { key: 'score', dir: 'asc' });
  };
  const toggleSort = (key: string) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  const header = (label: string, key: string) => <SortableTh label={label} active={sort.key === key} dir={sort.dir} onClick={() => toggleSort(key)} />;

  const exportView = async (format: 'pdf' | 'excel') => {
    const subtitle = `${scopeLabel(scope)} · ${subject || 'bütün fənlər'}`;
    const team = (value: string | number) => (showTeam ? [ordinal(Number(value))] : []);
    const table = view === 'students'
      ? {
          title: 'Sərbəst işlər',
          subtitle,
          columns: ['Kursant', 'Vəsiqə', ...(showTeam ? ['Taqım'] : []), ...subjects, 'Orta'],
          rows: visibleStudents.map((student) => [
            student.name,
            student.number,
            ...team(student.team),
            ...student.cells.map((cell) => (cell.score !== null ? cell.score : cell.assigned ? 'təhvil verməyib' : '—')),
            student.average ?? '',
          ]),
          fileBase: `serbest-isler_${scopeFileName(scope)}`,
        }
      : {
          title: 'Sərbəst işlər — bütün işlər',
          subtitle,
          columns: ['Kursant', 'Vəsiqə', ...(showTeam ? ['Taqım'] : []), 'Fənn', 'Düz cavab', 'Bal (10)', 'Tarix', 'Müəllim'],
          rows: visibleWorks.map((record) => [
            record.studentName,
            record.studentNumber,
            ...team(record.team),
            record.subject,
            `${record.answers.filter(isRight).length} / ${record.answers.length}`,
            record.totalScore,
            record.date ? formatDate(record.date) : '',
            record.teacher || '',
          ]),
          fileBase: `serbest-isler-butun_${scopeFileName(scope)}`,
        };
    try {
      if (format === 'pdf') await exportTableAsPdf(table);
      else await exportTableAsExcel(table);
    } catch (exportError) {
      toast.error(exportError instanceof Error ? exportError.message : 'Fayl hazırlanmadı');
    }
  };

  const shownCount = view === 'students' ? visibleStudents.length : visibleWorks.length;

  return (
    <div className="space-y-5">
      {profile.dialog}
      <section aria-label="Sərbəst işlərin seçimləri" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <ScopeFields options={options} value={scope} label="Sərbəst işlər" />
          <label className="block">
            <span className={labelClass}>Fənn</span>
            <Select aria-label="Sərbəst işlər fənni" value={subject} onChange={(event) => { setSubjectChoice(event.target.value); setBand('all'); }} className={inputClass}>
              <option value="">Bütün fənlər</option>
              {scope.subjects.map((item) => <option key={item} value={item}>{item}</option>)}
            </Select>
          </label>
        </div>
      </section>

      {(error || optionsError) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error || optionsError}</div>}

      <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="free-work">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <p className="text-sm text-slate-600">
            {loading || !data ? 'Yüklənir...' : (
              <>
                {students.length} kursant
                <span className="mx-2 text-meta">·</span>{records.length} iş
                <span className="mx-2 text-meta">·</span>orta bal <b className={average === null ? 'text-slate-900' : gradeTone(average)}>{average ?? '—'}</b> / 10
                {missingCadets > 0 && (<><span className="mx-2 text-meta">·</span><span className="font-semibold text-danger">{missingCadets} kursant işi təhvil verməyib</span></>)}
              </>
            )}
          </p>
          <ExportMenu label="İxrac" disabled={!data || shownCount === 0} onExport={(format) => void exportView(format)} />
        </div>

        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3">
          <div role="tablist" aria-label="Görünüş" className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
            {([['students', 'Kursantlar'], ['works', 'Bütün işlər']] as Array<[View, string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                onClick={() => pickView(key)}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${view === key ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Qruplar" className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={band === 'all'}
              onClick={() => setBand('all')}
              className={`rounded-lg border px-3 py-1.5 text-sm ${band === 'all' ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}
            >
              Hamısı
            </button>
            {bands.filter((item) => view === 'students' || item.key !== 'missing').map((item) => (
              <button
                key={item.key}
                type="button"
                aria-pressed={band === item.key}
                title={item.hint}
                onClick={() => setBand(band === item.key ? 'all' : item.key)}
                disabled={counts[item.key] === 0}
                className={`rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40 ${band === item.key ? 'border-brand bg-brand text-white' : item.chip}`}
              >
                {item.label} <b>{counts[item.key]}</b>
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {view === 'students' ? (
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-slate-300 bg-slate-100">
                <tr>
                  {header('Kursant', 'name')}
                  {showTeam && header('Taqım', 'team')}
                  {subjects.map((item, index) => (
                    <SortableTh key={item} label={item} active={sort.key === String(index)} dir={sort.dir} onClick={() => toggleSort(String(index))} />
                  ))}
                  {header('Orta', 'average')}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleStudents.length === 0 ? (
                  <tr><td colSpan={subjects.length + (showTeam ? 3 : 2)} className="px-4 py-10 text-center text-slate-600">{loading ? 'Yüklənir...' : 'Bu seçim üzrə kursant yoxdur'}</td></tr>
                ) : visibleStudents.map((student) => (
                  <tr key={student.id} className="hover:bg-slate-200">
                    <td className="px-4 py-2.5">
                      <button type="button" onClick={() => void profile.open(student.id)} className="text-left">
                        <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{student.name}</span>
                        <span className="block text-xs text-meta">{student.number}</span>
                      </button>
                    </td>
                    {showTeam && <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{ordinal(student.team)} taqım</td>}
                    {student.cells.map((cell, index) => (
                      <td key={index} className="px-4 py-2.5">
                        {cell.score === null && !cell.assigned ? (
                          <span className="text-meta" title="Bu fəndən sərbəst iş hələ verilməyib">—</span>
                        ) : cell.score === null ? (
                          <span className="text-xs font-semibold text-danger">təhvil verməyib</span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1.5"
                            title={cell.works.map((work) => `${work.date ? formatDate(work.date) : '—'}: ${work.totalScore} bal`).join('\n')}
                          >
                            <span className={`inline-flex min-w-9 justify-center rounded border px-1.5 py-0.5 text-xs font-semibold ${gradeChip(cell.score)}`}>{cell.score}</span>
                            {cell.works.length > 1 && <span className="text-xs text-meta">{cell.works.length} iş</span>}
                          </span>
                        )}
                      </td>
                    ))}
                    <td className={`px-4 py-2.5 font-semibold ${student.average === null ? 'text-meta' : gradeTone(student.average)}`}>{student.average ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-[860px] text-sm">
              <thead className="border-b border-slate-300 bg-slate-100">
                <tr>
                  {header('Kursant', 'name')}
                  {showTeam && header('Taqım', 'team')}
                  {header('Fənn', 'subject')}
                  <th className={th}>Cavablar</th>
                  {header('Bal', 'score')}
                  {header('Tarix', 'date')}
                  <th className={th}>Müəllim</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleWorks.length === 0 ? (
                  <tr><td colSpan={showTeam ? 7 : 6} className="px-4 py-10 text-center text-slate-600">{loading ? 'Yüklənir...' : 'Bu seçim üzrə sərbəst iş yoxdur'}</td></tr>
                ) : visibleWorks.map((record) => (
                  <tr key={record.id} className="hover:bg-slate-200">
                    <td className="px-4 py-2.5">
                      <button type="button" onClick={() => void profile.open(record.studentId)} className="text-left">
                        <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{record.studentName}</span>
                        <span className="block text-xs text-meta">{record.studentNumber}</span>
                      </button>
                    </td>
                    {showTeam && <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{ordinal(Number(record.team))} taqım</td>}
                    <td className="px-4 py-2.5 text-slate-700">{record.subject}</td>
                    <td className="px-4 py-2.5"><Answers answers={record.answers} /></td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-flex min-w-9 justify-center rounded border px-1.5 py-0.5 text-xs font-semibold ${gradeChip(record.totalScore)}`}>{record.totalScore}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{record.date ? formatDate(record.date) : '—'}</td>
                    <td className="px-4 py-2.5 text-slate-700">{record.teacher || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
