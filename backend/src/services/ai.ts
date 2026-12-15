import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import { getDatabase, updateDatabase } from '../database/init.js';
import { GEMINI_API_KEY, GEMINI_MODEL } from '../config/env.js';
import { resolvePrincipal } from '../security/accessControl.js';
import { ordinal } from './ordinals.js';
import { roundScore } from './examScoring.js';
import { academySettings } from './academySettings.js';

type AnyRecord = Record<string, any>;

function toArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function normalizeReport(report: AnyRecord) {
  const overview = report.overview || {};
  const generatedReport = report.generatedReport && typeof report.generatedReport === 'object'
    ? report.generatedReport as AnyRecord
    : null;
  const generatedSummary = generatedReport?.summary && typeof generatedReport.summary === 'object'
    ? generatedReport.summary as AnyRecord
    : {};
  const courseTeamStatistics = toArray<AnyRecord>(report.courseTeamStatistics);
  const subjectOverviewByCourse = toArray<AnyRecord>(report.subjectOverviewByCourse);
  const cadetPersonalGrades = report.cadetPersonalGrades || {};
  const scheduleSummary = report.scheduleSummary || {};
  const teacherRequestSummary = report.teacherRequestSummary || {};

  return {
    meta: {
      title: report.reportMeta?.title || 'Gemini süni intellekt üzrə tam hesabat',
      generatedAt: report.reportMeta?.generatedAt || new Date().toISOString(),
      source: report.reportMeta?.selectedCourse ? 'frontend-admin-panel' : report.source || 'backend-database',
      geminiModel: GEMINI_MODEL,
      geminiApiConfigured: Boolean(GEMINI_API_KEY),
    },
    summary: {
      courses: overview.totalCourses || Object.keys(report.studentsByCourse || {}).length || 0,
      teams: overview.totalTeams || courseTeamStatistics.length,
      selectedCourseStudentCount: overview.selectedCourseStudentCount || cadetPersonalGrades.cadetCount || generatedSummary.gradeRecords || 0,
      selectedCourseAverage: overview.selectedCourseAverage ?? generatedSummary.overallAverage ?? null,
      selectedCourseAttendance: overview.selectedCourseAttendance ?? generatedSummary.overallAttendanceRate ?? null,
      scheduleEntries: scheduleSummary.totalLessons || toArray(report.schedule).length,
      pendingRequests: teacherRequestSummary.pendingRequests || 0,
    },
    sections: {
      courseTeamStatistics,
      subjectOverviewByCourse,
      cadetPersonalGrades,
      scheduleSummary,
      teacherRequestSummary,
      formulaConfig: report.formulaConfig || null,
      studentsByCourse: report.studentsByCourse || null,
      subjects: report.subjects || null,
      requests: report.requests || null,
      generatedReport,
    },
  };
}

function buildGeminiPackage(normalizedReport: AnyRecord) {
  return {
    pipeline: {
      stageOrder: [
        'collect_system_data',
        'normalize_report',
        'prepare_gemini_context',
        'generate_management_summary',
      ],
      provider: 'gemini',
      model: GEMINI_MODEL,
      apiKeyConfigured: Boolean(GEMINI_API_KEY),
      status: GEMINI_API_KEY ? 'ready_for_api_call' : 'ready_for_api_key',
    },
    prompt: {
      systemInstruction:
        `Sən ${academySettings().branding.academyName} idarəetmə hesabatlarını təhlil edən AI köməkçisən. Məlumatlara əsasən qısa icra xülasəsi, risklər, güclü tərəflər və tövsiyələr hazırla.`,
      userInstruction:
        'Verilən hesabat obyektinə əsasən rəhbərlik üçün strukturlaşdırılmış analiz yaz. Kurslar, fənlər, kursant nəticələri, davamiyyət və sorğular üzrə vacib trendləri vurğula.',
    },
    context: normalizedReport,
  };
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isPresentStatus(status: unknown) {
  const normalized = String(status || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ə/g, 'e')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ğ/g, 'g')
    .replace(/ç/g, 'c')
    .replace(/ş/g, 's')
    .replace(/[^\p{L}]+/gu, ' ')
    .trim();
  const compact = normalized.replace(/\s+/g, '');
  return (
    compact.includes('istirakedir') ||
    compact.includes('ishtirakedir') ||
    compact.includes('itirakedir') ||
    compact.includes('tirakedir') ||
    compact.includes('tirak') ||
    compact === 'present'
  );
}

