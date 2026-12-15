import type { SemesterRange } from '@/app/lib/academy-time';
import type { Family } from '@backend/services/family';
import { apiBlob, apiJson } from '@/app/lib/api';
import { saveBlob } from '@/app/lib/download';

export interface TeacherActivityResponse {
  today: string;
  // The teaching week the load counts (from Monday; on a Sunday the week ahead).
  week: { startDate: string; endDate: string };
  teacherSummary: Array<{
    teacher: string;
    username?: string | null;
    kafedra: string | null;
    lessonCount: number;
    // Lessons before today, and those of them whose journal has records of their kind.
    heldLessons: number;
    filledLessons: number;
    gradeCount: number;
    // Lesson grades (free work apart): their average, the same courses' average and the count by value 0–10.
    lessonGradeCount: number;
    gradeAverage: number | null;
    courseAverage: number | null;
    gradeDistribution: number[];
    handoverCount: number;
    subjects: string[];
    // This week and the semester, whatever the filters; platoons as "course/team".
    load: { week: number; semester: number; semesterHeld: number; platoons: string[] };
  }>;
  kafedraSummary: Array<{
    kafedra: string;
    teachers: number;
    lessonCount: number;
    heldLessons: number;
    filledLessons: number;
    gradeCount: number;
    lessonGradeCount: number;
    gradeAverage: number | null;
  }>;
  lessonActivities: Array<{
    teacher: string;
    teacherUsernames?: string[];
    subject: string;
    course: number | string;
    team: number | string;
    date: string | null;
    startTime: string | null;
    endTime: string | null;
    room: string | null;
    lessonKind: string | null;
    // Whether the journal has records of the lesson's kind; null before the lesson's day is over.
    filled: boolean | null;
  }>;
  gradingActivities: Array<{
    teacher: string;
    teacherUsername?: string | null;
    subject: string;
    date: string | null;
    studentId: number;
    studentName?: string;
    grade: number;
    course: number | string | null;
    team: number | string | null;
  }>;
  handoverRequests: Array<{
    requestId: number | string;
    fromTeacher: string;
    fromUsername?: string | null;
    toTeacher: string | null;
    subject: string | null;
    course: string | null;
    team: string | null;
    date: string | null;
    status: string | null;
    createdAt: string | null;
    message: string;
    requestType: string | null;
  }>;
}

// The activity's summaries without its records (tens of thousands of grades), with their totals.
export type TeacherActivitySummary = Omit<TeacherActivityResponse, 'lessonActivities' | 'gradingActivities' | 'handoverRequests'> & {
  totals: { heldLessons: number; filledLessons: number; gradings: number; handovers: number };
};

export type TeacherActivityView = 'lessons' | 'grades' | 'handovers';
export type TeacherActivityFilters = { course?: number; team?: number; teacher?: string; subject?: string; dateFrom?: string; dateTo?: string };
type ActivityRow<V extends TeacherActivityView> = V extends 'grades' ? TeacherActivityResponse['gradingActivities'][number] : V extends 'handovers' ? TeacherActivityResponse['handoverRequests'][number] : TeacherActivityResponse['lessonActivities'][number];

export interface TeacherActivityRecords<V extends TeacherActivityView = TeacherActivityView> {
  view: V;
  page: number;
  size: number;
  total: number;
  // The chosen teacher's (or everyone's) records of each view, before the search.
  counts: Record<TeacherActivityView, number>;
  rows: Array<ActivityRow<V>>;
}

export interface DashboardSummaryResponse {
  totalStudents: number;
  activeTeams: number;
  totalGradeRecords: number;
  averageGrade: number | null;
  totalAttendanceRecords: number;
  totalLessons: number;
  totalSubjects: number;
  requestCount: number;
  semesterRange?: {
    startDate: string;
    endDate: string;
  };
  lowGradeCountStudents?: Array<{
    studentId: number;
    studentName: string;
    studentNumber: string;
    course: number;
    team: number;
    gradeCount: number;
  }>;
}

