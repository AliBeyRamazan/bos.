// "Tədris planı": how a course's timetable carries out its MTP. Each subject's planned hours next
// to the hours the timetable gives a platoon and the hours already held, with the semester's pace
// as the yardstick; platoons whose timetable falls short of the plan are named.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpenCheck, CalendarRange, CheckCircle2, Clock3, Hourglass } from 'lucide-react';
import { fetchCurriculum, type CurriculumResponse, type CurriculumSubject } from '@/app/lib/statistics-api';
import { exportTableAsExcel, exportTableAsPdf } from '@/app/lib/table-export';
import { ExportMenu } from '@/app/components/extract-shared';
import { WorkspaceEmpty, WorkspaceMetric, WorkspaceNotice } from '@/app/components/workspace-ui';
import { CourseSwitch } from '@/app/leadership/grades-overview';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { kafedraLabel, formatCount } from '@/app/lib/format';
import { allCourses } from '@/app/lib/academy-settings';

const count = (value: number) => formatCount(value);
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
// A subject is behind when its held share of the plan lags the semester's elapsed share by more than this.
const BEHIND_BY = 15;

const kindParts = (hours: CurriculumSubject['planned']) => hours
  ? [['M', hours.lecture], ['S', hours.seminar], ['T', hours.practice], ['K', hours.kollokvium]].filter(([, value]) => Number(value) > 0).map(([label, value]) => `${label} ${value}`).join(' · ')
  : '';

function Fit({ row }: { row: CurriculumSubject }) {
  if (!row.planned) return <span className="text-xs text-meta">MTP saatı yoxdur</span>;
  if (row.short.length) {
    const missing = Math.round(row.planned.total - Math.min(...row.short.map((item) => item.hours)));
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning-strong" title={`Cədvəldə plandan az: ${row.short.map((item) => `${ordinal(item.team)} taqım ${item.hours} saat`).join(', ')}`}>
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />{row.short.length} taqımda {missing} saatadək az
      </span>
    );
  }
  if (row.over.length) return <span className="whitespace-nowrap rounded-full border border-brand-muted bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand" title={row.over.map((item) => `${ordinal(item.team)} taqım ${item.hours} saat`).join(', ')}>{row.over.length} taqımda plandan artıq</span>;
  return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success"><CheckCircle2 className="h-3 w-3" aria-hidden="true" />Plan tam</span>;
}

// The held share of the plan as a bar; the tick is where the semester's pace would put it.
function Progress({ held, planned, pace }: { held: number; planned: number; pace: number }) {
  const share = percent(held, planned);
  const behind = planned > 0 && share < pace - BEHIND_BY;
  return (
    <span className="flex items-center gap-2" title={`Keçilib ${held} / ${planned} saat (${share}%); semestrin gedişi ${pace}%`}>
      <span aria-hidden="true" className="relative h-2 w-28 shrink-0 rounded-full bg-slate-100">
        <span className={cn('grow-x absolute inset-y-0 left-0 rounded-full', behind ? 'bg-warning' : 'bg-ramp-3')} style={{ width: `${Math.min(100, share)}%` }} />
        <span className="absolute -top-1 h-4 w-0.5 rounded-full bg-slate-900/60" style={{ left: `${Math.min(100, pace)}%` }} />
      </span>
      <span className={cn('w-10 text-right text-xs font-semibold tabular-nums', behind ? 'text-warning-strong' : 'text-slate-900')}>{share}%</span>
    </span>
  );
}

