import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { requireAdmin, requireDataCategory, requireRight } from '../middleware/accessControl.js';
import {
  generateAIStudentReport,
  getAIReportPipeline,
  getAIStudentOptions,
  getLatestGeminiPackage,
  ingestAIReport,
} from '../services/ai.js';

const router = Router();

router.use(authMiddleware, requireDataCategory('ANALYTICS_REPORTS'));
router.get('/pipeline', requireAdmin, requireRight('reports'), getAIReportPipeline);
router.get('/gemini-package', requireAdmin, requireRight('reports'), getLatestGeminiPackage);
router.get('/student-options', requireRight('reports'), getAIStudentOptions);
router.post('/student-report', requireRight('reports'), generateAIStudentReport);
router.post('/ingest', requireAdmin, requireRight('reports'), ingestAIReport);

export default router;