export interface StatisticsOverviewResponse {
  totalStudents: number;
  totalGrades: number;
  totalAttendance: number;
  averageGrade: number;
  totalLessons: number;
  totalCourses: number;
  totalTeams: number;
  totalSubjects: number;
  studentsByCourse: Array<{
    course: number;
    count: number;
  }>;
  attendanceSummary: Array<{
    status: string;
    count: number;
  }>;
  gradesDistribution: Array<{
    grade: string;
    count: number;
  }>;
}

export interface GradeExtractResponse {
  filters: {
    course: number;
    team?: number;
    period: 'daily' | 'weekly' | 'monthly' | 'half-year';
    subject?: string;
    studentId?: number;
    referenceDate: string;
    dateFrom?: string;
    dateTo?: string;
  };
  range: {
    startDate: string;
    endDate: string;
  };
  overview: {
    studentCount: number;
    gradeRecordCount: number;
    overallAverage: number | null;
  };
  studentSummary: Array<{
    studentId: number;
    studentName: string;
    studentNumber: string;
    gradeCount: number;
    averageGrade: number;
    minGrade: number;
    maxGrade: number;
  }>;
  gradeCategories: Record<string, Array<{
    studentId: number;
    studentName: string;
    studentNumber: string;
    gradeCount: number;
    totalScore: number;
    averageGrade: number | null;
  }>>;
  totalScores: {
    byCourse: Array<{ course: number; totalScore: number; gradeCount: number }>;
    byTeam: Array<{ course: number; team: number; totalScore: number; gradeCount: number }>;
    byStudent: Array<{
      studentId: number;
      studentName: string;
      studentNumber: string;
      gradeCount: number;
      totalScore: number;
      averageGrade: number | null;
    }>;
    bySubject: Array<{ subject: string; totalScore: number; gradeCount: number }>;
  };
  subjectSummary: Array<{
    subject: string;
    gradeCount: number;
    averageGrade: number;
  }>;
  dailySummary: Array<{
    date: string;
    gradeCount: number;
    averageGrade: number;
  }>;
  grades: Array<{
    id: string;
    studentId: number;
    studentName: string;
    studentNumber: string;
    subject: string;
    grade: number;
    date: string;
    teacher: string | null;
  }>;
}

export interface AttendanceExtractResponse {
  filters: {
    course?: number;
    team?: number;
    subject?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  };
  overview: {
    recordCount: number;
    studentCount: number;
    subjectCount: number;
  };
  statusSummary: Array<{ status: string; count: number }>;
  studentSummary: Array<{
    studentId: number;
    studentName: string;
    studentNumber: string;
    team?: number | null;
    total: number;
    present: number;
    absent: number;
    sick: number;
    businessTrip: number;
    leave?: number;
    service?: number;
    attendanceRate: number;
  }>;
  teamSummary?: Array<{
    course: number;
    team: number;
    studentCount: number;
    total: number;
    present: number;
    absent: number;
    sick: number;
    businessTrip: number;
    leave?: number;
    service?: number;
    attendanceRate: number;
  }>;
  subjectSummary: Array<{
    subject: string;
    total: number;
    present: number;
    absent: number;
    sick: number;
    businessTrip: number;
    leave?: number;
    service?: number;
    attendanceRate: number;
  }>;
  dailySummary: Array<{
    date: string;
    total: number;
    present: number;
    absent: number;
    sick: number;
    businessTrip: number;
    leave?: number;
    service?: number;
    attendanceRate: number;
  }>;
  records: Array<{
    id: string;
    studentId: number;
    studentName: string;
    studentNumber: string;
    course: number | null;
    team: number | null;
    subject: string;
    status: string;
    date: string;
    teacher: string | null;
  }>;
}

export interface FreeWorkOverviewResponse {
  filters?: {
    course?: number;
    team?: number;
    subject?: string;
  };
  overview: {
    recordCount: number;
    courseTeamCount: number;
    studentCount: number;
  };
  courseTeamSummary: Array<{
    course: string;
    team: string;
    recordCount: number;
    studentCount: number;
    averageScore: number;
    lastRecordedAt: string | null;
  }>;
  records: Array<{
    id: string;
    studentId: number;
    studentName: string;
    studentNumber: string;
    course: string;
    team: string;
    subject: string;
    totalScore: number;
    date: string | null;
    teacher: string | null;
    answers: Array<number | string>;
  }>;
}

