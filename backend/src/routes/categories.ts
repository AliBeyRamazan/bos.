// Dedicated, strictly category-separated v1 API endpoints (/api/v1/categories/<slug>).
// Every data category enforces Role Token IDs, section rights, unified database logging,
// and delegates category selection, allow-list redaction, scoping, Kafedra IDOR guard,
// and pagination to the deep Data Projection seam.
import { Router, type Request, type Response } from 'express';
import { authMiddleware, authMiddlewareAllowMaintenance, optionalAuthMiddleware } from '../middleware/auth.js';
import {
  requireAdminOrInspector,
  requireDataCategory,
  requireRight,
  resolveRequestAccess,
} from '../middleware/accessControl.js';
import { loginLimiter, sessionRotateLimiter } from '../middleware/rateLimiter.js';
import {
  attendanceListQuerySchema,
  auditQuerySchema,
  deletedArchiveQuerySchema,
  gradesListQuerySchema,
  journalLessonSchema,
  loginSchema,
  scheduleListQuerySchema,
  statisticsQuerySchema,
  studentIdParamSchema,
  studentSearchQuerySchema,
  studentsListQuerySchema,
  validateRequestBody,
  validateRequestParams,
  validateRequestQuery,
} from '../middleware/validation.js';
import {
  getProfile,
  getSessionStatus,
  login,
  logout,
  rotateSession,
} from '../services/auth.js';
import { listArchivedStudents, listStudentNotes } from '../services/students.js';
import { listGrades } from '../services/grades.js';
import { listAttendance } from '../services/attendance.js';
import { listSchedule } from '../services/schedule.js';
import { listRequests } from '../services/requests.js';
import { getStatistics } from '../services/statistics.js';
import { saveLessonJournal } from '../services/journalSave.js';
import { getExamConfigs, getExamScoreboard } from '../services/exams.js';
import { listClubs } from '../services/clubs.js';
import { listDeletedArchive } from '../services/deletedArchive.js';
import { getLeadershipOverview } from '../services/overview.js';
import { listAuditLog } from '../services/auditLog.js';
import { getAlerts } from '../services/alerts.js';
import { getSystemInfo } from '../services/systemService.js';
import { getDatabase } from '../database/init.js';
import {
  isSecurityAuditEventType,
  listApiRequestLogs,
  listSecurityAuditEvents,
} from '../database/repositories/index.js';
import {
  DATA_CATEGORY_IDS,
  DATA_CLASSIFICATION,
  isDataCategoryId,
} from '../security/dataClassification.js';
import {
  projectAccounts,
  projectCatalog,
  projectPublicMeta,
} from '../security/dataProjection.js';
import {
  projectCadets,
  projectCadetsFamily,
} from '../services/cadetProjection.js';
import {
  approveDepartmentJournal,
  projectDepartmentJournal,
} from '../services/departmentJournal.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_V1_PAGE_SIZE,
  applyPaginationHeaders,
  resolvePaginationParams,
} from '../utils/pagination.js';
import {
  ADMIN_ROLE_TOKEN_IDS,
  DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS,
  SYSADMIN_ROLE_TOKEN_IDS,
  isRoleTokenId,
} from '../security/roleTokens.js';

const router = Router();

// 1. PUBLIC_META
router.get('/public-meta', optionalAuthMiddleware, requireDataCategory('PUBLIC_META'), (req: Request, res: Response) => {
  res.json(projectPublicMeta(getDatabase(), Boolean(req.teacher?.id)));
});

// 2. AUTH_SESSIONS
router.post('/auth-sessions/login', requireDataCategory('AUTH_SESSIONS'), loginLimiter, validateRequestBody(loginSchema), login);
router.post('/auth-sessions/logout', requireDataCategory('AUTH_SESSIONS'), authMiddlewareAllowMaintenance, logout);
router.get('/auth-sessions/me', requireDataCategory('AUTH_SESSIONS'), authMiddleware, getProfile);
router.get('/auth-sessions/session', requireDataCategory('AUTH_SESSIONS'), authMiddleware, getSessionStatus);
router.post('/auth-sessions/rotate', requireDataCategory('AUTH_SESSIONS'), sessionRotateLimiter, authMiddleware, rotateSession);

// 3. ACCOUNTS (sanitized staff accounts only; never passwords or hashes; bounded pagination)
router.get(
  '/accounts',
  authMiddleware,
  requireDataCategory('ACCOUNTS'),
  requireRight(['management.overview', 'management.accounts']),
  (req: Request, res: Response) => {
    const projected = projectAccounts(getDatabase(), req.query as Record<string, unknown>);
    applyPaginationHeaders(res, projected.pagination);
    res.json(projected);
  }
);

