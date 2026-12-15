import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { journalLessonSchema, validateRequestBody } from '../middleware/validation.js';
import { saveLessonJournal } from '../services/journalSave.js';
import { requireDataCategory, requireRight } from '../middleware/accessControl.js';

const router = Router();

// A whole lesson's journal at once (journalSave.ts).
router.post('/lesson', authMiddleware, requireDataCategory('JOURNAL'), requireRight('journal', 'edit'), validateRequestBody(journalLessonSchema), saveLessonJournal);

export default router;
