// "Həftəlik məlumat": a course's week for the weekend leave. Every journal grade of the week and
// every midterm of the week (on the 10-point scale) sorts a cadet into "qeyri-kafi" (does not go),
// "kafi", "əla" or the ordinary rest; the rules are the backend's (services/weeklyReport.ts). The
// same report downloads as the academy's Word document.
import { useEffect, useMemo, useState } from 'react';
import { Award, ChevronLeft, ChevronRight, FileDown, ShieldX, TriangleAlert, UserX, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { downloadWeeklyReportDocx, fetchWeeklyReport, type WeeklyReportResponse, type WeeklyRow } from '@/app/lib/statistics-api';
import { useExamOptions } from '@/app/lib/session-store';
import { bakuToday } from '@/app/lib/academy-time';
import { WorkspaceEmpty, WorkspaceMetric, WorkspaceNotice, workButton, workInput } from '@/app/components/workspace-ui';
import { DateField } from '@/app/components/ui/date-field';
import { Select } from '@/app/components/ui/select';
import { platoonOptions, usePlatoonGroups } from '@/app/components/platoon-picker';
import { CourseSwitch } from '@/app/leadership/grades-overview';
import { SectionIntro, SectionPage } from '@/app/leadership/section-ui';
import type { Role } from '@/app/leadership/sections';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { formatCount } from '@/app/lib/format';
import { academySettings, gradeBandIndex, gradeBandRange } from '@backend/services/academySettings';

const shift = (iso: string, days: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);

// Saturday to Friday, the week ending on the latest Friday up to today (as the backend's default).
function currentWeek(today: string) {
  const back = (new Date(`${today}T12:00:00Z`).getUTCDay() - 5 + 7) % 7;
  const to = shift(today, -back);
  return { from: shift(to, -6), to };
}

// The rules' grades are the academy's scale (Texniki panel; by default 0–4, 5–6, 9–10 in two subjects).
const groups = () => {
  const { satisfactoryMax, excellentMin, weeklyExcellentSubjects } = academySettings().grading;
  return [
    { key: 'qeyri-kafi', title: '«Qeyri-kafi» qiymət alan kursantlar', hint: `Həftədə ${gradeBandRange(0)} qiymət: buraxılışa çıxmır.`, tone: 'danger' },
    { key: 'kafi', title: '«Kafi» qiymət alan kursantlar', hint: `İki ${gradeBandRange(1)} qiymət, və ya bir ${gradeBandRange(1)} və ${satisfactoryMax + 1}–10 arası ikidən az qiymət.`, tone: 'warning' },
    { key: 'ela', title: `Həftə ərzində ${weeklyExcellentSubjects} və daha çox fəndən «əla» qiymət alan kursantlar`, hint: `Heç bir qiymət ${satisfactoryMax + 1}-dən aşağı deyil və ən azı ${weeklyExcellentSubjects} fəndən ${gradeBandRange(3)} (${excellentMin}+).`, tone: 'success' },
  ] as const;
};

const gradeTone = (grade: number) => {
  const band = gradeBandIndex(grade);
  return band === 0 ? 'border-danger-border bg-danger-soft text-danger-strong' : band === 1 ? 'border-warning-border bg-warning-soft text-warning-strong' : band === 3 ? 'border-success-border bg-success-soft text-success-strong' : 'border-slate-200 bg-slate-50 text-slate-700';
};

function GradeChips({ row }: { row: WeeklyRow }) {
  return (
    <span className="flex flex-wrap gap-1">
      {row.grades.map((item, index) => (
        <span key={index} title={`${formatDate(item.date)}${item.kind === 'midterm' ? ' · aralıq yoxlama' : ''}`} className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold', gradeTone(item.grade))}>
          {item.subject}{item.kind === 'midterm' ? ' (aralıq)' : ''}<b className="tabular-nums">{item.grade}</b>
        </span>
      ))}
    </span>
  );
}

function GroupTable({ rows, empty }: { rows: WeeklyRow[]; empty: string }) {
  if (!rows.length) return <p className="px-4 py-6 text-center text-sm text-slate-600 sm:px-5">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wide text-slate-700">
          <tr><th className="w-12 px-4 py-2.5">№</th><th className="px-3 py-2.5">Kursant</th><th className="w-20 px-3 py-2.5">Taqım</th><th className="px-4 py-2.5">Cari qiymətlər</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, index) => (
            <tr key={row.studentId}>
              <td className="px-4 py-2 tabular-nums text-slate-600">{index + 1}</td>
              <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-900">{row.fullName}</td>
              <td className="px-3 py-2 tabular-nums text-slate-700">{row.team}</td>
              <td className="px-4 py-2"><GradeChips row={row} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WeeklyReportPage({ role }: { role: Role }) {
  const { options, error: optionsError } = useExamOptions();
  const [course, setCourse] = useState('');
  const [team, setTeam] = useState('');
  const [week, setWeek] = useState(() => currentWeek(bakuToday(new Date())));
  const [data, setData] = useState<WeeklyReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (options) setCourse((current) => current || String(options.courses[0] || ''));
  }, [options]);

  const params = useMemo(() => (course ? { course: Number(course), team: team ? Number(team) : null, from: week.from, to: week.to } : null), [course, team, week]);
  useEffect(() => {
    if (!params) return;
    let alive = true;
    setLoading(true);
    setError('');
    fetchWeeklyReport(params)
      .then((response) => alive && setData(response))
      .catch((failure) => alive && setError(failure instanceof Error ? failure.message : 'Yüklənmədi'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [params]);

  const teams = options?.teamsByCourse[course] || [];
  const platoonGroups = usePlatoonGroups(course, teams);
  const totals = data?.totals;

  const download = async () => {
    if (!params) return;
    setDownloading(true);
    try {
      await downloadWeeklyReportDocx(params, `heftelik-melumat_${course}-kurs${team ? `_${team}-taqim` : ''}_${week.from}_${week.to}.docx`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Word faylı alınmadı');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <SectionPage>
      <SectionIntro page="weekly" role={role} />
      <section className="work-surface p-4 sm:p-5" data-testid="weekly-report-filters">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-700">Kurs</span>
            <CourseSwitch courses={options?.courses || []} value={course} onChange={(value) => { setCourse(value); setTeam(''); }} />
          </div>
          <label className="min-w-[180px]">
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-700">Taqım</span>
            <Select aria-label="Həftəlik məlumatın taqımı" className={`${workInput} select-grid`} value={team} onChange={(event) => setTeam(event.target.value)}>
              <option value="">Bütün taqımlar</option>
              {platoonOptions(platoonGroups)}
            </Select>
          </label>
          <div>
            <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-700">Həftə (şənbə — cümə)</span>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={workButton} aria-label="Əvvəlki həftə" onClick={() => setWeek((current) => ({ from: shift(current.from, -7), to: shift(current.to, -7) }))}><ChevronLeft className="h-4 w-4" /></button>
              <DateField aria-label="Həftənin başlanğıcı" value={week.from} max={week.to} onChange={(value) => value && setWeek((current) => ({ ...current, from: value }))} className="w-40" />
              <span className="text-slate-500">—</span>
              <DateField aria-label="Həftənin sonu" value={week.to} min={week.from} onChange={(value) => value && setWeek((current) => ({ ...current, to: value }))} className="w-40" />
              <button type="button" className={workButton} aria-label="Növbəti həftə" onClick={() => setWeek((current) => ({ from: shift(current.from, 7), to: shift(current.to, 7) }))}><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
          <button type="button" className={cn(workButton, 'work-primary')} disabled={!params || downloading || loading} onClick={() => void download()} data-testid="weekly-report-docx">
            <FileDown className="h-4 w-4" />{downloading ? 'Hazırlanır...' : 'Word sənədi'}
          </button>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-600">
          Həftənin bütün jurnal qiymətləri və həftədə keçirilmiş aralıq yoxlamalar (10 bal üzrə, yuvarlaqlaşdırılmış) nəzərə alınır; sərbəst işlər alınmır.
          {course && ` ${ordinal(course)} kurs${team ? `, ${ordinal(team)} taqım` : ''} · ${formatDate(week.from)} — ${formatDate(week.to)}.`}
        </p>
      </section>

      {(error || optionsError) && <WorkspaceNotice>{error || optionsError}</WorkspaceNotice>}
      {data && !data.standardsChecked && (
        <WorkspaceNotice tone="info">Normativlər (fiziki hazırlığın 4 kateqoriyası) sistemdə hələ yoxdur: «əla» siyahısı yalnız qiymətlərə görə tərtib edilir və buraxılışdan əvvəl normativlər ayrıca yoxlanılmalıdır.</WorkspaceNotice>
      )}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="weekly-report-figures">
        <WorkspaceMetric label="Qeyri-kafi" icon={ShieldX} tone={totals?.qeyriKafi ? 'danger' : 'emerald'} loading={loading} value={totals ? formatCount(totals.qeyriKafi) : '—'} hint="buraxılışa çıxmır" />
        <WorkspaceMetric label="Kafi" icon={TriangleAlert} tone={totals?.kafi ? 'amber' : 'emerald'} loading={loading} value={totals ? formatCount(totals.kafi) : '—'} hint="«kafi» kimi çıxır" />
        <WorkspaceMetric label="Əla" icon={Award} tone="emerald" loading={loading} value={totals ? formatCount(totals.ela) : '—'} hint={`${academySettings().grading.weeklyExcellentSubjects}+ fəndən ${gradeBandRange(3)}, ${academySettings().grading.satisfactoryMax + 1}-dən aşağı yoxdur`} />
        <WorkspaceMetric label="Kursantlar" icon={UsersRound} loading={loading} value={totals ? formatCount(totals.students) : '—'} hint={totals ? `adi: ${totals.adi} · qiyməti olmayan: ${totals.withoutGrades}` : undefined} />
      </div>

      {loading && !data ? <WorkspaceEmpty loading title="Hesablanır" /> : data && groups().map((group) => (
        <section key={group.key} className="work-surface overflow-hidden" aria-labelledby={`weekly-${group.key}`} data-testid={`weekly-group-${group.key}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
            <h3 id={`weekly-${group.key}`} className={cn('text-sm font-bold', group.tone === 'danger' ? 'text-danger-strong' : group.tone === 'warning' ? 'text-warning-strong' : 'text-success-strong')}>
              {group.title} <span className="font-semibold text-slate-600">· {data.groups[group.key].length}</span>
            </h3>
            <p className="text-xs text-slate-600">{group.hint}</p>
          </div>
          <GroupTable rows={data.groups[group.key]} empty="Bu həftə belə kursant yoxdur." />
        </section>
      ))}

      {data && data.absentMidterms.length > 0 && (
        <section className="work-surface overflow-hidden" aria-labelledby="weekly-absent" data-testid="weekly-absent">
          <div className="border-b border-slate-200 px-4 py-3 sm:px-5">
            <h3 id="weekly-absent" className="flex items-center gap-2 text-sm font-bold text-slate-900"><UserX className="h-4 w-4 text-meta" />Aralıq yoxlamaya gəlməyənlər · {data.absentMidterms.length}</h3>
            <p className="mt-0.5 text-xs text-slate-600">Kateqoriyanı dəyişmir, ayrıca göstərilir.</p>
          </div>
          <ul className="divide-y divide-slate-100 text-sm">
            {data.absentMidterms.map((row, index) => (
              <li key={`${row.studentId}-${row.subject}-${index}`} className="flex flex-wrap justify-between gap-2 px-4 py-2 sm:px-5"><span className="font-semibold text-slate-900">{row.fullName} <span className="font-normal text-slate-600">· {ordinal(row.team)} taqım</span></span><span className="text-slate-700">{row.subject}</span></li>
            ))}
          </ul>
        </section>
      )}
    </SectionPage>
  );
}