function normalizeDateKey(value: unknown) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.slice(0, 10);
}

function parseDateRange(dateFrom?: unknown, dateTo?: unknown) {
  const from = normalizeDateKey(dateFrom);
  const to = normalizeDateKey(dateTo);
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) return { error: 'Başlanğıc tarixinin formatı düzgün deyil' };
  if (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) return { error: 'Bitmə tarixinin formatı düzgün deyil' };
  if (from && to && from > to) return { error: 'Başlanğıc tarixi bitmə tarixindən sonra ola bilməz' };
  return { dateFrom: from || null, dateTo: to || null };
}

function isWithinDateRange(value: unknown, dateFrom?: string | null, dateTo?: string | null) {
  const date = normalizeDateKey(value);
  if (!date) return false;
  if (dateFrom && date < dateFrom) return false;
  if (dateTo && date > dateTo) return false;
  return true;
}

// Admins: every cadet. Inspectors: the cadets of their courses, every subject. Teachers: the
// cadets of their lessons and only the subjects they teach (or records they entered).
function getUserAccess(req: Request, db: ReturnType<typeof getDatabase>) {
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  return {
    viewer,
    teacherId: req.teacher?.id,
    isAdmin: Boolean(viewer?.isAdmin),
    isInspector: Boolean(viewer?.isInspector),
  };
}

function canAccessStudentForAI(student: AnyRecord, userAccess: ReturnType<typeof getUserAccess>) {
  return Boolean(userAccess.viewer?.coversTeam(student.course, student.team));
}

function canAccessSubjectRecordForAI(
  _db: ReturnType<typeof getDatabase>,
  record: AnyRecord,
  userAccess: ReturnType<typeof getUserAccess>,
  course: unknown,
  team: unknown
) {
  const viewer = userAccess.viewer;
  if (!viewer) return false;
  if (viewer.isManager) return true;
  return viewer.hasLesson(course, team, record.subject, record.date) || (Boolean(record.createdById) && record.createdById === viewer.id);
}

function buildStudentOptionsSnapshot(req: Request) {
  const db = getDatabase();
  const students = toArray<AnyRecord>(db.students);
  const userAccess = getUserAccess(req, db);
  const accessibleStudents = students.filter((student) => canAccessStudentForAI(student, userAccess));
  const courses = [...new Set(accessibleStudents.map((s) => Number(s.course)).filter((course) => Number.isFinite(course)))].sort((a, b) => a - b);

  const teamsByCourse = courses.map((course) => {
    const teams = [
      ...new Set(
        accessibleStudents
          .filter((student) => Number(student.course) === course)
          .map((student) => Number(student.team))
          .filter((team) => Number.isFinite(team))
      ),
    ].sort((a, b) => a - b);

    return { course, teams };
  });

  const studentList = accessibleStudents
    .map((student) => ({
      id: Number(student.id),
      name: String(student.name || ''),
      surname: String(student.surname || ''),
      fullName: `${String(student.surname || '').trim()} ${String(student.name || '').trim()}`.trim(),
      course: Number(student.course),
      team: Number(student.team),
      studentNumber: String(student.studentNumber || ''),
      kafedra: String(student.kafedra || ''),
    }))
    .filter((student) => Number.isFinite(student.id) && Number.isFinite(student.course) && Number.isFinite(student.team))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  return { courses, teamsByCourse, students: studentList };
}

