import { Router } from 'express';
import {
  getDashboardSummary,
  getStatistics,
  getGradeExtractStatistics,
  getAttendanceExtractStatistics,
  getFreeWorkOverviewStatistics,
  getTeacherActivityStatistics,
  getTeacherActivityRecords,
  getLessonOverviewStatistics,
  getLessonStatusStatistics,
  getGradeOverviewStatistics,
  getAttendanceOverviewStatistics,
  getFreeWorkSummaryStatistics,
  exportToPDF,
  exportToExcel,
  exportToCsv,
  exportTablePdf,
} from '../services/statistics.js';
import { getLeadershipOverview, getPlatoonOverview } from '../services/overview.js';
import { getCurriculumProgress, getTeacherPlan } from '../services/curriculum.js';
import { getWeeklyReport, getWeeklyReportDocx } from '../services/weeklyReport.js';
import { authMiddleware } from '../middleware/auth.js';
import { validateRequestQuery, statisticsQuerySchema, teacherActivityRecordsQuerySchema, lessonStatusQuerySchema, gradeOverviewQuerySchema, courseQuerySchema, teacherPlanQuerySchema, curriculumQuerySchema, weeklyReportQuerySchema } from '../middleware/validation.js';
import { cacheReport } from '../middleware/responseCache.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';

const router = Router();

router.use(authMiddleware, requireDataCategory('ANALYTICS_REPORTS'));

router.get('/dashboard-summary', requireRight('alerts'), cacheReport, getDashboardSummary);
router.get('/overview', requireRight(['dashboard', 'courses', 'reports']), cacheReport, getLeadershipOverview);
router.get('/overview/platoon', requireRight(['dashboard', 'courses']), cacheReport, getPlatoonOverview);
router.get('/', requireRight('reports'), validateRequestQuery(statisticsQuerySchema), getStatistics);
router.get('/grade-extract', requireRight('grades'), cacheReport, validateRequestQuery(statisticsQuerySchema), getGradeExtractStatistics);
router.get('/attendance-extract', requireRight('attendance'), cacheReport, validateRequestQuery(statisticsQuerySchema), getAttendanceExtractStatistics);
router.get('/free-work-overview', requireRight('free-work'), cacheReport, validateRequestQuery(statisticsQuerySchema), getFreeWorkOverviewStatistics);
router.get('/teacher-activity', requireRight('teachers'), cacheReport, validateRequestQuery(statisticsQuerySchema), getTeacherActivityStatistics);
router.get('/teacher-activity/records', requireRight('teachers'), validateRequestQuery(teacherActivityRecordsQuerySchema), getTeacherActivityRecords);
router.get('/lesson-overview', requireRight('journals'), cacheReport, getLessonOverviewStatistics);
router.get('/free-work-summary', requireRight('free-work'), cacheReport, validateRequestQuery(courseQuerySchema), getFreeWorkSummaryStatistics);
router.get('/attendance-overview', requireRight('attendance'), cacheReport, validateRequestQuery(gradeOverviewQuerySchema), getAttendanceOverviewStatistics);
router.get('/grade-overview', requireRight('grades'), cacheReport, validateRequestQuery(gradeOverviewQuerySchema), getGradeOverviewStatistics);
router.get('/teacher-plan', requireRight('teachers'), cacheReport, validateRequestQuery(teacherPlanQuerySchema), getTeacherPlan);
router.get('/curriculum', requireRight(['courses', 'reports']), cacheReport, validateRequestQuery(curriculumQuerySchema), getCurriculumProgress);
// The weekly report for the weekend leave: on screen and as the academy's Word document.
router.get('/weekly-report', requireRight(['weekly', 'reports']), cacheReport, validateRequestQuery(weeklyReportQuerySchema), getWeeklyReport);
router.get('/weekly-report/docx', requireRight('weekly'), cacheReport, validateRequestQuery(weeklyReportQuerySchema), getWeeklyReportDocx);
router.get('/lesson-status', requireRight('schedule'), cacheReport, validateRequestQuery(lessonStatusQuerySchema), getLessonStatusStatistics);
router.get('/export/pdf', requireRight('reports'), validateRequestQuery(statisticsQuerySchema), exportToPDF);
router.get('/export/csv', requireRight('reports'), validateRequestQuery(statisticsQuerySchema), exportToCsv);
router.get('/export/excel', requireRight('reports'), validateRequestQuery(statisticsQuerySchema), exportToExcel);
// One on-screen extract table as PDF; the body is validated and size-capped in the handler.
router.post('/export/table-pdf', exportTablePdf);

export default router;
