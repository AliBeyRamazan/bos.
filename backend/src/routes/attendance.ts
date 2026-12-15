import { Router } from 'express';
import {
  listAttendance,
  createAttendance,
  updateAttendance,
  deleteAttendance,
} from '../services/attendance.js';
import { authMiddleware } from '../middleware/auth.js';
import {
  validateRequestBody,
  validateRequestQuery,
  validateRequestParams,
  attendanceCreateSchema,
  attendanceUpdateSchema,
  attendanceListQuerySchema,
  uuidParamSchema,
} from '../middleware/validation.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';

const router = Router();

router.use(authMiddleware, requireDataCategory('ATTENDANCE'));
router.get('/', requireRight(['journal', 'journals']), validateRequestQuery(attendanceListQuerySchema), listAttendance);
router.post('/', requireRight('journal', 'edit'), validateRequestBody(attendanceCreateSchema), createAttendance);
router.put('/:id', requireRight('journal', 'edit'), validateRequestParams(uuidParamSchema), validateRequestBody(attendanceUpdateSchema), updateAttendance);
router.delete('/:id', requireRight('journal', 'edit'), validateRequestParams(uuidParamSchema), deleteAttendance);

export default router;