function buildAIStorageSnapshot(payload: {
  source: string;
  reportType: string;
  filters?: Record<string, unknown>;
  report: AnyRecord;
  createdById?: string;
  createdByUsername?: string;
}) {
  const timestamp = new Date().toISOString();
  const reportSummary = payload.report.summary && typeof payload.report.summary === 'object'
    ? payload.report.summary as AnyRecord
    : {};
  const normalizedReport = normalizeReport({
    source: payload.source,
    reportMeta: {
      title: payload.reportType,
      generatedAt: timestamp,
    },
    overview: {
      totalCourses: payload.filters?.course ? 1 : 0,
      totalTeams: payload.filters?.team ? 1 : 0,
      selectedCourseStudentCount: 1,
      selectedCourseAverage: reportSummary.overallAverage ?? null,
      selectedCourseAttendance: reportSummary.overallAttendanceRate ?? null,
      scheduleEntries: reportSummary.scheduleEntriesForTeam ?? 0,
    },
    generatedReport: payload.report,
    filters: payload.filters || null,
  });

  return {
    id: randomUUID(),
    source: payload.source,
    reportType: payload.reportType,
    createdAt: timestamp,
    updatedAt: timestamp,
    createdById: payload.createdById || null,
    createdByUsername: payload.createdByUsername || null,
    filters: payload.filters || null,
    report: {
      source: payload.source,
      reportType: payload.reportType,
      generatedAt: timestamp,
      generatedReport: payload.report,
      filters: payload.filters || null,
      createdById: payload.createdById || null,
      createdByUsername: payload.createdByUsername || null,
    },
    normalizedReport,
  };
}

function getSnapshotGeneratedReport(snapshot: AnyRecord | undefined | null) {
  const generated = snapshot?.report?.generatedReport;
  return generated && typeof generated === 'object' ? generated as AnyRecord : null;
}

function summarizeAISnapshot(snapshot: AnyRecord | undefined | null) {
  if (!snapshot) return null;
  const report = getSnapshotGeneratedReport(snapshot);
  return {
    id: snapshot.id || null,
    source: snapshot.source || snapshot.report?.source || null,
    reportType: snapshot.reportType || snapshot.report?.reportType || null,
    createdAt: snapshot.createdAt || snapshot.report?.generatedAt || null,
    createdById: snapshot.createdById || snapshot.report?.createdById || null,
    createdByUsername: snapshot.createdByUsername || snapshot.report?.createdByUsername || null,
    filters: snapshot.filters || snapshot.report?.filters || null,
    student: report?.student || null,
    summary: report?.summary || null,
  };
}

function jsonSize(value: unknown) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function validateIncomingAIReport(report: AnyRecord) {
  const maxBytes = 500_000;
  if (jsonSize(report) > maxBytes) {
    return `AI hesabatının həcmi ${Math.round(maxBytes / 1024)} KB-dan çox ola bilməz`;
  }

  const allowedKeys = new Set([
    'source',
    'reportType',
    'generatedAt',
    'generatedReport',
    'filters',
    'overview',
    'reportMeta',
    'summary',
    'metricData',
    'recommendations',
    'reportText',
    'student',
  ]);
  const invalidKeys = Object.keys(report).filter((key) => !allowedKeys.has(key));
  if (invalidKeys.length > 0) {
    return `AI hesabatında icazə verilməyən sahələr var: ${invalidKeys.slice(0, 8).join(', ')}`;
  }

  const candidate = report.generatedReport && typeof report.generatedReport === 'object'
    ? report.generatedReport as AnyRecord
    : report;
  if (!candidate.summary || typeof candidate.summary !== 'object') {
    return 'AI hesabatında xülasə (summary) obyekti olmalıdır';
  }
  if (!candidate.reportText || typeof candidate.reportText !== 'string') {
    return 'AI hesabatında hesabat mətni (reportText) olmalıdır';
  }

  return null;
}

type RequestedMetric =
  | 'attendance_daily'
  | 'attendance_rate'
  | 'daily_lesson_average'
  | 'overall_lesson_average'
  | 'subject_breakdown';

const DEFAULT_METRICS: RequestedMetric[] = [
  'attendance_daily',
  'attendance_rate',
  'daily_lesson_average',
  'overall_lesson_average',
  'subject_breakdown',
];

function sanitizeRequestedMetrics(value: unknown): RequestedMetric[] {
  if (!Array.isArray(value)) return DEFAULT_METRICS;
  const allowed = new Set<RequestedMetric>(DEFAULT_METRICS);
  const cleaned = value
    .map((metric) => String(metric))
    .filter((metric): metric is RequestedMetric => allowed.has(metric as RequestedMetric));
  return cleaned.length ? cleaned : DEFAULT_METRICS;
}

