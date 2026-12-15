import { Router } from 'express';
import { getAlerts, remindTeachers } from '../services/alerts.js';
import { requireAdminOrInspector, requireDataCategory, requireRight } from '../middleware/accessControl.js';
import { validateRequestBody } from '../middleware/validation.js';
import { authMiddleware } from '../middleware/auth.js';

import { cacheReport } from '../middleware/responseCache.js';
const router = Router();

router.use(authMiddleware, requireDataCategory('AUDIT_AND_MONITORING'));
// Every role gets its own scope: teachers their lessons, inspectors their courses, admins all.
router.get('/', requireRight(['dashboard', 'courses', 'alerts', 'journal']), cacheReport, getAlerts);
router.post('/remind', requireAdminOrInspector, requireRight(['alerts', 'teachers']), validateRequestBody({ lessonIds: { type: 'array', required: true } }), remindTeachers);

export default router;