// 4. CATALOG (kafedras, subjects, rooms, calendarEvents; allow-list redacted)
router.get('/catalog', authMiddleware, requireDataCategory('CATALOG'), (_req: Request, res: Response) => {
  res.json(projectCatalog(getDatabase()));
});

// 6. SCHEDULE
router.get('/schedule', authMiddleware, requireDataCategory('SCHEDULE'), validateRequestQuery(scheduleListQuerySchema), listSchedule);

// 7. CADETS_CORE (allow-list only — strictly strips nested student.family & flat family keys)
router.get(
  '/cadets',
  authMiddleware,
  requireDataCategory('CADETS_CORE'),
  requireRight(['journal', 'journals', 'management.students']),
  validateRequestQuery(studentsListQuerySchema),
  (req: Request, res: Response) => {
    const { db, principal: viewer } = resolveRequestAccess(req);
    const paged = projectCadets(db, viewer, {
      course: req.query.course,
      team: req.query.team,
      query: req.query as Record<string, unknown>,
      includeFamilyForManagers: false,
      enforceDefaultPagination: true,
      defaultLimit: DEFAULT_PAGE_SIZE,
      maxLimit: MAX_V1_PAGE_SIZE,
    });
    applyPaginationHeaders(res, paged.pagination);
    res.json(paged.records);
  }
);

// 8. CADETS_SENSITIVE_PII (course-scoped canonical family details & cadet notes; managers only; bounded pagination)
router.get(
  '/cadets-family',
  authMiddleware,
  requireDataCategory('CADETS_SENSITIVE_PII'),
  requireRight(['student-search', 'management.students']),
  (req: Request, res: Response) => {
    const { db, principal: viewer } = resolveRequestAccess(req);
    const projected = projectCadetsFamily(db, viewer, req.query as Record<string, unknown>);
    applyPaginationHeaders(res, projected.pagination);
    res.json(projected);
  }
);
router.get('/cadets-family/:id/notes', authMiddleware, requireDataCategory('CADETS_SENSITIVE_PII'), requireRight(['student-search', 'management.students']), validateRequestParams(studentIdParamSchema), listStudentNotes);

// 9. GRADES
router.get('/grades', authMiddleware, requireDataCategory('GRADES'), requireRight(['journal', 'journals']), validateRequestQuery(gradesListQuerySchema), listGrades);

// 10. ATTENDANCE
router.get('/attendance', authMiddleware, requireDataCategory('ATTENDANCE'), requireRight(['journal', 'journals']), validateRequestQuery(attendanceListQuerySchema), listAttendance);

// 11. JOURNAL (lesson save + senior_teacher/director kafedra-scoped oversight & approval)
router.post('/journal/lesson', authMiddleware, requireDataCategory('JOURNAL'), requireRight('journal', 'edit'), validateRequestBody(journalLessonSchema), saveLessonJournal);

router.get(
  '/journal/department',
  authMiddleware,
  requireDataCategory('JOURNAL', { allowedRoles: DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS }),
  (req: Request, res: Response) => {
    const projected = projectDepartmentJournal(getDatabase(), req.principal ?? req.teacher, req.query as Record<string, unknown>);
    if (!projected.ok) {
      return res.status(projected.status).json({ error: projected.error });
    }
    applyPaginationHeaders(res, projected.pagination);
    res.json({
      categoryId: projected.categoryId,
      department: projected.department,
      subjects: projected.subjects,
      grades: projected.grades,
      attendance: projected.attendance,
      pagination: projected.pagination,
    });
  }
);

router.post(
  '/journal/department/approve',
  authMiddleware,
  requireDataCategory('JOURNAL', { allowedRoles: DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS }),
  validateRequestBody({
    subject: { type: 'string', required: true, min: 1, max: 200 },
    date: { type: 'string', required: true, calendarDay: true, nullable: false },
    course: { type: 'number', integer: true, required: true, min: 1, max: 10 },
    team: { type: 'number', integer: true, required: true, min: 1, max: 100 },
    note: { type: 'string', required: false, max: 500 },
  }),
  approveDepartmentJournal
);

// 12. EXAMS
router.get('/exams/configs', authMiddleware, requireDataCategory('EXAMS'), requireAdminOrInspector, requireRight('exams'), getExamConfigs);
router.get('/exams/scoreboard', authMiddleware, requireDataCategory('EXAMS'), requireAdminOrInspector, requireRight('exams'), validateRequestQuery(statisticsQuerySchema), (req, res) => getExamScoreboard(req, res));
router.get('/exams/teacher-scoreboard', authMiddleware, requireDataCategory('EXAMS'), requireRight(['journal', 'admission']), validateRequestQuery(statisticsQuerySchema), (req, res) => getExamScoreboard(req, res, true));