function generateStudentAnalysisReport(payload: {
  course: number;
  team: number;
  studentId: number;
  requestedMetrics: RequestedMetric[];
  dateFrom?: string | null;
  dateTo?: string | null;
  req: Request;
}) {
  const db = getDatabase();
  const students = toArray<AnyRecord>(db.students);
  const grades = toArray<AnyRecord>(db.grades);
  const attendance = toArray<AnyRecord>(db.attendance);
  const schedule = toArray<AnyRecord>(db.schedule);
  const userAccess = getUserAccess(payload.req, db);

  const selectedStudent = students.find((student) => Number(student.id) === payload.studentId);
  if (!selectedStudent) return { error: 'Seçilən kursant tapılmadı' };

  const selectedCourse = Number(selectedStudent.course);
  const selectedTeam = Number(selectedStudent.team);
  if (selectedCourse !== payload.course || selectedTeam !== payload.team) {
    return { error: 'Seçilən kurs və taqım kursantın məlumatlarına uyğun gəlmir' };
  }
  if (!canAccessStudentForAI(selectedStudent, userAccess)) {
    return { error: 'Bu kursant üzrə AI hesabatı hazırlamaq üçün icazəniz yoxdur' };
  }

  const teamStudentIds = new Set(
    students
      .filter((student) => Number(student.course) === payload.course && Number(student.team) === payload.team)
      .map((student) => Number(student.id))
  );
  const accessibleStudentIds = new Set(
    students.filter((student) => canAccessStudentForAI(student, userAccess)).map((student) => Number(student.id))
  );

  const scopedGrades = grades.filter((grade) => {
    const student = students.find((item) => Number(item.id) === Number(grade.studentId));
    if (!student || !accessibleStudentIds.has(Number(student.id))) return false;
    if (!isWithinDateRange(grade.date, payload.dateFrom, payload.dateTo)) return false;
    return canAccessSubjectRecordForAI(db, grade, userAccess, student.course, student.team);
  });
  const scopedAttendance = attendance.filter((item) => {
    const student = students.find((row) => Number(row.id) === Number(item.studentId));
    if (!student || !accessibleStudentIds.has(Number(student.id))) return false;
    if (!isWithinDateRange(item.date, payload.dateFrom, payload.dateTo)) return false;
    return canAccessSubjectRecordForAI(db, item, userAccess, student.course, student.team);
  });

  const studentGrades = scopedGrades.filter((grade) => Number(grade.studentId) === payload.studentId);
  const studentAttendance = scopedAttendance.filter((item) => Number(item.studentId) === payload.studentId);

  const teamGrades = scopedGrades.filter((grade) => teamStudentIds.has(Number(grade.studentId)));
  const teamAttendance = scopedAttendance.filter((item) => teamStudentIds.has(Number(item.studentId)));

  const allGrades = scopedGrades;
  const allAttendance = scopedAttendance;

  const scheduledLessons = schedule.filter((item) => {
    if (Number(item.course) !== payload.course || Number(item.team) !== payload.team) return false;
    if (!isWithinDateRange(item.date, payload.dateFrom, payload.dateTo)) return false;
    if (userAccess.isAdmin || userAccess.isInspector) return true;
    return Boolean(userAccess.viewer?.hasLesson(item.course, item.team, item.subject, item.date));
  });

  const dailyGradeMap = new Map<string, number[]>();
  for (const grade of studentGrades) {
    const key = String(grade.date || '');
    if (!dailyGradeMap.has(key)) dailyGradeMap.set(key, []);
    dailyGradeMap.get(key)?.push(Number(grade.grade || 0));
  }

  const dailyAttendanceMap = new Map<string, AnyRecord[]>();
  for (const item of studentAttendance) {
    const key = String(item.date || '');
    if (!dailyAttendanceMap.has(key)) dailyAttendanceMap.set(key, []);
    dailyAttendanceMap.get(key)?.push(item);
  }

  const scheduledLessonCountByDate = scheduledLessons.reduce<Record<string, number>>((acc, lesson) => {
    const date = normalizeDateKey(lesson.date);
    if (!date) return acc;
    acc[date] = (acc[date] || 0) + 1;
    return acc;
  }, {});

  const dailyLessons = [...new Set([...Object.keys(scheduledLessonCountByDate), ...dailyGradeMap.keys(), ...dailyAttendanceMap.keys()])]
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 30)
    .map((date) => {
      const dateGrades = dailyGradeMap.get(date) || [];
      const dateAttendance = dailyAttendanceMap.get(date) || [];
      const dayAverageGrade = dateGrades.length
        ? roundScore(dateGrades.reduce((sum, value) => sum + value, 0) / dateGrades.length)
        : null;
      const dayAttendanceRate = dateAttendance.length
        ? Number(((dateAttendance.filter((item) => isPresentStatus(item.status)).length / dateAttendance.length) * 100).toFixed(1))
        : null;
      return {
        date,
        scheduledLessonCount: scheduledLessonCountByDate[date] || 0,
        gradedLessonCount: dateGrades.length,
        attendanceRecordCount: dateAttendance.length,
        lessonCount: scheduledLessonCountByDate[date] || Math.max(dateGrades.length, dateAttendance.length),
        dayAverageGrade,
        dayAttendanceRate,
      };
    });

  const overallAverage = studentGrades.length
    ? roundScore(studentGrades.reduce((sum, grade) => sum + Number(grade.grade || 0), 0) / studentGrades.length)
    : null;

  const overallAttendanceRate = studentAttendance.length
    ? Number(((studentAttendance.filter((item) => isPresentStatus(item.status)).length / studentAttendance.length) * 100).toFixed(1))
    : null;

  const teamAverageGrade = teamGrades.length
    ? roundScore(teamGrades.reduce((sum, grade) => sum + Number(grade.grade || 0), 0) / teamGrades.length)
    : null;

  const teamAttendanceRate = teamAttendance.length
    ? Number(((teamAttendance.filter((item) => isPresentStatus(item.status)).length / teamAttendance.length) * 100).toFixed(1))
    : null;

  const systemAverageGrade = allGrades.length
    ? roundScore(allGrades.reduce((sum, grade) => sum + Number(grade.grade || 0), 0) / allGrades.length)
    : null;

  const systemAttendanceRate = allAttendance.length
    ? Number(((allAttendance.filter((item) => isPresentStatus(item.status)).length / allAttendance.length) * 100).toFixed(1))
    : null;

  const subjectGroups = studentGrades.reduce<Record<string, number[]>>((acc, grade) => {
    const subject = String(grade.subject || 'Naməlum fənn');
    acc[subject] = acc[subject] || [];
    acc[subject].push(Number(grade.grade || 0));
    return acc;
  }, {});

  const subjectBreakdown = Object.entries(subjectGroups).map(([subject, values]) => ({
    subject,
    averageGrade: roundScore(values.reduce((sum, value) => sum + value, 0) / values.length),
    totalGrades: values.length,
  })).sort((a, b) => b.averageGrade - a.averageGrade);

  const selectedMetricSet = new Set(payload.requestedMetrics);
  const metricData: AnyRecord = {};

  if (selectedMetricSet.has('attendance_daily')) {
    metricData.attendanceDaily = dailyLessons;
  }
  if (selectedMetricSet.has('attendance_rate')) {
    metricData.attendanceRate = {
      student: overallAttendanceRate,
      teamAverage: teamAttendanceRate,
      systemAverage: systemAttendanceRate,
      totalAttendanceRecords: studentAttendance.length,
    };
  }
  if (selectedMetricSet.has('daily_lesson_average')) {
    metricData.dailyLessonAverage = dailyLessons.map((item) => ({
      date: item.date,
      dayAverageGrade: item.dayAverageGrade,
      lessonCount: item.lessonCount,
      scheduledLessonCount: item.scheduledLessonCount,
      gradedLessonCount: item.gradedLessonCount,
    }));
  }
  if (selectedMetricSet.has('overall_lesson_average')) {
    metricData.overallLessonAverage = {
      student: overallAverage,
      teamAverage: teamAverageGrade,
      systemAverage: systemAverageGrade,
      totalGradeRecords: studentGrades.length,
    };
  }
  if (selectedMetricSet.has('subject_breakdown')) {
    metricData.subjectBreakdown = subjectBreakdown;
  }

  const recommendations: string[] = [];
  if (overallAttendanceRate !== null && teamAttendanceRate !== null && overallAttendanceRate < teamAttendanceRate) {
    recommendations.push('Kursantın davamiyyəti taqımın ortalamasından aşağıdır; qısa müddətli nəzarət planı qurmaq məsləhətdir.');
  }
  if (overallAverage !== null && teamAverageGrade !== null && overallAverage < teamAverageGrade) {
    recommendations.push('Ümumi orta qiymət taqımın ortalamasından aşağıdır; zəif fənlər üzrə məqsədli təkrar planı lazımdır.');
  }
  if (subjectBreakdown.length > 0 && subjectBreakdown.at(-1) && subjectBreakdown[0].averageGrade - subjectBreakdown.at(-1)!.averageGrade >= 2) {
    recommendations.push('Fənlər arasında nəticə fərqi böyükdür; aşağı nəticəli fənlərə yönəlmiş dəstək proqramı qurulmalıdır.');
  }
  if (recommendations.length === 0) {
    recommendations.push('Göstəricilər sabitdir; cari nəzarət və dövri yoxlama ilə davam etmək olar.');
  }

  const reportText = [
    `${selectedStudent.surname || ''} ${selectedStudent.name || ''} kursantı üzrə AI analitik hesabat.`,
    `${ordinal(payload.course)} kurs, ${ordinal(payload.team)} taqım.`,
    overallAttendanceRate !== null ? `Davamiyyət faizi: ${overallAttendanceRate}%.` : 'Davamiyyət qeydləri hələ yoxdur.',
    overallAverage !== null ? `Ümumi orta qiymət: ${overallAverage}.` : 'Qiymət qeydləri hələ yoxdur.',
    `Tövsiyə: ${recommendations[0]}`,
  ].join(' ');

  return {
    generatedAt: new Date().toISOString(),
    source: 'backend-system-analysis',
    filters: {
      course: payload.course,
      team: payload.team,
      studentId: payload.studentId,
      requestedMetrics: payload.requestedMetrics,
      dateFrom: payload.dateFrom || null,
      dateTo: payload.dateTo || null,
    },
    student: {
      id: Number(selectedStudent.id),
      name: String(selectedStudent.name || ''),
      surname: String(selectedStudent.surname || ''),
      fullName: `${String(selectedStudent.surname || '').trim()} ${String(selectedStudent.name || '').trim()}`.trim(),
      studentNumber: String(selectedStudent.studentNumber || ''),
      course: Number(selectedStudent.course),
      team: Number(selectedStudent.team),
      kafedra: String(selectedStudent.kafedra || ''),
    },
    summary: {
      overallAverage,
      overallAttendanceRate,
      teamAverageGrade,
      teamAttendanceRate,
      systemAverageGrade,
      systemAttendanceRate,
      gradeRecords: studentGrades.length,
      attendanceRecords: studentAttendance.length,
      scheduleEntriesForTeam: scheduledLessons.length,
    },
    metricData,
    recommendations,
    reportText,
  };
}

