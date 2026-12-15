import { Router } from 'express';
import { authMiddleware, optionalAuthMiddleware } from '../middleware/auth.js';
import { auditLogger } from '../middleware/logging.js';
import { getMetrics, logClientEvent } from '../services/monitoring.js';
import { validateRequestBody, clientLogSchema } from '../middleware/validation.js';
import { requireDataCategory } from '../middleware/accessControl.js';
import { ADMIN_ROLE_TOKEN_IDS } from '../security/accessControl.js';

const router = Router();

router.get('/metrics', authMiddleware, requireDataCategory('AUDIT_AND_MONITORING', { allowedRoles: ADMIN_ROLE_TOKEN_IDS }), getMetrics);
router.post('/client', optionalAuthMiddleware, requireDataCategory('AUDIT_AND_MONITORING', { allowAnonymous: true }), auditLogger, validateRequestBody(clientLogSchema), logClientEvent);

export default router;
