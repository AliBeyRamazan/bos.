import { Router } from 'express';
import {
  getAdmissionAlerts,
  getExamOverview,
  getExamConfigs,
  getExamOptions,
  getExamScoreboard,
  saveExamResults,
  updateExamConfig,
} from '../services/exams.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireAdmin, requireAdminOrInspector, requireDataCategory, requireRight } from '../middleware/accessControl.js';
import { validateRequestQuery, statisticsQuerySchema, examOverviewQuerySchema } from '../middleware/validation.js';

import { cacheReport } from '../middleware/responseCache.js';
import { getExamCommission, saveExamCommission } from '../services/referenceData.js';
const router = Router();

router.use(authMiddleware, requireDataCategory('EXAMS'));
// Inspectors see and enter the results of their own courses; the handlers check the team.
router.get('/options', requireAdminOrInspector, requireRight(['teachers', 'grades', 'attendance', 'free-work', 'exams', 'weekly', 'alerts']), cacheReport, getExamOptions);
router.get('/configs', requireAdminOrInspector, requireRight('exams'), getExamConfigs);
router.put('/configs/:subjectId', requireAdmin, requireRight('exams', 'edit'), updateExamConfig);
router.get('/scoreboard', requireAdminOrInspector, requireRight('exams'), validateRequestQuery(statisticsQuerySchema), (req, res) => getExamScoreboard(req, res));
router.get('/teacher-scoreboard', requireRight(['journal', 'admission']), validateRequestQuery(statisticsQuerySchema), (req, res) => getExamScoreboard(req, res, true));
router.get('/overview', requireAdminOrInspector, requireRight('exams'), cacheReport, validateRequestQuery(examOverviewQuerySchema), getExamOverview);
router.get('/admission-alerts', requireAdminOrInspector, requireRight(['dashboard', 'alerts', 'reports', 'exams']), cacheReport, validateRequestQuery(statisticsQuerySchema), getAdmissionAlerts);
router.put('/results', requireAdminOrInspector, requireRight('exams', 'edit'), saveExamResults);
router.get('/commission', requireAdminOrInspector, requireRight('exams'), getExamCommission);
router.put('/commission', requireAdminOrInspector, requireRight('exams', 'edit'), saveExamCommission);

export default router;