export interface LessonOverviewResponse {
  overview: {
    scheduledLessonCount: number;
    uniqueTeacherCount: number;
    uniqueSubjectCount: number;
    gradeRecordCount: number;
    attendanceRecordCount: number;
    requestCount: number;
    studentCount: number;
  };
  recentLessons: Array<{
    id: string;
    subject: string;
    teacher: string;
    course: number | null;
    team: number | null;
    date: string | null;
    startTime: string | null;
    endTime: string | null;
    room: string | null;
    gradeCount: number;
    attendanceCount: number;
    // The lesson's kind and whether its journal has records of that kind (held lessons only; null
    // before the journal's first day).
    lessonKind?: string | null;
    filled?: boolean | null;
  }>;
  subjectBreakdown: Array<{
    subject: string;
    lessonCount: number;
    gradeCount: number;
    attendanceCount: number;
    requestCount: number;
  }>;
  courseTeamBreakdown: Array<{
    course: number | null;
    team: number | null;
    lessonCount: number;
    gradeCount: number;
    attendanceCount: number;
    studentCount: number;
  }>;
}

export function fetchTeacherActivityStatistics(params?: TeacherActivityFilters, signal?: AbortSignal) {
  return apiJson<TeacherActivitySummary>('/statistics/teacher-activity', {
    query: {
      course: params?.course || undefined,
      team: params?.team || undefined,
      teacher: params?.teacher,
      subject: params?.subject,
      dateFrom: params?.dateFrom,
      dateTo: params?.dateTo,
      records: 0,
    },
    signal,
    fallback: 'Müəllim fəaliyyəti yüklənmədi',
  });
}

// A page of the activity's records; size 'all' gives every one (an export, a teacher's card).
export function fetchTeacherActivityRecords<V extends TeacherActivityView>(params: TeacherActivityFilters & {
  view: V;
  person?: { teacher: string; username?: string | null } | null;
  q?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  page?: number;
  size?: number | 'all';
}, signal?: AbortSignal) {
  return apiJson<TeacherActivityRecords<V>>('/statistics/teacher-activity/records', {
    query: {
      course: params.course || undefined,
      team: params.team || undefined,
      teacher: params.teacher,
      subject: params.subject,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      view: params.view,
      person: params.person?.teacher,
      personUsername: params.person?.username,
      q: params.q,
      sort: params.sort,
      dir: params.dir,
      page: params.page || undefined,
      size: params.size || undefined,
    },
    signal,
    fallback: 'Fəaliyyət qeydləri yüklənmədi',
  });
}

export function fetchDashboardSummary() {
  return apiJson<DashboardSummaryResponse>('/statistics/dashboard-summary', {
    fallback: 'İdarə paneli məlumatları yüklənmədi',
  });
}

export interface OverviewFigures {
  students: number;
  teams: number;
  averageScore: number | null;
  averageScoreWeekAgo: number | null;
  attendanceRate: number | null;
  attendanceRateWeekAgo: number | null;
  // The last teaching week's own rate (since weekAgo).
  attendanceRateLastWeek?: number | null;
  risk: number;
  unfilled: number;
}

export interface LeadershipOverview {
  today: string;
  weekAgo: string;
  range: { startDate: string; endDate: string };
  semester?: SemesterRange;
  totals: OverviewFigures & { lessonsToday: number; teachersToday: number };
  courses: Array<OverviewFigures & { course: number; trend: Array<{ date: string; score: number | null }> }>;
  teams: Array<OverviewFigures & { course: number; team: number }>;
  attention: { unfilledLessons: number; riskCadets: number; riskHigh?: number };
  todayLessons: Array<{
    id: string;
    startTime: string;
    endTime: string;
    course: number;
    team: number;
    subject: string;
    teacher: string;
    room: string;
    filled: boolean;
  }>;
  nextLessonDay: { date: string; lessons: number; teachers: number } | null;
  absences: {
    date: string;
    isToday: boolean;
    marks: number;
    cadets: number;
    byStatus: Record<string, number>;
    list: Array<{
      studentId: number;
      studentName: string;
      studentNumber: string;
      course: number;
      team: number;
      statuses: Record<string, number>;
      subjects: string[];
    }>;
  } | null;
}

