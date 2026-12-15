import { Fragment, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDownRight, ArrowUpRight, ChevronDown, Minus, TrendingUp, Users } from 'lucide-react';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { useExamOptions } from '@/app/lib/session-store';
import { fetchGradeExtract, type GradeExtractResponse } from '@/app/lib/statistics-api';
import { exportTableAsExcel, exportTableAsPdf, type ExportTable } from '@/app/lib/table-export';
import { bakuToday } from '@/app/lib/academy-time';
import { usePlatoonGroups } from '@/app/components/platoon-picker';
import type { ExtractFocus } from '@/app/leadership/grades-overview';
import { DateField } from '@/app/components/ui/date-field';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import { PlatoonBars, Sparkline, WeeklyTrend, totalsBy, useGradeOverview, type Totals } from '@/app/components/statistics/grade-insights';
import { useSlidingPill } from '@/app/components/ui/sliding-pill';
import { cn } from '@/app/components/ui/utils';
import {
  ExportMenu,
  GRADE_BANDS,
  PERIODS,
  ScopeFields,
  SortableTh,
  gradeBand,
  gradeChip,
  gradeTone,
  inputClass,
  labelClass,
  periodRange,
  scopeFileName,
  scopeLabel,
  th,
  useExtractScope,
  type GradeBand,
  type Period, useSharedPeriod } from '@/app/components/extract-shared';
import { Select } from '@/app/components/ui/select';
import { academySettings, gradeBandRange } from '@backend/services/academySettings';

type Group = GradeBand | 'none';
type SortKey = 'name' | 'team' | 'group' | 'count' | 'average' | 'trend';
// How a cadet's group is read: by the lowest grade (one 0–4 makes the cadet qeyri-kafi, the
// academy's rule) or by the average.
type Rule = 'lowest' | 'average';

// The academy's scale (Texniki panel): an average belongs to the band of its rounded value.
function hintsFor(rule: Rule): Record<GradeBand, string> {
  const { failMax, satisfactoryMax, excellentMin } = academySettings().grading;
  return rule === 'lowest'
    ? {
        fail: `ən azı bir qiymət ${gradeBandRange(0)}`,
        satisfactory: `ən aşağı qiymət ${gradeBandRange(1)}`,
        good: `ən aşağı qiymət ${gradeBandRange(2)}`,
        excellent: `bütün qiymətlər ${gradeBandRange(3)}`,
      }
    : {
        fail: `orta qiymət ${failMax + 0.5}-dən aşağı`,
        satisfactory: `orta qiymət ${failMax + 0.5}–${satisfactoryMax + 0.4}`,
        good: `orta qiymət ${satisfactoryMax + 0.5}–${excellentMin - 0.6}`,
        excellent: `orta qiymət ${excellentMin - 0.5} və yuxarı`,
      };
}
const rules = (): Array<{ key: Rule; label: string; hint: string }> => [
  { key: 'lowest', label: 'Ən aşağı qiymətə görə', hint: `Kursant ən aşağı qiymətinin qrupundadır: bir ${gradeBandRange(0)} onu qeyri-kafi edir` },
  { key: 'average', label: 'Orta qiymətə görə', hint: 'Kursant orta qiymətinin qrupundadır' },
];
const groupsFor = (rule: Rule): Array<{ key: Group; label: string; hint: string; chip: string }> => [
  ...GRADE_BANDS.map((band) => ({ key: band.key as Group, label: band.label, hint: hintsFor(rule)[band.key], chip: band.chip })),
  { key: 'none', label: 'Qiymətsiz', hint: 'bu dövrdə qiyməti yoxdur', chip: 'border-slate-300 bg-slate-100 text-slate-700' },
];
const GROUP_ORDER: Record<Group, number> = { fail: 0, satisfactory: 1, good: 2, excellent: 3, none: 4 };
const groupOf = (values: number[], rule: Rule): Group => {
  if (values.length === 0) return 'none';
  return gradeBand(rule === 'lowest' ? Math.min(...values) : values.reduce((sum, value) => sum + value, 0) / values.length);
};
const averageOfValues = (values: number[]) => (values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null);
// The bands of the 10-point scale as an ordinal ramp: qeyri-kafi in the status red, then navy from light to dark.
const BAND_FILL = ['bg-danger', 'bg-slate-300', 'bg-ramp-5', 'bg-ramp-3'];
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

