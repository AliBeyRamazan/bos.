// "Hesabatlar": the journal report of a course or platoon, the cadet report and the academy's
// totals, each its own sub-page.
import { useEffect, useMemo, useState } from 'react';
import { BookOpen, CalendarDays, ClipboardCheck, Download, FileDown, GraduationCap, Layers, ListChecks, Sparkles, UserCheck, Users, BarChart3 } from 'lucide-react';
import { toast } from 'sonner';
import { AiReportPanel, type AiStudentOption } from '@/app/components/statistics/ai-report-panel';
import { WorkspaceMetric, WorkspaceNotice, workButton, workPrimary } from '@/app/components/workspace-ui';
import { Select } from '@/app/components/ui/select';
import { platoonOptions, usePlatoonGroups } from '@/app/components/platoon-picker';
import { fetchAIStudentOptions } from '@/app/lib/ai-report-api';
import { exportStatisticsExcel, exportStatisticsPdf, fetchStatisticsOverview, fetchWeeklyReport, type StatisticsOverviewResponse } from '@/app/lib/statistics-api';
import { fetchAdmissionAlerts } from '@/app/lib/exams-api';
import { saveBlob } from '@/app/lib/download';
import { useLeadershipOverview } from '@/app/components/leadership-overview';
import { weekTitle } from '@backend/services/dates';
import { fetchStudentsMeta, type StudentsMetaResponse } from '@/app/lib/students-api';
import { ordinal } from '@backend/services/ordinals';
import { SectionIntro, SectionPage, SectionTabs, useAddressTab } from '@/app/leadership/section-ui';
import type { Role } from '@/app/leadership/sections';
import { CurriculumReport } from '@/app/leadership/curriculum-report';
import { formatCount } from '@/app/lib/format';
import { allCourses } from '@/app/lib/academy-settings';

type ReportTab = 'summary' | 'journal' | 'plan' | 'cadet' | 'totals';

const number = (value: number | undefined) => formatCount((value ?? 0));

function JournalReport() {
  const [meta, setMeta] = useState<StudentsMetaResponse | null>(null);
  const [filters, setFilters] = useState({ course: '', team: '' });
  const [exporting, setExporting] = useState<'pdf' | 'excel' | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void fetchStudentsMeta().then(setMeta).catch(() => setMeta(null));
  }, []);

  const courses = meta?.availableCourses?.length ? meta.availableCourses : allCourses();
  const teams = useMemo(
    () => meta?.teamsByCourse.find((item) => item.course === Number(filters.course))?.teams || [],
    [meta, filters.course],
  );
  const platoonGroups = usePlatoonGroups(filters.course, teams);

  const exportReport = async (format: 'pdf' | 'excel') => {
    try {
      setExporting(format);
      setError('');
      const params = {
        course: filters.course ? Number(filters.course) : undefined,
        team: filters.course && filters.team ? Number(filters.team) : undefined,
      };
      if (format === 'pdf') await exportStatisticsPdf(params);
      else await exportStatisticsExcel(params);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Hesabat ixrac olunmadı');
    } finally {
      setExporting(null);
    }
  };

  return (
    <section className="work-surface p-5 sm:p-6" data-testid="journal-report-export">
      <h3 className="text-base font-bold text-slate-900">Jurnal hesabatı</h3>
      <p className="mt-1 max-w-3xl text-sm text-slate-600">
        Seçilmiş kursun və ya taqımın kursantları, fənlər üzrə xülasə, bütün qiymət və davamiyyət qeydləri. PDF çap üçündür, Excel faylı tam siyahını verir.
      </p>
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-slate-800">Kurs</span>
          <Select aria-label="Hesabat kursu" value={filters.course} onChange={(event) => setFilters({ course: event.target.value, team: '' })} className="w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm">
            <option value="">Bütün kurslar</option>
            {courses.map((course) => <option key={course} value={String(course)}>{ordinal(course)} kurs</option>)}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-slate-800">Taqım</span>
          <Select aria-label="Hesabat taqımı" value={filters.team} onChange={(event) => setFilters((previous) => ({ ...previous, team: event.target.value }))} disabled={!filters.course} className="w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm disabled:bg-slate-100">
            <option value="">Bütün taqımlar</option>
            {platoonOptions(platoonGroups)}
          </Select>
        </label>
        <button type="button" onClick={() => void exportReport('pdf')} disabled={exporting !== null} className={workPrimary}>
          <Download className="h-4 w-4" />
          {exporting === 'pdf' ? 'Hazırlanır...' : 'PDF hesabat'}
        </button>
        <button type="button" onClick={() => void exportReport('excel')} disabled={exporting !== null} className={workButton}>
          <Download className="h-4 w-4" />
          {exporting === 'excel' ? 'Hazırlanır...' : 'Excel'}
        </button>
      </div>
      {error && <div className="mt-4"><WorkspaceNotice>{error}</WorkspaceNotice></div>}
    </section>
  );
}

function CadetReport() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [courses, setCourses] = useState<number[]>([]);
  const [teamsByCourse, setTeamsByCourse] = useState<Array<{ course: number; teams: number[] }>>([]);
  const [students, setStudents] = useState<AiStudentOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchAIStudentOptions()
      .then((response) => {
        if (cancelled) return;
        setCourses(response.courses || []);
        setTeamsByCourse(response.teamsByCourse || []);
        setStudents((response.students || []).map((student) => ({
          id: student.id,
          fullName: student.fullName || `${student.surname} ${student.name}`.trim(),
          studentNumber: student.studentNumber || '',
          course: student.course,
          team: student.team,
        })));
      })
      .catch((loadError) => !cancelled && setError(loadError instanceof Error ? loadError.message : 'Hesabat üçün seçim məlumatları yüklənmədi'))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, []);

  return <AiReportPanel aiCourses={courses} aiTeamsByCourse={teamsByCourse} aiStudents={students} aiOptionsLoading={loading} aiOptionsError={error} />;
}