export function CurriculumReport() {
  const [course, setCourse] = useState('1');
  const [data, setData] = useState<CurriculumResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'short' | 'behind'>('all');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    fetchCurriculum(Number(course))
      .then((response) => alive && setData(response))
      .catch((failure) => alive && setError(failure instanceof Error ? failure.message : 'Yüklənmədi'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [course]);

  const pace = data && data.weeks.total ? percent(data.weeks.current, data.weeks.total) : 0;
  const rows = useMemo(() => data?.subjects || [], [data]);
  const isBehind = (row: CurriculumSubject) => Boolean(row.planned && percent(row.held.total, row.planned.total) < pace - BEHIND_BY);
  const totals = useMemo(() => rows.reduce((sum, row) => ({
    planned: sum.planned + (row.planned?.total || 0),
    scheduled: sum.scheduled + row.scheduled.total,
    held: sum.held + row.held.total,
  }), { planned: 0, scheduled: 0, held: 0 }), [rows]);
  const short = rows.filter((row) => row.short.length).length;
  const behind = rows.filter(isBehind).length;
  const shown = rows.filter((row) => filter === 'all' || (filter === 'short' ? row.short.length > 0 : isBehind(row)));

  const exportReport = (format: 'pdf' | 'excel') => {
    const table = {
      title: `Tədris planının icrası — ${ordinal(course)} kurs`,
      subtitle: data ? `${formatDate(data.range.startDate)} — ${formatDate(data.range.endDate)} · ${data.weeks.current}/${data.weeks.total} həftə · saatlar taqım üzrə orta` : '',
      columns: ['Fənn', 'Kafedra', 'MTP saatı', 'Növlər üzrə', 'Cədvəldə', 'Keçilib', 'İcra %', 'Uyğunluq'],
      rows: shown.map((row) => [
        row.subject, kafedraLabel(row.kafedra), row.planned?.total ?? '', kindParts(row.planned), row.scheduled.total, row.held.total,
        row.planned ? percent(row.held.total, row.planned.total) : '',
        !row.planned ? 'MTP saatı yoxdur' : row.short.length ? `${row.short.length} taqımda az` : row.over.length ? `${row.over.length} taqımda artıq` : 'Plan tam',
      ]),
      fileBase: `tedris-plani_${course}-kurs`,
    };
    return format === 'pdf' ? exportTableAsPdf(table) : exportTableAsExcel(table);
  };

  return (
    <div className="space-y-5" data-testid="curriculum-report">
      <section className="work-surface flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-slate-900"><BookOpenCheck className="h-4 w-4 text-brand" aria-hidden="true" />Tədris planının icrası</h3>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">MTP-dəki saatlar elektron cədvəllə müqayisədə: cədvəl hər taqıma neçə saat verir və neçəsi artıq keçilib (1 cüt dərs = 2 akademik saat).</p>
        </div>
        <CourseSwitch courses={allCourses()} value={course} onChange={setCourse} />
      </section>

      {error && <WorkspaceNotice>{error}</WorkspaceNotice>}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="curriculum-figures">
        <WorkspaceMetric label="Semestrin gedişi" icon={CalendarRange} loading={loading} value={data ? `${data.weeks.current} / ${data.weeks.total}` : '—'} hint={data ? `həftə · ${pace}%` : undefined} />
        <WorkspaceMetric label="MTP üzrə saat" icon={Clock3} loading={loading} value={count(totals.planned)} hint={`${rows.length} fənn · taqım üzrə`} />
        <WorkspaceMetric label="Keçilib" icon={Hourglass} tone={totals.planned && percent(totals.held, totals.planned) < pace - BEHIND_BY ? 'amber' : 'emerald'} loading={loading} value={totals.planned ? `${percent(totals.held, totals.planned)}%` : '—'} hint={`${count(Math.round(totals.held))} saat`} />
        <WorkspaceMetric label="Cədvəl planı əhatə etmir" icon={AlertTriangle} tone={short ? 'amber' : 'emerald'} loading={loading} value={count(short)} hint={`fənn · geri qalan: ${behind}`} />
      </div>

      <section className="work-surface overflow-hidden" aria-labelledby="curriculum-table-title">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div>
            <h3 id="curriculum-table-title" className="text-sm font-bold text-slate-900">Fənlər</h3>
            <p className="mt-0.5 text-xs text-slate-600">Saatlar taqım üzrə ortadır. Zolaq keçilən hissəni, nişan isə semestrin gedişini göstərir.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Fənlərin seçimi" className="flex gap-1.5">
              {([['all', `Hamısı ${rows.length}`], ['short', `Planı əhatə etmir ${short}`], ['behind', `Geri qalır ${behind}`]] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn('rounded-lg border px-3 py-1.5 text-xs font-semibold', filter === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100')}>{label}</button>
              ))}
            </div>
            <ExportMenu label="İxrac" disabled={!shown.length} onExport={(format) => void exportReport(format)} />
          </div>
        </div>
        {loading ? <WorkspaceEmpty loading title="Hesablanır" /> : !shown.length ? <WorkspaceEmpty icon={CheckCircle2} title="Bu seçimdə fənn yoxdur" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm" data-testid="curriculum-table">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wide text-slate-700">
                <tr><th className="px-4 py-2.5">Fənn</th><th className="px-3 py-2.5 text-right">MTP</th><th className="px-3 py-2.5 text-right">Cədvəldə</th><th className="px-3 py-2.5 text-right">Keçilib</th><th className="px-3 py-2.5">İcra</th><th className="px-4 py-2.5">Uyğunluq</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((row) => (
                  <tr key={row.subject} className="align-top hover:bg-slate-50">
                    <td className="px-4 py-3"><span className="block font-semibold text-slate-900">{row.subject}</span><span className="mt-0.5 block text-[11px] text-meta">{kafedraLabel(row.kafedra || '—')} · {row.teams} taqım</span></td>
                    <td className="px-3 py-3 text-right"><b className="tabular-nums text-slate-900">{row.planned ? row.planned.total : '—'}</b>{row.planned && <span className="mt-0.5 block whitespace-nowrap text-[11px] text-meta">{kindParts(row.planned)}</span>}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-800">{row.scheduled.total}{row.scheduledRange[0] !== row.scheduledRange[1] && <span className="mt-0.5 block whitespace-nowrap text-[11px] text-meta">{row.scheduledRange[0]}–{row.scheduledRange[1]}</span>}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-800">{row.held.total}</td>
                    <td className="px-3 py-3">{row.planned ? <Progress held={row.held.total} planned={row.planned.total} pace={pace} /> : <span className="text-xs text-meta">—</span>}</td>
                    <td className="px-4 py-3"><Fit row={row} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