export interface PlatoonOverview {
  course: number;
  team: number;
  range: { startDate: string; endDate: string };
  semester?: SemesterRange;
  students: Array<{
    studentId: number;
    studentName: string;
    studentNumber: string;
    averageScore: number | null;
    attendanceRate: number | null;
    riskReasons: string[];
    riskLevel?: 'high' | 'medium' | null;
    family: Family | null;
  }>;
}

export function fetchPlatoonOverview(course: number, team: number) {
  return apiJson<PlatoonOverview>('/statistics/overview/platoon', {
    query: { course, team },
    fallback: 'Taqım məlumatları yüklənmədi',
  });
}

export function fetchLeadershipOverview() {
  return apiJson<LeadershipOverview>('/statistics/overview', {
    fallback: 'Əsas səhifə məlumatları yüklənmədi',
  });
}

export function fetchStatisticsOverview(params?: {
  course?: number;
  team?: number;
}) {
  return apiJson<StatisticsOverviewResponse>('/statistics', {
    query: { course: params?.course || undefined, team: params?.team || undefined },
    fallback: 'Statistika yüklənmədi',
  });
}

export function fetchGradeExtract(params: {
  course: number;
  /** Without a platoon: the whole course. */
  team?: number;
  /** A birləşmə's or the İT platoons at once: "1,2,3,4". */
  teams?: string;
  period: 'daily' | 'weekly' | 'monthly' | 'half-year';
  subject?: string;
  student?: number;
  referenceDate?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  return apiJson<GradeExtractResponse>('/statistics/grade-extract', {
    query: {
      course: params.course,
      team: params.team || undefined,
      teams: params.team ? undefined : params.teams,
      period: params.period,
      subject: params.subject,
      student: params.student || undefined,
      referenceDate: params.referenceDate,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
    },
    fallback: 'Qiymət çıxarışı yüklənmədi',
  });
}

export function fetchAttendanceExtract(params: {
  course?: number;
  team?: number;
  /** A birləşmə's or the İT platoons at once: "1,2,3,4". */
  teams?: string;
  subject?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  /** false: the summaries only, without every record. */
  records?: boolean;
}) {
  return apiJson<AttendanceExtractResponse>('/statistics/attendance-extract', {
    query: {
      course: params.course || undefined,
      team: params.team || undefined,
      teams: params.team ? undefined : params.teams,
      subject: params.subject,
      status: params.status,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      records: params.records === false ? 0 : undefined,
    },
    fallback: 'Davamiyyət çıxarışı yüklənmədi',
  });
}

export function fetchFreeWorkOverview(params?: {
  course?: number;
  team?: number;
  /** A birləşmə's or the İT platoons at once: "1,2,3,4". */
  teams?: string;
  subject?: string;
}) {
  return apiJson<FreeWorkOverviewResponse>('/statistics/free-work-overview', {
    query: {
      course: params?.course || undefined,
      team: params?.team || undefined,
      teams: params?.team ? undefined : params?.teams,
      subject: params?.subject,
    },
    fallback: 'Sərbəst iş məlumatları yüklənmədi',
  });
}

export function fetchLessonOverview() {
  return apiJson<LessonOverviewResponse>('/statistics/lesson-overview', {
    fallback: 'Dərs məlumatları yüklənmədi',
  });
}

// [week index, platoon, subject index, grades, their sum, 0–4, 5–6, 7–8, 9–10]
export type GradeOverviewRow = [number, number, number, number, number, number, number, number, number];

export interface GradeOverviewResponse {
  course: number;
  range: { startDate: string; endDate: string };
  // The Mondays of the weeks with grades and the subjects, which the rows point to by index.
  weeks: string[];
  subjects: string[];
  // The course's platoons (with cadets in the viewer's scope).
  teams: number[];
  rows: GradeOverviewRow[];
}

// A course's journal grades over a date range, summed up by week, platoon and subject.
export function fetchGradeOverview(course: number, dateFrom: string, dateTo: string) {
  return apiJson<GradeOverviewResponse>('/statistics/grade-overview', {
    query: { course, dateFrom, dateTo },
    fallback: 'Qiymətlərin icmalı yüklənmədi',
  });
}

// [week index, platoon, subject index, rows, present, qayıb, xəstə, ezamiyyət, məzuniyyət, xidmət]
export type AttendanceOverviewRow = [number, number, number, number, number, number, number, number, number, number];

export interface AttendanceOverviewResponse {
  course: number;
  range: { startDate: string; endDate: string };
  weeks: string[];
  subjects: string[];
  teams: number[];
  rows: AttendanceOverviewRow[];
  // The cadets most often qayıb in the period.
  absentees: Array<{ studentId: number; studentName: string; studentNumber: string; team: number; total: number; absent: number; excused: number }>;
}

// A course's attendance over a date range, summed up by week, platoon, subject and status.
export function fetchAttendanceOverview(course: number, dateFrom: string, dateTo: string) {
  return apiJson<AttendanceOverviewResponse>('/statistics/attendance-overview', {
    query: { course, dateFrom, dateTo },
    fallback: 'Davamiyyətin icmalı yüklənmədi',
  });
}

export interface FreeWorkSummaryResponse {
  course: number;
  subjects: string[];
  teams: number[];
  // Cadets of each platoon in the viewer's scope.
  cadets: Record<string, number>;
  // [platoon, subject index, works, sum of scores, cadets who handed one in, 0–4, 5–6, 7–8, 9–10]
  cells: Array<[number, number, number, number, number, number, number, number, number]>;
  // How often each question of a subject's works was answered right.
  questions: Array<{ subject: string; works: number; right: number[] }>;
  missingCadets: number;
  missing: Array<{ studentId: number; studentName: string; studentNumber: string; team: number; subjects: string[] }>;
}

// A course's free works summed up by platoon and subject, with the questions and who has not handed one in.
export function fetchFreeWorkSummary(course: number) {
  return apiJson<FreeWorkSummaryResponse>('/statistics/free-work-summary', {
    query: { course },
    fallback: 'Sərbəst işlərin icmalı yüklənmədi',
  });
}

export interface LessonStatusResponse {
  today: string;
  // The held lessons of the range (today's included) and whether their journal has records of their kind.
  lessons: Array<{ id: string; filled: boolean }>;
}

export function fetchLessonStatus(dateFrom: string, dateTo: string) {
  return apiJson<LessonStatusResponse>('/statistics/lesson-status', {
    query: { dateFrom, dateTo },
    fallback: 'Jurnalların vəziyyəti yüklənmədi',
  });
}

async function downloadExport(path: string, filename: string, params?: ExportParams) {
  const blob = await apiBlob(path, {
    query: {
      course: params?.course || undefined,
      team: params?.team || undefined,
      snapshotId: params?.snapshotId,
    },
    fallback: 'İxrac alınmadı',
  });
  saveBlob(blob, filename);
}

type ExportParams = {
  course?: number;
  team?: number;
  snapshotId?: string;
};

// "jurnal-hesabati-2-kurs-1-taqim", "ai-hesabat"
function exportFileBase(params?: ExportParams) {
  if (params?.snapshotId) return 'ai-hesabat';
  return ['jurnal-hesabati', params?.course ? `${params.course}-kurs` : '', params?.team ? `${params.team}-taqim` : '']
    .filter(Boolean)
    .join('-');
}

export async function exportStatisticsPdf(params?: ExportParams) {
  await downloadExport('/statistics/export/pdf', `${exportFileBase(params)}.pdf`, params);
}

// One extract table exactly as shown on screen; the server lays it out with a font that has ə, ş, ğ.
// layout 'week': a timetable week on one landscape A4 page, the pairs down the side.
export async function exportTablePdf(
  table: { title: string; subtitle?: string; columns: string[]; rows: Array<Array<string | number | null>>; layout?: 'week' },
  filename: string
) {
  saveBlob(await apiBlob('/statistics/export/table-pdf', {
    method: 'POST',
    json: table,
    fallback: 'PDF ixracı alınmadı',
  }), filename);
}

export async function exportStatisticsExcel(params?: ExportParams) {
  await downloadExport('/statistics/export/excel', `${exportFileBase(params)}.xlsx`, params);
}

// The curriculum against the timetable: MTP hours of a course's subjects, the hours the timetable
// gives a platoon (averaged over the platoons) and the hours already held.
export type CurriculumHours = { lecture: number; seminar: number; practice: number; kollokvium: number; total: number };
export type CurriculumSubject = {
  subject: string;
  kafedra: string;
  teams: number;
  planned: CurriculumHours | null;
  scheduled: CurriculumHours;
  scheduledRange: [number, number];
  held: CurriculumHours;
  short: Array<{ team: number; hours: number }>;
  over: Array<{ team: number; hours: number }>;
};
export type CurriculumResponse = {
  course: number;
  today: string;
  range: { startDate: string; endDate: string };
  weeks: { current: number; total: number };
  hoursPerPair: number;
  subjects: CurriculumSubject[];
};

export function fetchCurriculum(course: number, team?: number) {
  return apiJson<CurriculumResponse>('/statistics/curriculum', {
    query: { course, team: team || undefined },
    fallback: 'Tədris planının icrası yüklənmədi',
  });
}

// A teacher's timetable load against the MTP hours of their subjects, and their replacements.
export type TeacherPlanRow = { course: number; subject: string; lectureGroups: number; platoons: number; scheduled: CurriculumHours; held: CurriculumHours; planned: CurriculumHours | null };
export type TeacherPlanResponse = {
  teacher: string;
  today: string;
  rows: TeacherPlanRow[];
  replacements: Array<{ date: string; course: number; team: number; subject: string; role: 'gave' | 'took'; other: string }>;
  requests: Array<{ date: string; subject: string; course: string; team: string; status: string; asked: boolean; other: string }>;
};

export function fetchTeacherPlan(teacher: string) {
  return apiJson<TeacherPlanResponse>('/statistics/teacher-plan', {
    query: { teacher },
    fallback: 'Müəllimin yükü yüklənmədi',
  });
}

// The weekly report for the weekend leave (see backend/src/services/weeklyReport.ts).
export type WeekGrade = { subject: string; grade: number; kind: 'journal' | 'midterm'; date: string };
export type WeeklyRow = { studentId: number; fullName: string; team: number; grades: WeekGrade[] };
export type WeeklyReportResponse = {
  course: number;
  team: number | null;
  from: string;
  to: string;
  standardsChecked: boolean;
  totals: { students: number; qeyriKafi: number; kafi: number; ela: number; adi: number; withoutGrades: number };
  groups: { 'qeyri-kafi': WeeklyRow[]; kafi: WeeklyRow[]; ela: WeeklyRow[] };
  absentMidterms: Array<WeeklyRow & { subject: string }>;
};
export type WeeklyReportParams = { course: number; team?: number | null; from?: string; to?: string };

export function fetchWeeklyReport(params: WeeklyReportParams) {
  return apiJson<WeeklyReportResponse>('/statistics/weekly-report', {
    query: { course: params.course, team: params.team || undefined, from: params.from, to: params.to },
    fallback: 'Həftəlik məlumat yüklənmədi',
  });
}

export async function downloadWeeklyReportDocx(params: WeeklyReportParams, filename: string) {
  saveBlob(await apiBlob('/statistics/weekly-report/docx', {
    query: { course: params.course, team: params.team || undefined, from: params.from, to: params.to },
    fallback: 'Word faylı alınmadı',
  }), filename);
}