function AcademyTotals() {
  const [overview, setOverview] = useState<StatisticsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    void fetchStatisticsOverview()
      .then(setOverview)
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : 'Göstəricilər yüklənmədi'))
      .finally(() => setLoading(false));
  }, []);

  if (error) return <WorkspaceNotice>{error}</WorkspaceNotice>;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <WorkspaceMetric label="Kursantlar" value={number(overview?.totalStudents)} icon={Users} loading={loading} hint="aktiv kursantlar" />
      <WorkspaceMetric label="Kurslar" value={number(overview?.totalCourses)} icon={GraduationCap} loading={loading} />
      <WorkspaceMetric label="Taqımlar" value={number(overview?.totalTeams)} icon={Layers} loading={loading} />
      <WorkspaceMetric label="Fənlər" value={number(overview?.totalSubjects)} icon={BookOpen} loading={loading} />
      <WorkspaceMetric label="Dərslər" value={number(overview?.totalLessons)} icon={CalendarDays} loading={loading} hint="cədvəldəki bütün dərslər" />
      <WorkspaceMetric label="Qiymət qeydləri" value={number(overview?.totalGrades)} icon={ClipboardCheck} loading={loading} />
      <WorkspaceMetric label="Davamiyyət qeydləri" value={number(overview?.totalAttendance)} icon={UserCheck} loading={loading} />
      <WorkspaceMetric label="Kursant başına qeyd" value={overview?.totalStudents ? formatCount(Math.round((overview.totalGrades + overview.totalAttendance) / overview.totalStudents)) : '—'} icon={ListChecks} loading={loading} hint="qiymət və davamiyyət birlikdə" />
    </div>
  );
}

// The week of the leave reports, Saturday to Friday, ending on the latest Friday.
function lastWeek(today: string) {
  const noon = new Date(`${today}T12:00:00Z`).getTime();
  const back = (new Date(noon).getUTCDay() - 5 + 7) % 7;
  const shift = (days: number) => new Date(noon + days * 86400000).toISOString().slice(0, 10);
  return { from: shift(-back - 6), to: shift(-back) };
}

// "Həftəlik icmal": leadership's Word page for the weekly meeting (it was a button on the home page).
function WeeklySummary() {
  const { overview, error } = useLeadershipOverview();
  const [preparing, setPreparing] = useState(false);
  const week = overview ? lastWeek(overview.today) : null;
  const download = async () => {
    if (!overview || !week) return;
    setPreparing(true);
    try {
      const [weekly, admission] = await Promise.all([
        Promise.allSettled(overview.courses.map((row) => fetchWeeklyReport({ course: row.course, from: week.from, to: week.to }))),
        fetchAdmissionAlerts({ records: 0 }).catch(() => null),
      ]);
      const { buildLeadershipSummary } = await import('@/app/lib/leadership-summary');
      const file = await buildLeadershipSummary(overview, {
        week,
        weekly: weekly.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
        unreachable: admission ? admission.unreachableCount : null,
      });
      saveBlob(new Blob([file.slice().buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), `heftelik-icmal_${week.from}_${week.to}.docx`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'İcmal hazırlanmadı');
    } finally {
      setPreparing(false);
    }
  };
  return (
    <section className="work-surface p-5 sm:p-6" data-testid="weekly-summary">
      <h3 className="text-base font-bold text-slate-900">Həftəlik icmal</h3>
      <p className="mt-1 max-w-3xl text-sm text-slate-600">
        Həftəlik iclas üçün bir səhifəlik Word sənədi: akademiyanın əsas göstəriciləri, kurslar üzrə toplanmış bal, davamiyyət və həftənin qeyri-kafi / kafi / əla sayları, toplanmış balı ən aşağı olan taqımlar. Həftə şənbədən cüməyə qədərdir.
      </p>
      {error && <WorkspaceNotice>{error}</WorkspaceNotice>}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void download()} disabled={!overview || preparing} className={workPrimary} data-testid="weekly-summary-download">
          <FileDown className="h-4 w-4" />
          {preparing ? 'Hazırlanır...' : 'Word sənədi'}
        </button>
        <span className="text-sm text-slate-600">{week ? `Həftə: ${weekTitle(week.from, week.to)}` : 'Yüklənir...'}</span>
      </div>
    </section>
  );
}

export function ReportsPage({ role }: { role: Role }) {
  const isAdmin = role === 'admin';
  const [tab, setTab] = useAddressTab<ReportTab>(isAdmin ? ['summary', 'journal', 'plan', 'cadet', 'totals'] : ['journal', 'plan', 'cadet', 'totals'], isAdmin ? 'summary' : 'journal');
  return (
    <SectionPage>
      <SectionIntro page="reports" role={role} />
      <SectionTabs
        label="Hesabat növləri"
        value={tab}
        onChange={setTab}
        tabs={[
          ...(isAdmin ? [{ key: 'summary' as const, label: 'Həftəlik icmal', icon: FileDown }] : []),
          { key: 'journal', label: 'Jurnal hesabatı', icon: BookOpen },
          { key: 'plan', label: 'Tədris planı', icon: ListChecks },
          { key: 'cadet', label: 'Kursant təhlili', icon: Sparkles },
          { key: 'totals', label: 'Ümumi göstəricilər', icon: BarChart3 },
        ]}
      />
      {tab === 'summary' && <WeeklySummary />}
      {tab === 'journal' && <JournalReport />}
      {tab === 'plan' && <CurriculumReport />}
      {tab === 'cadet' && <CadetReport />}
      {tab === 'totals' && <AcademyTotals />}
    </SectionPage>
  );
}