export function getAIReportPipeline(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const latestSnapshot = toArray<AnyRecord>(db.aiReports).at(0);
    const normalizedReport = latestSnapshot?.normalizedReport || null;

    res.json({
      latestSnapshotId: latestSnapshot?.id || null,
      latestSnapshot: summarizeAISnapshot(latestSnapshot),
      report: latestSnapshot?.report || null,
      normalizedReport,
      geminiPackage: normalizedReport ? buildGeminiPackage(normalizedReport) : null,
    });
  } catch (error) {
    console.error('Get AI report pipeline error:', error);
    res.status(500).json({ error: 'AI hesabat məlumatları yüklənərkən xəta baş verdi' });
  }
}

export function getAIStudentOptions(req: Request, res: Response) {
  try {
    res.json(buildStudentOptionsSnapshot(req));
  } catch (error) {
    console.error('Get AI student options error:', error);
    res.status(500).json({ error: 'AI hesabatı üçün kursant siyahısı yüklənərkən xəta baş verdi' });
  }
}

export async function generateAIStudentReport(req: Request, res: Response) {
  try {
    const course = toNumber(req.body?.course);
    const team = toNumber(req.body?.team);
    const studentId = toNumber(req.body?.studentId);
    const requestedMetrics = sanitizeRequestedMetrics(req.body?.requestedMetrics);
    const dateRange = parseDateRange(req.body?.dateFrom, req.body?.dateTo);

    if (!course || !team || !studentId) {
      return res.status(400).json({ error: 'Kurs, taqım və kursant seçilməlidir' });
    }
    if ('error' in dateRange) {
      return res.status(400).json({ error: dateRange.error });
    }

    const report = generateStudentAnalysisReport({
      course,
      team,
      studentId,
      requestedMetrics,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      req,
    });

    if ('error' in report) {
      return res.status(400).json(report);
    }

    const snapshot = buildAIStorageSnapshot({
      source: 'backend-student-analysis',
      reportType: 'Kursant üzrə süni intellekt hesabatı',
      filters: {
        course,
        team,
        studentId,
        requestedMetrics,
        dateFrom: dateRange.dateFrom,
        dateTo: dateRange.dateTo,
      },
      report,
      createdById: req.teacher?.id,
      createdByUsername: req.teacher?.username,
    });

    await updateDatabase((db) => {
      db.aiReports = Array.isArray(db.aiReports) ? db.aiReports : [];
      db.aiReports.unshift(snapshot);
      db.aiReports = db.aiReports.slice(0, 20);
    });

    res.json({
      ...report,
      snapshotId: snapshot.id,
    });
  } catch (error) {
    console.error('Generate AI student report error:', error);
    res.status(500).json({ error: 'Kursant üzrə AI hesabatı hazırlanarkən xəta baş verdi' });
  }
}

