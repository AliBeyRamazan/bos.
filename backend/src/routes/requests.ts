import { Router } from 'express';
import {
  listRequests,
  createRequest,
  updateRequest,
  deleteRequest,
  getRequestSummary,
  listReplacementTeachers,
} from '../services/requests.js';
import { validateRequestBody, teacherRequestCreateSchema, teacherRequestUpdateSchema } from '../middleware/validation.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';

const router = Router();

router.use(authMiddleware, requireDataCategory('REQUESTS'));
router.get('/summary', requireRight(['requests', 'my-requests', 'journal']), getRequestSummary);
router.get('/replacement-teachers', requireRight('journal'), listReplacementTeachers);
router.get('/', requireRight(['requests', 'my-requests', 'journal']), listRequests);
router.post('/', requireRight(['journal', 'my-requests'], 'edit'), validateRequestBody(teacherRequestCreateSchema), createRequest);
router.put('/:id', requireRight(['requests', 'my-requests'], 'edit'), validateRequestBody(teacherRequestUpdateSchema), updateRequest);
router.delete('/:id', requireRight(['requests', 'my-requests'], 'edit'), deleteRequest);

export default router;