// 13. CLUBS
router.get('/clubs', authMiddleware, requireDataCategory('CLUBS'), requireRight('clubs'), listClubs);

// 14. REQUESTS
router.get('/requests', authMiddleware, requireDataCategory('REQUESTS'), requireRight(['requests', 'my-requests', 'journal']), listRequests);

// 15. ARCHIVE
router.get('/archive/deleted', authMiddleware, requireDataCategory('ARCHIVE'), requireRight('archive'), validateRequestQuery(deletedArchiveQuerySchema), listDeletedArchive);
router.get('/archive/students', authMiddleware, requireDataCategory('ARCHIVE'), requireRight('archive'), validateRequestQuery(studentSearchQuerySchema), listArchivedStudents);

// 16. ANALYTICS_REPORTS
router.get('/analytics/overview', authMiddleware, requireDataCategory('ANALYTICS_REPORTS'), requireRight(['dashboard', 'courses', 'reports']), getLeadershipOverview);
router.get('/analytics/statistics', authMiddleware, requireDataCategory('ANALYTICS_REPORTS'), requireRight('reports'), validateRequestQuery(statisticsQuerySchema), getStatistics);

// 17. AUDIT_AND_MONITORING (including unified PostgreSQL `api_request_logs` query endpoint)
router.get('/audit/changes', authMiddleware, requireDataCategory('AUDIT_AND_MONITORING', { allowedRoles: ADMIN_ROLE_TOKEN_IDS }), requireRight(['audit', 'management.accounts']), validateRequestQuery(auditQuerySchema), listAuditLog);
router.get(
  '/audit/api-requests',
  authMiddleware,
  requireDataCategory('AUDIT_AND_MONITORING', { allowedRoles: ADMIN_ROLE_TOKEN_IDS }),
  requireRight(['audit', 'management.accounts']),
  async (req: Request, res: Response) => {
    const query = req.query as Record<string, string | undefined>;
    const category = query.category && isDataCategoryId(query.category) ? query.category : undefined;
    const roleTokenId = query.roleTokenId && isRoleTokenId(query.roleTokenId) ? query.roleTokenId : undefined;
    const actorId = query.actorId ? String(query.actorId).trim() : undefined;
    const { page, limit, offset } = resolvePaginationParams(query, { defaultLimit: DEFAULT_PAGE_SIZE, maxLimit: MAX_V1_PAGE_SIZE });
    const { items: entries, total } = await listApiRequestLogs({ category, roleTokenId, actorId, limit, offset });
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const pagination = { page, limit, total, totalPages };
    applyPaginationHeaders(res, pagination);
    res.json({
      categoryId: 'AUDIT_AND_MONITORING',
      count: entries.length,
      entries,
      pagination,
    });
  }
);
router.get('/audit/alerts', authMiddleware, requireDataCategory('AUDIT_AND_MONITORING'), requireRight(['dashboard', 'courses', 'alerts', 'journal']), getAlerts);
router.get(
  '/audit/security-events',
  authMiddleware,
  requireDataCategory('AUDIT_AND_MONITORING', { allowedRoles: ADMIN_ROLE_TOKEN_IDS }),
  requireRight(['audit', 'management.accounts']),
  async (req: Request, res: Response) => {
    const query = req.query as Record<string, string | undefined>;
    const eventType = query.eventType && isSecurityAuditEventType(query.eventType) ? query.eventType : undefined;
    const dataCategory = query.category && isDataCategoryId(query.category) ? query.category : undefined;
    const actorId = query.actorId ? String(query.actorId).trim() : undefined;
    const { page, limit, offset } = resolvePaginationParams(query, { defaultLimit: DEFAULT_PAGE_SIZE, maxLimit: MAX_V1_PAGE_SIZE });
    const { items: events, total } = await listSecurityAuditEvents({ eventType, actorId, dataCategory, limit, offset });
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const pagination = { page, limit, total, totalPages };
    applyPaginationHeaders(res, pagination);
    res.json({
      categoryId: 'AUDIT_AND_MONITORING',
      count: events.length,
      events,
      pagination,
    });
  }
);

// 18. SYSTEM_CONFIG
router.get('/system/info', authMiddleware, requireDataCategory('SYSTEM_CONFIG', { allowedRoles: SYSADMIN_ROLE_TOKEN_IDS }), getSystemInfo);
router.get('/system/classification', authMiddleware, requireDataCategory('SYSTEM_CONFIG', { allowedRoles: ADMIN_ROLE_TOKEN_IDS }), (_req: Request, res: Response) => {
  res.json({
    categoryId: 'SYSTEM_CONFIG',
    totalCategories: DATA_CATEGORY_IDS.length,
    categories: DATA_CATEGORY_IDS.map((id) => DATA_CLASSIFICATION[id]),
  });
});

export default router;
