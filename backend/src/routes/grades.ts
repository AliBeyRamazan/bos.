import { Router } from 'express';
import {
  listGrades,
  createGrade,
  updateGrade,
  deleteGrade,
} from '../services/grades.js';
import { authMiddleware } from '../middleware/auth.js';
import {
  validateRequestBody,
  validateRequestQuery,
  validateRequestParams,
  gradeCreateSchema,
  gradeUpdateSchema,
  gradesListQuerySchema,
  uuidParamSchema,
} from '../middleware/validation.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';

const router = Router();

router.use(authMiddleware, requireDataCategory('GRADES'));
router.get('/', requireRight(['journal', 'journals']), validateRequestQuery(gradesListQuerySchema), listGrades);
router.post('/', requireRight('journal', 'edit'), validateRequestBody(gradeCreateSchema), createGrade);
router.put('/:id', requireRight('journal', 'edit'), validateRequestParams(uuidParamSchema), validateRequestBody(gradeUpdateSchema), updateGrade);
router.delete('/:id', requireRight('journal', 'edit'), validateRequestParams(uuidParamSchema), deleteGrade);

export default router;