// The trend of a cadet: the last two weeks of the period against the weeks before, each with at
// least two grades; a change under 0.3 is steady.
const TREND_DAYS = 14;
function trendOf(grades: Array<{ date: string; grade: number }>, end: string) {
  const cutoff = addDays(end, -(TREND_DAYS - 1));
  const recent = grades.filter((grade) => grade.date >= cutoff && grade.date <= end).map((grade) => Number(grade.grade));
  const earlier = grades.filter((grade) => grade.date < cutoff).map((grade) => Number(grade.grade));
  if (recent.length < 2 || earlier.length < 2) return null;
  return Math.round(((averageOfValues(recent) as number) - (averageOfValues(earlier) as number)) * 10) / 10;
}

function Trend({ delta }: { delta: number | null }) {
  if (delta === null) return <span className="text-meta">—</span>;
  if (Math.abs(delta) < 0.3) return <span className="inline-flex items-center gap-1 text-xs text-slate-600" title="Son iki həftə əvvəlki həftələrlə eynidir"><Minus className="h-3.5 w-3.5" />sabit</span>;
  const up = delta > 0;
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums', up ? 'text-success' : 'text-danger')} title={`Son iki həftənin ortası əvvəlki həftələrdən ${Math.abs(delta).toFixed(1)} bal ${up ? 'yüksəkdir' : 'aşağıdır'}`}>
      {up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
      {up ? '+' : '−'}{Math.abs(delta).toFixed(1)}
    </span>
  );
}

// The grades by band: a thin bar of their shares and the four counts (0–4 in red).
function BandCounts({ bands }: { bands: number[] }) {
  const total = bands.reduce((sum, value) => sum + value, 0);
  if (!total) return null;
  return (
    <span className="flex flex-col gap-1" title={GRADE_BANDS.map((band, index) => `${band.range}: ${bands[index]}`).join(' · ')}>
      <span aria-hidden="true" className="flex h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
        {bands.map((value, index) => value > 0 && <span key={index} className={cn('h-full', BAND_FILL[index])} style={{ width: `${(value / total) * 100}%` }} />)}
      </span>
      <span className="text-[11px] tabular-nums text-slate-600">
        <span className={bands[0] ? 'font-semibold text-danger' : ''}>{bands[0]}</span> · {bands[1]} · {bands[2]} · {bands[3]}
      </span>
    </span>
  );
}

function RuleSwitch({ value, onChange }: { value: Rule; onChange: (rule: Rule) => void }) {
  const { ref, pill } = useSlidingPill<HTMLDivElement>(value);
  return (
    <div ref={ref} role="group" aria-label="Qrupun meyarı" data-sliding={pill ? '' : undefined} className="relative inline-flex gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5">
      {pill}
      {rules().map((rule) => (
        <button key={rule.key} type="button" aria-pressed={value === rule.key} title={rule.hint} onClick={() => onChange(rule.key)} className={cn('rounded-md px-2.5 py-1 text-xs font-semibold transition-colors', value === rule.key ? 'bg-brand text-white' : 'text-slate-700 hover:text-slate-900')}>
          {rule.label}
        </button>
      ))}
    </div>
  );
}

