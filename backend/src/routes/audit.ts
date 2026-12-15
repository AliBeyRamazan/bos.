import { Router } from 'express';
import { validateRequestQuery, auditQuerySchema } from '../middleware/validation.js';
import { listAuditLog } from '../services/auditLog.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';
import { ADMIN_ROLE_TOKEN_IDS } from '../security/accessControl.js';

const router = Router();

// Leadership only: inspectors and teachers do not see who changed what.
router.get('/', authMiddleware, requireDataCategory('AUDIT_AND_MONITORING', { allowedRoles: ADMIN_ROLE_TOKEN_IDS }), requireRight(['audit', 'management.accounts']), validateRequestQuery(auditQuerySchema), listAuditLog);

export default router;
