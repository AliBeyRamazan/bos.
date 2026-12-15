import { Request, Response } from 'express';
import { getAccessContext } from '../middleware/accessControl.js';
import { saveLesson } from './journal.js';

// POST /api/journal/lesson { subject, date, lessonKind, entries: [{ studentId, status, grade }] }
export async function saveLessonJournal(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const outcome = await saveLesson(db, viewer, req.teacher, {
      subject: req.body?.subject,
      date: req.body?.date,
      lessonKind: req.body?.lessonKind,
      entries: req.body?.entries,
    });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.json({
      saved: outcome.saved,
      unchanged: outcome.unchanged,
      lockedAt: outcome.lockedAt,
    });
  } catch (error) {
    console.error('Save lesson journal error:', error);
    res.status(500).json({ error: 'Jurnal yadda saxlanmadı' });
  }
}