export function GradeExtractPanel({ focus = null }: { focus?: (ExtractFocus & { nonce: number }) | null }) {
  const { options, error: optionsError } = useExamOptions();
  const scope = useExtractScope(options);
  const [sharedPeriod, setSharedPeriod] = useSharedPeriod();
  const [filters, setFilters] = useState({ subject: '', period: sharedPeriod as Period, dateFrom: '', dateTo: '' });
  const [loaded, setLoaded] = useState<{ data: GradeExtractResponse; teams: number[] | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [group, setGroup] = useState<Group | 'all'>('all');
  const [rule, setRule] = useState<Rule>('lowest');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'group', dir: 'asc' });
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const profile = useCadetProfile();
  const extract = loaded?.data || null;

  // A cell or a platoon of the overview opens the extract on it, for the same period.
  useEffect(() => {
    if (!focus) return;
    scope.choose(focus.course, focus.team);
    setFilters({ subject: focus.subject || '', period: focus.period, dateFrom: focus.dateFrom, dateTo: focus.dateTo });
    // Only a new request moves the extract; the scope it sets is the extract's own afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  const groups = usePlatoonGroups(scope.course, scope.teams);
  // A birləşmə or the İT platoons together, chosen on the platoon field.
  const unit = scope.unit;
  // The platoons the extract covers: a unit's, one, or every platoon of the course (null).
  const teamList = scope.teamList;
  const itTeams = useMemo(() => new Set(groups.filter((item) => item.it).flatMap((item) => item.teams.map(Number))), [groups]);

  // A subject the new platoon does not have falls back to every subject.
  const subject = scope.subjects.includes(filters.subject) ? filters.subject : '';
  const range = filters.period === 'custom' ? { from: filters.dateFrom, to: filters.dateTo } : periodRange(filters.period, scope.semester);

  useEffect(() => setGroup('all'), [scope.course, scope.team]);

  // Any change of the filters loads the extract; a custom range waits for both dates. A birləşmə's
  // platoons are read at once.
  useEffect(() => {
    const course = Number(scope.course);
    if (!course || !range.from || !range.to) return;
    if (range.from > range.to) {
      setError('Başlanğıc tarixi bitmə tarixindən böyük ola bilməz');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    const teams = teamList;
    fetchGradeExtract({
      course,
      team: scope.teamNumber,
      teams: scope.unit?.teams.join(','),
      period: filters.period === 'custom' ? 'half-year' : filters.period,
      subject: subject || undefined,
      dateFrom: range.from,
      dateTo: range.to,
    })
      .then((data) => !cancelled && setLoaded({ data, teams }))
      .catch((loadError) => {
        if (cancelled) return;
        setLoaded(null);
        setError(loadError instanceof Error ? loadError.message : 'Qiymət çıxarışı yüklənmədi');
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [scope.course, scope.teamNumber, scope.unit, teamList, subject, filters.period, range.from, range.to]);

  // The end the cadets' trends are read to: the period's end, or today while the period runs.
  const trendEnd = useMemo(() => {
    const today = bakuToday();
    return extract && extract.range.endDate < today ? extract.range.endDate : today;
  }, [extract]);
  const showTrend = Boolean(extract && (Date.parse(extract.range.endDate) - Date.parse(extract.range.startDate)) / 86_400_000 >= 20);

  // Every cadet of the platoons (cadets without grades included), with their grades of the period.
  const rows = useMemo(() => {
    if (!extract || !options) return [];
    const teams = loaded?.teams ? new Set(loaded.teams) : null;
    const byStudent = new Map<number, GradeExtractResponse['grades']>();
    extract.grades.forEach((grade) => byStudent.set(grade.studentId, [...(byStudent.get(grade.studentId) || []), grade]));
    return options.students
      .filter((student) => student.course === extract.filters.course && (!teams || teams.has(student.team)))
      .map((student) => {
        const grades = (byStudent.get(student.id) || []).slice().sort((a, b) => a.date.localeCompare(b.date));
        const values = grades.map((grade) => Number(grade.grade));
        const bands = [0, 0, 0, 0];
        values.forEach((value) => {
          bands[GRADE_BANDS.findIndex((band) => band.key === gradeBand(value))] += 1;
        });
        return {
          id: student.id,
          name: student.fullName,
          number: student.studentNumber,
          team: student.team,
          grades,
          values,
          bands,
          group: groupOf(values, rule),
          average: averageOfValues(values),
          trend: showTrend ? trendOf(grades, trendEnd) : null,
        };
      });
  }, [extract, options, loaded, rule, showTrend, trendEnd]);

  const groupChips = useMemo(() => groupsFor(rule), [rule]);
  const counts = useMemo(() => {
    const result = Object.fromEntries(groupChips.map((item) => [item.key, 0])) as Record<Group, number>;
    rows.forEach((row) => (result[row.group] += 1));
    return result;
  }, [rows, groupChips]);

  const visible = useMemo(() => {
    const list = rows.filter((row) => group === 'all' || row.group === group);
    const value = (row: (typeof rows)[number]) =>
      sort.key === 'name' ? row.name
        : sort.key === 'team' ? row.team
          : sort.key === 'group' ? GROUP_ORDER[row.group]
            : sort.key === 'count' ? row.grades.length
              : sort.key === 'trend' ? row.trend ?? -99
                : row.average ?? -1;
    return list.sort((a, b) => {
      const left = value(a);
      const right = value(b);
      const order = typeof left === 'string' ? left.localeCompare(String(right), 'az') : left - Number(right);
      return (sort.dir === 'asc' ? order : -order) || (a.average ?? -1) - (b.average ?? -1) || a.name.localeCompare(b.name, 'az');
    });
  }, [rows, group, sort]);

  const average = useMemo(() => averageOfValues(rows.flatMap((row) => row.values)), [rows]);

  // The platoons of a birləşmə or of the course side by side, from the grades of the period.
  const scopeGroups = useMemo(() => (unit ? groups.filter((item) => item.key === unit.key) : teamList ? [] : groups), [unit, teamList, groups]);
  const byTeam = useMemo(() => {
    const map = new Map<string, Totals>();
    for (const row of rows) {
      if (!row.values.length) continue;
      const totals = map.get(String(row.team)) || { count: 0, sum: 0, bands: [0, 0, 0, 0] as Totals['bands'] };
      totals.count += row.values.length;
      totals.sum += row.values.reduce((sum, value) => sum + value, 0);
      row.bands.forEach((value, band) => (totals.bands[band] += value));
      map.set(String(row.team), totals);
    }
    return map;
  }, [rows]);

  // The semester week by week: the chosen platoons against the whole course, in the chosen subject.
  const semester = periodRange('half-year', scope.semester);
  const overview = useGradeOverview(Number(scope.course) || 0, semester.from, semester.to);
  const trend = useMemo(() => {
    const data = overview.data;
    if (!data) return null;
    const subjectIndex = subject ? data.subjects.indexOf(subject) : -1;
    if (subject && subjectIndex < 0) return null;
    const inSubject = (row: (typeof data.rows)[number]) => !subject || row[2] === subjectIndex;
    const teams = teamList ? new Set(teamList) : null;
    return {
      weeks: data.weeks,
      series: totalsBy(data.rows, (row) => (inSubject(row) && (!teams || teams.has(row[1])) ? data.weeks[row[0]] : null)),
      reference: teams ? totalsBy(data.rows, (row) => (inSubject(row) ? data.weeks[row[0]] : null)) : undefined,
    };
  }, [overview.data, subject, teamList]);
  const scopeName = unit ? (unit.it ? unit.label : `Birləşmə: ${unit.label}`) : scope.team ? `${ordinal(Number(scope.team))} taqım` : `${ordinal(Number(scope.course))} kurs`;

  const change = (patch: Partial<typeof filters>) => setFilters((prev) => ({ ...prev, ...patch }));
  const toggleOpen = (id: number) => setOpen((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const toggleSort = (key: SortKey) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' || key === 'group' || key === 'team' ? 'asc' : 'desc' }));

  const showTeam = Boolean(extract && (!loaded?.teams || loaded.teams.length > 1));
  const exportTable = (): ExportTable => {
    const groupLabel = group === 'all' ? '' : groupChips.find((item) => item.key === group)?.label;
    return {
      title: 'Qiymət çıxarışı',
      subtitle: [
        scopeLabel(scope),
        subject || 'bütün fənlər',
        extract ? `${formatDate(extract.range.startDate)} — ${formatDate(extract.range.endDate)}` : '',
        groupLabel ? `qrup: ${groupLabel} (${rules().find((item) => item.key === rule)!.label.toLocaleLowerCase('az')})` : '',
      ].filter(Boolean).join(' · '),
      columns: ['Kursant', 'Vəsiqə', ...(showTeam ? ['Taqım'] : []), 'Qrup', 'Qiymət sayı', 'Qiymətlər', 'Orta'],
      rows: visible.map((row) => [
        row.name,
        row.number,
        ...(showTeam ? [ordinal(row.team)] : []),
        groupChips.find((item) => item.key === row.group)?.label,
        row.grades.length,
        row.grades.map((grade) => grade.grade).join(', '),
        row.average ?? '',
      ]),
      fileBase: `qiymet-cixarisi_${scopeFileName(scope)}`,
    };
  };
  const runExport = async (format: 'pdf' | 'excel') => {
    try {
      if (format === 'pdf') await exportTableAsPdf(exportTable());
      else await exportTableAsExcel(exportTable());
    } catch (exportError) {
      toast.error(exportError instanceof Error ? exportError.message : 'Fayl hazırlanmadı');
    }
  };

  const SortHeader = ({ label, sortKey }: { label: string; sortKey: SortKey }) => (
    <SortableTh label={label} active={sort.key === sortKey} dir={sort.dir} onClick={() => toggleSort(sortKey)} />
  );
  const columnCount = (showTeam ? 1 : 0) + (showTrend ? 1 : 0) + 6;

  return (
    <div className="space-y-5">
      {profile.dialog}
      <section aria-label="Qiymət çıxarışının seçimləri" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${filters.period === 'custom' ? 'xl:grid-cols-6' : 'xl:grid-cols-4'}`}>
          <ScopeFields options={options} value={scope} label="Qiymət çıxarışı" />
          <label className="block">
            <span className={labelClass}>Fənn</span>
            <Select aria-label="Qiymət çıxarışı fənni" value={subject} onChange={(event) => change({ subject: event.target.value })} className={inputClass}>
              <option value="">Bütün fənlər</option>
              {scope.subjects.map((item) => <option key={item} value={item}>{item}</option>)}
            </Select>
          </label>
          <label className="block">
            <span className={labelClass}>Dövr</span>
            <Select aria-label="Qiymət çıxarışı dövrü" value={filters.period} onChange={(event) => { change({ period: event.target.value as Period }); setSharedPeriod(event.target.value as Period); }} className={inputClass}>
              {PERIODS.map((period) => <option key={period.key} value={period.key}>{period.label}</option>)}
            </Select>
          </label>
          {filters.period === 'custom' && (
            <>
              <label className="block">
                <span className={labelClass}>Başlanğıc</span>
                <DateField aria-label="Qiymət çıxarışı başlanğıc tarixi" value={filters.dateFrom} onChange={(dateFrom) => change({ dateFrom })} className={inputClass} />
              </label>
              <label className="block">
                <span className={labelClass}>Son</span>
                <DateField aria-label="Qiymət çıxarışı bitmə tarixi" value={filters.dateTo} onChange={(dateTo) => change({ dateTo })} className={inputClass} />
              </label>
            </>
          )}
        </div>
        {unit && <p className="mt-3 text-xs text-slate-600" data-testid="grade-extract-unit">{unit.it ? 'İT ixtisası taqımları' : 'Birləşmə'}: {unit.teams.map((team) => `${ordinal(team)} taqım`).join(', ')}{itTeams.size > 0 && !unit.it && ' · İT taqımları öz proqramı ilə ayrıca oxuyur'}</p>}
      </section>

      {(error || optionsError) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error || optionsError}</div>}

      {filters.period === 'custom' && (!filters.dateFrom || !filters.dateTo) ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-600">Başlanğıc və son tarixi seçin.</p>
      ) : (
        <>
          {trend && trend.weeks.length > 1 && (
            <div className={cn('grid items-start gap-5', scopeGroups.length > 0 && 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="grade-trend-title">
                <h3 id="grade-trend-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><TrendingUp className="h-4 w-4 text-brand" />Semestr ərzində həftələr üzrə</h3>
                <p className="mb-3 mt-1 text-xs text-slate-600">{subject || 'Bütün fənlər'}{teamList ? ' · kursun ortası ilə müqayisədə' : ''}</p>
                <WeeklyTrend weeks={trend.weeks} series={trend.series} reference={trend.reference} seriesLabel={scopeName} referenceLabel={trend.reference ? `${ordinal(Number(scope.course))} kurs` : undefined} />
              </section>
              {scopeGroups.length > 0 && byTeam.size > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="grade-platoons-title">
                  <h3 id="grade-platoons-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><Users className="h-4 w-4 text-brand" />Taqımlar</h3>
                  <p className="mb-3 mt-1 text-xs text-slate-600">Bu dövrün orta qiyməti və {gradeBandRange(0)} qiymətlərinin payı. Taqımı seçin: çıxarış ona keçir.</p>
                  <PlatoonBars groups={scopeGroups} byTeam={byTeam} onOpen={(team) => scope.setTeam(team)} />
                </section>
              )}
            </div>
          )}

          <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="grade-extract">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <p className="text-sm text-slate-600">
                {loading || !extract ? 'Yüklənir...' : (
                  <>
                    <b className="text-slate-900">{formatDate(extract.range.startDate)} — {formatDate(extract.range.endDate)}</b>
                    <span className="mx-2 text-meta">·</span>{rows.length} kursant
                    <span className="mx-2 text-meta">·</span>orta qiymət <b className={average === null ? 'text-slate-900' : gradeTone(average)}>{average ?? '—'}</b>
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <RuleSwitch value={rule} onChange={setRule} />
                <ExportMenu label="İxrac" disabled={!extract || visible.length === 0} onExport={(format) => void runExport(format)} />
              </div>
            </div>

            <div role="group" aria-label="Qruplar" className="flex flex-wrap gap-2 border-b border-slate-200 px-4 py-3">
              <button
                type="button"
                aria-pressed={group === 'all'}
                onClick={() => setGroup('all')}
                className={`rounded-lg border px-3 py-1.5 text-sm ${group === 'all' ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}
              >
                Hamısı <b>{rows.length}</b>
              </button>
              {groupChips.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={group === item.key}
                  title={item.hint}
                  onClick={() => setGroup(group === item.key ? 'all' : item.key)}
                  disabled={counts[item.key] === 0}
                  className={`rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40 ${group === item.key ? 'border-brand bg-brand text-white' : item.chip}`}
                >
                  {item.label} <b>{counts[item.key]}</b>
                </button>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="border-b border-slate-300 bg-slate-100">
                  <tr>
                    <SortHeader label="Kursant" sortKey="name" />
                    {showTeam && <SortHeader label="Taqım" sortKey="team" />}
                    <SortHeader label="Qrup" sortKey="group" />
                    <th className={th} title={`Qiymətlər tarix sırası ilə; altında ${GRADE_BANDS.map((band) => band.range).join(' · ')} bal üzrə say`}>Qiymətlər</th>
                    <th className={th}><span className="sr-only">Bölgü</span><span aria-hidden="true">{GRADE_BANDS.map((band) => band.range).join(' · ')}</span></th>
                    {showTrend && <SortHeader label="Dinamika" sortKey="trend" />}
                    <SortHeader label="Say" sortKey="count" />
                    <SortHeader label="Orta" sortKey="average" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visible.length === 0 ? (
                    <tr><td colSpan={columnCount} className="px-4 py-10 text-center text-slate-600">{loading ? 'Yüklənir...' : 'Bu seçim üzrə kursant yoxdur'}</td></tr>
                  ) : visible.map((row) => {
                    const info = groupChips.find((item) => item.key === row.group)!;
                    const expanded = open.has(row.id);
                    return (
                      <Fragment key={row.id}>
                        <tr className="align-middle hover:bg-slate-50">
                          <td className="px-4 py-2.5">
                            <button type="button" onClick={() => void profile.open(row.id)} className="text-left">
                              <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{row.name}</span>
                              <span className="block text-xs text-slate-600">{row.number}</span>
                            </button>
                          </td>
                          {showTeam && <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{ordinal(row.team)} taqım{itTeams.has(row.team) && <span className="ml-1.5 rounded border border-brand-muted bg-brand-soft px-1 text-[10px] font-bold text-brand">İT</span>}</td>}
                          <td className="px-4 py-2.5">
                            <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${info.chip}`}>{info.label}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            {row.grades.length ? (
                              <button type="button" onClick={() => toggleOpen(row.id)} aria-expanded={expanded} aria-label={`${row.name}: ${row.grades.length} qiymət, ${expanded ? 'gizlət' : 'hamısını göstər'}`} className="group flex items-center gap-1.5 rounded-md p-0.5 hover:bg-slate-100" data-testid="grade-row-toggle">
                                <Sparkline values={row.values} />
                                <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-500 transition-transform group-hover:text-brand', expanded && 'rotate-180')} />
                              </button>
                            ) : <span className="text-meta">—</span>}
                          </td>
                          <td className="px-4 py-2.5"><BandCounts bands={row.bands} /></td>
                          {showTrend && <td className="px-4 py-2.5"><Trend delta={row.trend} /></td>}
                          <td className="px-4 py-2.5 text-slate-700">{row.grades.length}</td>
                          <td className={`px-4 py-2.5 font-semibold ${row.average === null ? 'text-meta' : gradeTone(row.average)}`}>{row.average ?? '—'}</td>
                        </tr>
                        {expanded && (
                          <tr className="bg-slate-50/70" data-testid="grade-row-details">
                            <td colSpan={columnCount} className="px-4 pb-3 pt-1">
                              <div className="flex flex-wrap gap-1">
                                {row.grades.map((grade) => (
                                  <span
                                    key={grade.id}
                                    title={`${formatDate(grade.date)} · ${grade.subject}${grade.teacher ? ` · ${grade.teacher}` : ''}`}
                                    className={`inline-flex min-w-7 justify-center rounded border px-1.5 py-0.5 text-xs font-semibold ${gradeChip(Number(grade.grade))}`}
                                  >
                                    {grade.grade}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
