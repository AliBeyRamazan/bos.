import { useEffect, useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { useExamOptions } from '@/app/lib/session-store';
import { fetchAttendanceExtract, type AttendanceExtractResponse } from '@/app/lib/statistics-api';
import { exportTableAsExcel, exportTableAsPdf } from '@/app/lib/table-export';
import { DateField } from '@/app/components/ui/date-field';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import {
  ExportMenu,
  PERIODS,
  RateIcon,
  ScopeFields,
  SortableTh,
  inputClass,
  labelClass,
  periodRange,
  rateTone,
  scopeFileName,
  scopeLabel,
  useExtractScope,
  type Period,
  type SortDir, useSharedPeriod } from '@/app/components/extract-shared';
import { Select } from '@/app/components/ui/select';
import type { ExtractFocus } from '@/app/leadership/grades-overview';
import { AttendanceTrend, attendanceTotalsBy, useAttendanceOverview } from '@/app/components/statistics/attendance-insights';

type View = 'students' | 'teams' | 'subjects' | 'days';
type Status = 'all' | 'absent' | 'sick' | 'businessTrip' | 'leave' | 'service';
type Row = { key: string; label: string; sub?: string; studentId?: number; team?: number | null; total: number; present: number; absent: number; sick: number; businessTrip: number; leave: number; service: number; attendanceRate: number };
type SortKey = 'label' | 'team' | 'total' | 'present' | 'absent' | 'sick' | 'businessTrip' | 'leave' | 'service' | 'attendanceRate';

// "Taqımlar" only while every platoon of the course is shown.
const VIEWS: Array<{ key: View; label: string }> = [
  { key: 'students', label: 'Kursantlar' },
  { key: 'teams', label: 'Taqımlar' },
  { key: 'subjects', label: 'Fənlər' },
  { key: 'days', label: 'Günlər' },
];
// Qayıb is marked (danger); the excused statuses are neutral and told apart by their names.
const STATUSES: Array<{ key: Exclude<Status, 'all'>; label: string; chip: string }> = [
  { key: 'absent', label: 'Qayıb', chip: 'border-danger-border bg-danger-soft text-danger-strong' },
  { key: 'sick', label: 'Xəstə', chip: 'border-slate-300 bg-slate-100 text-slate-700' },
  { key: 'businessTrip', label: 'Ezamiyyət', chip: 'border-slate-300 bg-slate-100 text-slate-700' },
  { key: 'leave', label: 'Məzuniyyət', chip: 'border-slate-300 bg-slate-100 text-slate-700' },
  { key: 'service', label: 'Xidmət', chip: 'border-slate-300 bg-slate-100 text-slate-700' },
];
const round = (value: number) => Math.round(value * 10) / 10;

export function AttendanceExtractPanel({ focus = null }: { focus?: (ExtractFocus & { nonce: number }) | null } = {}) {
  const { options, error: optionsError } = useExamOptions();
  const scope = useExtractScope(options);
  const [sharedPeriod, setSharedPeriod] = useSharedPeriod();
  const [filters, setFilters] = useState({ subject: '', period: sharedPeriod as Period, dateFrom: '', dateTo: '' });
  const [extract, setExtract] = useState<AttendanceExtractResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [requestedView, setView] = useState<View>('students');
  const [status, setStatus] = useState<Status>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'attendanceRate', dir: 'asc' });
  const profile = useCadetProfile();

  // A cell or a platoon of the overview opens the extract on it, for the same period.
  useEffect(() => {
    if (!focus) return;
    scope.choose(focus.course, focus.team);
    setFilters({ subject: focus.subject || '', period: focus.period, dateFrom: focus.dateFrom, dateTo: focus.dateTo });
    // Only a new request moves the extract; the scope it sets is the extract's own afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  // A subject the new platoon does not have falls back to every subject.
  const subject = scope.subjects.includes(filters.subject) ? filters.subject : '';
  const range = filters.period === 'custom' ? { from: filters.dateFrom, to: filters.dateTo } : periodRange(filters.period, scope.semester);
  const view: View = requestedView === 'teams' && !scope.manyTeams ? 'students' : requestedView;

  useEffect(() => setStatus('all'), [scope.course, scope.team]);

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
    fetchAttendanceExtract({ course, team: scope.teamNumber, teams: scope.unit?.teams.join(','), subject: subject || undefined, dateFrom: range.from, dateTo: range.to, records: false })
      .then((data) => !cancelled && setExtract(data))
      .catch((loadError) => {
        if (cancelled) return;
        setExtract(null);
        setError(loadError instanceof Error ? loadError.message : 'Davamiyyət çıxarışı yüklənmədi');
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [scope.course, scope.teamNumber, scope.unit, subject, range.from, range.to]);

  const totals = useMemo(() => {
    const result = { total: 0, present: 0, absent: 0, sick: 0, businessTrip: 0, leave: 0, service: 0 };
    (extract?.studentSummary || []).forEach((row) => {
      result.total += row.total;
      result.present += row.present;
      result.absent += row.absent;
      result.sick += row.sick;
      result.businessTrip += row.businessTrip;
      result.leave += row.leave ?? 0;
      result.service += row.service ?? 0;
    });
    return result;
  }, [extract]);

  const rows = useMemo<Row[]>(() => {
    if (!extract) return [];
    // Older servers do not send the leave / service counts.
    const counts = <T extends { leave?: number; service?: number }>(row: T) => ({ ...row, leave: row.leave ?? 0, service: row.service ?? 0 });
    if (view === 'students') {
      return extract.studentSummary.map((row) => ({ key: String(row.studentId), label: row.studentName, sub: row.studentNumber, ...counts(row) }));
    }
    if (view === 'teams') return (extract.teamSummary || []).map((row) => ({ key: String(row.team), label: `${ordinal(row.team)} taqım`, sub: `${row.studentCount} kursant`, ...counts(row) }));
    if (view === 'subjects') return extract.subjectSummary.map((row) => ({ key: row.subject, label: row.subject, ...counts(row) }));
    return extract.dailySummary.map((row) => ({ key: row.date, label: formatDate(row.date), sub: row.date, ...counts(row) }));
  }, [extract, view]);

  const visible = useMemo(() => {
    const list = rows.filter((row) => status === 'all' || row[status] > 0);
    const value = (row: Row) =>
      sort.key === 'label' ? (view === 'days' ? row.sub || '' : view === 'teams' ? row.team ?? 0 : row.label) : sort.key === 'team' ? row.team ?? 0 : row[sort.key];
    return list.sort((a, b) => {
      const left = value(a);
      const right = value(b);
      const order = typeof left === 'string' ? left.localeCompare(String(right), 'az') : left - Number(right);
      return (sort.dir === 'asc' ? order : -order) || a.label.localeCompare(b.label, 'az');
    });
  }, [rows, status, sort, view]);

  const change = (patch: Partial<typeof filters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setStatus('all');
  };
  const pickView = (next: View) => {
    setView(next);
    setSort(next === 'days' ? { key: 'label', dir: 'asc' } : { key: 'attendanceRate', dir: 'asc' });
  };
  const toggleSort = (key: SortKey) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'label' || key === 'team' || key === 'attendanceRate' ? 'asc' : 'desc' }));

  const firstColumn = view === 'students' ? 'Kursant' : view === 'teams' ? 'Taqım' : view === 'subjects' ? 'Fənn' : 'Tarix';
  // Every platoon of the course: the cadets' platoon in its own column.
  const showTeam = view === 'students' && scope.manyTeams;
  const exportTable = async (format: 'pdf' | 'excel') => {
    const table = {
      title: 'Davamiyyət çıxarışı',
      subtitle: [
        scopeLabel(scope),
        subject || 'bütün fənlər',
        `${formatDate(range.from)} — ${formatDate(range.to)}`,
        VIEWS.find((item) => item.key === view)?.label.toLocaleLowerCase('az'),
        status === 'all' ? '' : `status: ${STATUSES.find((item) => item.key === status)?.label}`,
      ].filter(Boolean).join(' · '),
      columns: [firstColumn, ...(view === 'students' ? ['Vəsiqə'] : []), ...(view === 'teams' ? ['Kursant'] : []), ...(showTeam ? ['Taqım'] : []), 'Dərs', 'İştirak', 'Qayıb', 'Xəstə', 'Ezamiyyət', 'Məzuniyyət', 'Xidmət', 'Davamiyyət (%)'],
      rows: visible.map((row) => [
        row.label,
        ...(view === 'students' || view === 'teams' ? [row.sub] : []),
        ...(showTeam ? [row.team ? ordinal(row.team) : ''] : []),
        row.total,
        row.present,
        row.absent,
        row.sick,
        row.businessTrip,
        row.leave,
        row.service,
        row.attendanceRate,
      ]),
      fileBase: `davamiyyet-cixarisi_${scopeFileName(scope)}`,
    };
    try {
      if (format === 'pdf') await exportTableAsPdf(table);
      else await exportTableAsExcel(table);
    } catch (exportError) {
      toast.error(exportError instanceof Error ? exportError.message : 'Fayl hazırlanmadı');
    }
  };

  // The semester week by week: the chosen platoons against the whole course, in the chosen subject.
  const semester = periodRange('half-year', scope.semester);
  const overview = useAttendanceOverview(Number(scope.course) || 0, semester.from, semester.to);
  const trend = useMemo(() => {
    const data = overview.data;
    if (!data) return null;
    const subjectIndex = subject ? data.subjects.indexOf(subject) : -1;
    if (subject && subjectIndex < 0) return null;
    const teams = scope.teamList ? new Set(scope.teamList) : null;
    const inSubject = (row: (typeof data.rows)[number]) => !subject || row[2] === subjectIndex;
    return {
      weeks: data.weeks,
      series: attendanceTotalsBy(data.rows, (row) => (inSubject(row) && (!teams || teams.has(row[1])) ? data.weeks[row[0]] : null)),
      reference: teams ? attendanceTotalsBy(data.rows, (row) => (inSubject(row) ? data.weeks[row[0]] : null)) : undefined,
    };
  }, [overview.data, subject, scope.teamList]);
  const scopeName = scope.unit ? (scope.unit.it ? scope.unit.label : `Birləşmə: ${scope.unit.label}`) : scope.teamNumber ? `${ordinal(scope.teamNumber)} taqım` : `${ordinal(Number(scope.course) || 1)} kurs`;

  const waitingForDates = filters.period === 'custom' && (!filters.dateFrom || !filters.dateTo);
  const rate = totals.total ? round((totals.present / totals.total) * 100) : null;

  return (
    <div className="space-y-5">
      {profile.dialog}
      <section aria-label="Davamiyyət çıxarışının seçimləri" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${filters.period === 'custom' ? 'xl:grid-cols-6' : 'xl:grid-cols-4'}`}>
          <ScopeFields options={options} value={scope} label="Davamiyyət çıxarışı" />
          <label className="block">
            <span className={labelClass}>Fənn</span>
            <Select aria-label="Davamiyyət çıxarışı fənni" value={subject} onChange={(event) => change({ subject: event.target.value })} className={inputClass}>
              <option value="">Bütün fənlər</option>
              {scope.subjects.map((item) => <option key={item} value={item}>{item}</option>)}
            </Select>
          </label>
          <label className="block">
            <span className={labelClass}>Dövr</span>
            <Select aria-label="Davamiyyət çıxarışı dövrü" value={filters.period} onChange={(event) => { change({ period: event.target.value as Period }); setSharedPeriod(event.target.value as Period); }} className={inputClass}>
              {PERIODS.map((period) => <option key={period.key} value={period.key}>{period.label}</option>)}
            </Select>
          </label>
          {filters.period === 'custom' && (
            <>
              <label className="block">
                <span className={labelClass}>Başlanğıc</span>
                <DateField aria-label="Davamiyyət çıxarışı başlanğıc tarixi" value={filters.dateFrom} onChange={(dateFrom) => change({ dateFrom })} className={inputClass} />
              </label>
              <label className="block">
                <span className={labelClass}>Son</span>
                <DateField aria-label="Davamiyyət çıxarışı bitmə tarixi" value={filters.dateTo} onChange={(dateTo) => change({ dateTo })} className={inputClass} />
              </label>
            </>
          )}
        </div>
      </section>

      {(error || optionsError) && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error || optionsError}</div>}

      {trend && trend.weeks.length > 1 && !waitingForDates && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="attendance-trend-title">
          <h3 id="attendance-trend-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><TrendingUp className="h-4 w-4 text-brand" />Semestr ərzində həftələr üzrə</h3>
          <p className="mb-3 mt-1 text-xs text-slate-600">{subject || 'Bütün fənlər'}{scope.teamList ? ' · kursun davamiyyəti ilə müqayisədə' : ''}</p>
          <AttendanceTrend weeks={trend.weeks} series={trend.series} reference={trend.reference} seriesLabel={scopeName} referenceLabel={trend.reference ? `${ordinal(Number(scope.course))} kurs` : undefined} />
        </section>
      )}

      {waitingForDates ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-600">Başlanğıc və son tarixi seçin.</p>
      ) : (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="attendance-extract">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <p className="text-sm text-slate-600">
              {loading || !extract ? 'Yüklənir...' : (
                <>
                  <b className="text-slate-900">{formatDate(range.from)} — {formatDate(range.to)}</b>
                  <span className="mx-2 text-meta">·</span>{extract.overview.studentCount} kursant
                  <span className="mx-2 text-meta">·</span>{totals.total} qeyd
                  <span className="mx-2 text-meta">·</span>davamiyyət <b className={rate === null ? 'text-slate-900' : rateTone(rate)}>{rate !== null && <RateIcon rate={rate} />}{rate === null ? '—' : `${rate}%`}</b>
                </>
              )}
            </p>
            <ExportMenu label="İxrac" disabled={!extract || visible.length === 0} onExport={(format) => void exportTable(format)} />
          </div>

          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3">
            <div role="tablist" aria-label="Görünüş" className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
              {VIEWS.filter((item) => item.key !== 'teams' || scope.manyTeams).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={view === item.key}
                  onClick={() => pickView(item.key)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${view === item.key ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div role="group" aria-label="Status" className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={status === 'all'}
                onClick={() => setStatus('all')}
                className={`rounded-lg border px-3 py-1.5 text-sm ${status === 'all' ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}
              >
                Hamısı
              </button>
              {STATUSES.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={status === item.key}
                  onClick={() => setStatus(status === item.key ? 'all' : item.key)}
                  disabled={totals[item.key] === 0}
                  title={`Yalnız "${item.label}" qeydi olanlar`}
                  className={`rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40 ${status === item.key ? 'border-brand bg-brand text-white' : item.chip}`}
                >
                  {item.label} <b>{totals[item.key]}</b>
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="border-b border-slate-300 bg-slate-100">
                <tr>
                  <SortableTh label={firstColumn} active={sort.key === 'label'} dir={sort.dir} onClick={() => toggleSort('label')} />
                  {showTeam && <SortableTh label="Taqım" active={sort.key === 'team'} dir={sort.dir} onClick={() => toggleSort('team')} />}
                  <SortableTh label="Dərs" active={sort.key === 'total'} dir={sort.dir} onClick={() => toggleSort('total')} />
                  <SortableTh label="İştirak" active={sort.key === 'present'} dir={sort.dir} onClick={() => toggleSort('present')} />
                  <SortableTh label="Qayıb" active={sort.key === 'absent'} dir={sort.dir} onClick={() => toggleSort('absent')} />
                  <SortableTh label="Xəstə" active={sort.key === 'sick'} dir={sort.dir} onClick={() => toggleSort('sick')} />
                  <SortableTh label="Ezamiyyət" active={sort.key === 'businessTrip'} dir={sort.dir} onClick={() => toggleSort('businessTrip')} />
                  <SortableTh label="Məzuniyyət" active={sort.key === 'leave'} dir={sort.dir} onClick={() => toggleSort('leave')} />
                  <SortableTh label="Xidmət" active={sort.key === 'service'} dir={sort.dir} onClick={() => toggleSort('service')} />
                  <SortableTh label="Davamiyyət" active={sort.key === 'attendanceRate'} dir={sort.dir} onClick={() => toggleSort('attendanceRate')} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visible.length === 0 ? (
                  <tr><td colSpan={showTeam ? 10 : 9} className="px-4 py-10 text-center text-slate-600">{loading ? 'Yüklənir...' : 'Bu seçim üzrə qeyd yoxdur'}</td></tr>
                ) : visible.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-200">
                    <td className="px-4 py-2.5">
                      {row.studentId ? (
                        <button type="button" onClick={() => void profile.open(row.studentId!)} className="text-left">
                          <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{row.label}</span>
                          <span className="block text-xs text-slate-600">{row.sub}</span>
                        </button>
                      ) : view === 'teams' ? (
                        <>
                          <span className="block font-medium text-slate-900">{row.label}</span>
                          <span className="block text-xs text-slate-600">{row.sub}</span>
                        </>
                      ) : (
                        <span className="font-medium text-slate-900">{row.label}</span>
                      )}
                    </td>
                    {showTeam && <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{row.team ? `${ordinal(row.team)} taqım` : '—'}</td>}
                    <td className="px-4 py-2.5 text-slate-700">{row.total}</td>
                    <td className="px-4 py-2.5 text-slate-900">{row.present}</td>
                    <td className={`px-4 py-2.5 ${row.absent ? 'font-semibold text-danger' : 'text-meta'}`}>{row.absent}</td>
                    <td className={`px-4 py-2.5 ${row.sick ? 'font-semibold text-slate-700' : 'text-meta'}`}>{row.sick}</td>
                    <td className={`px-4 py-2.5 ${row.businessTrip ? 'font-semibold text-slate-700' : 'text-meta'}`}>{row.businessTrip}</td>
                    <td className={`px-4 py-2.5 ${row.leave ? 'font-semibold text-slate-700' : 'text-meta'}`}>{row.leave}</td>
                    <td className={`px-4 py-2.5 ${row.service ? 'font-semibold text-slate-700' : 'text-meta'}`}>{row.service}</td>
                    <td className={`px-4 py-2.5 font-semibold ${rateTone(row.attendanceRate)}`}>
                      <span className="flex items-center gap-2.5">
                        {/* Present, qayıb and the excused reasons as one thin bar. */}
                        {row.total > 0 && (
                          <span aria-hidden="true" className="flex h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-100" title={`İştirak ${row.present} · qayıb ${row.absent} · üzrlü ${row.sick + row.businessTrip + row.leave + row.service}`}>
                            <span className="h-full bg-ramp-3" style={{ width: `${(row.present / row.total) * 100}%` }} />
                            <span className="h-full bg-danger" style={{ width: `${(row.absent / row.total) * 100}%` }} />
                            <span className="h-full bg-slate-300" style={{ width: `${((row.sick + row.businessTrip + row.leave + row.service) / row.total) * 100}%` }} />
                          </span>
                        )}
                        <span className="whitespace-nowrap"><RateIcon rate={row.attendanceRate} />{row.attendanceRate}%</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
