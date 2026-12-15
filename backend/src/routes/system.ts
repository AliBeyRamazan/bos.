import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { validateRequestBody, validateRequestParams, entityIdParamSchema } from '../middleware/validation.js';
import {
  backupNow,
  clearCaches,
  exportConfiguration,
  getSystemInfo,
  importConfiguration,
  setSystemAdmin,
  updateTechnicalSettings,
  getPersonnel,
  updatePersonnel,
  endAllSessions,
  listSystemAdmins,
} from '../services/systemService.js';
import { getServerInfo } from '../services/serverInfo.js';
import { requireDataCategory } from '../middleware/accessControl.js';
import { SYSADMIN_ROLE_TOKEN_IDS } from '../security/accessControl.js';

// The technical panel: technical administrators only (security/accessControl.ts).
const router = Router();

router.use(authMiddleware, requireDataCategory('SYSTEM_CONFIG', { allowedRoles: SYSADMIN_ROLE_TOKEN_IDS }));
router.put('/settings', validateRequestBody({ settings: { type: 'object', required: true } }), updateTechnicalSettings);
router.get('/info', getSystemInfo);
router.get('/server-info', getServerInfo);
router.get('/personnel', getPersonnel);
router.put('/personnel', validateRequestBody({ ranks: { type: 'array', required: true }, positions: { type: 'array', required: true } }), updatePersonnel);
router.post('/sessions/end-all', endAllSessions);
router.post('/backup', backupNow);
router.post('/cache/clear', clearCaches);
router.get('/export', exportConfiguration);
router.post('/import', validateRequestBody({ config: { type: 'object', required: true } }), importConfiguration);
router.get('/admins', listSystemAdmins);
router.put('/admins/:id', validateRequestParams(entityIdParamSchema), validateRequestBody({ systemAdmin: { type: 'boolean', required: true } }), setSystemAdmin);

export default router;
