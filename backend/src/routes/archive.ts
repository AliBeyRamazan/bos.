import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import {
  getDeletedArchiveEntry,
  listDeletedArchive,
  restoreDeletedArchiveEntry,
} from '../services/deletedArchive.js';
import {
  validateRequestParams,
  validateRequestQuery,
  deletedArchiveQuerySchema,
  uuidParamSchema,
} from '../middleware/validation.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';

const router = Router();

router.use(authMiddleware, requireDataCategory('ARCHIVE'));
// Deleted cadets, teams, subjects and kafedras with their grades and attendance.
router.get('/deleted', requireRight('archive'), validateRequestQuery(deletedArchiveQuerySchema), listDeletedArchive);
router.get('/deleted/:id', requireRight('archive'), validateRequestParams(uuidParamSchema), getDeletedArchiveEntry);
router.post('/deleted/:id/restore', requireRight('archive', 'edit'), validateRequestParams(uuidParamSchema), restoreDeletedArchiveEntry);

export default router;