export async function ingestAIReport(req: Request, res: Response) {
  try {
    const incomingReport = req.body?.report;
    if (!incomingReport || typeof incomingReport !== 'object' || Array.isArray(incomingReport)) {
      return res.status(400).json({ error: 'Hesabat obyekti (report) tələb olunur' });
    }

    const validationError = validateIncomingAIReport(incomingReport as AnyRecord);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const timestamp = new Date().toISOString();
    const generatedReport = (incomingReport as AnyRecord).generatedReport && typeof (incomingReport as AnyRecord).generatedReport === 'object'
      ? (incomingReport as AnyRecord).generatedReport as AnyRecord
      : incomingReport as AnyRecord;
    const source = typeof req.body?.source === 'string' ? req.body.source : 'frontend-admin-panel';
    const reportType = typeof (incomingReport as AnyRecord).reportType === 'string'
      ? String((incomingReport as AnyRecord).reportType)
      : 'İdxal edilmiş süni intellekt hesabatı';
    const filters = (incomingReport as AnyRecord).filters && typeof (incomingReport as AnyRecord).filters === 'object'
      ? (incomingReport as AnyRecord).filters as AnyRecord
      : null;
    const snapshot = {
      id: randomUUID(),
      source,
      reportType,
      createdAt: timestamp,
      updatedAt: timestamp,
      createdById: req.teacher?.id || null,
      createdByUsername: req.teacher?.username || null,
      filters,
      report: {
        source,
        reportType,
        generatedAt: timestamp,
        generatedReport,
        filters,
        createdById: req.teacher?.id || null,
        createdByUsername: req.teacher?.username || null,
      },
      normalizedReport: normalizeReport({
        ...(incomingReport as AnyRecord),
        source,
        generatedReport,
        filters,
        reportMeta: {
          title: reportType,
          generatedAt: timestamp,
        },
      }),
    };

    await updateDatabase((db) => {
      db.aiReports = Array.isArray(db.aiReports) ? db.aiReports : [];
      db.aiReports.unshift(snapshot);
      db.aiReports = db.aiReports.slice(0, 10);
    });

    res.status(201).json({
      snapshotId: snapshot.id,
      normalizedReport: snapshot.normalizedReport,
      geminiPackage: buildGeminiPackage(snapshot.normalizedReport),
    });
  } catch (error) {
    console.error('Ingest AI report error:', error);
    res.status(500).json({ error: 'AI hesabatı qəbul edilərkən xəta baş verdi' });
  }
}

export function getLatestGeminiPackage(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const latestSnapshot = toArray<AnyRecord>(db.aiReports).at(0);
    if (!latestSnapshot?.normalizedReport) {
      return res.status(404).json({ error: 'AI hesabatının surəti tapılmadı' });
    }

    res.json(buildGeminiPackage(latestSnapshot.normalizedReport));
  } catch (error) {
    console.error('Get Gemini package error:', error);
    res.status(500).json({ error: 'Gemini üçün məlumat paketi hazırlanarkən xəta baş verdi' });
  }
}
