import { Request, Response } from 'express';
import { getAccessContext } from '../middleware/accessControl.js';
import { paginate } from '../utils/pagination.js';
import { canViewGrade, list, record, remove, update } from './journal.js';

export { canViewGrade };

export function listGrades(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { studentId, course, team, subject, date } = req.query;
    const grades = list(db, viewer, 'grades', { studentId, course, team, subject, date });
    res.json(paginate(req, res, grades));
  } catch (error) {
    console.error('Get grades error:', error);
    res.status(500).json({ error: 'Qiymətlər yüklənərkən xəta baş verdi' });
  }
}

export async function createGrade(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { studentId, grade, subject, date, note } = req.body;
    const outcome = await record(db, viewer, req.teacher, {
      kind: 'grade',
      studentId,
      grade,
      subject,
      date,
      note,
    });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.status(outcome.status).json(outcome.record);
  } catch (error) {
    console.error('Record grade error:', error);
    res.status(500).json({ error: 'Qiymət qeyd edilərkən xəta baş verdi' });
  }
}

export async function updateGrade(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { id } = req.params;
    const { grade, note } = req.body;
    const outcome = await update(db, viewer, req.teacher, {
      kind: 'grade',
      id,
      grade,
      note,
    });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.status(outcome.status).json(outcome.record);
  } catch (error) {
    console.error('Update grade error:', error);
    res.status(500).json({ error: 'Qiymət yenilənərkən xəta baş verdi' });
  }
}

export async function deleteGrade(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { id } = req.params;
    const outcome = await remove(db, viewer, req.teacher, { kind: 'grade', id });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete grade error:', error);
    res.status(500).json({ error: 'Qiymət silinərkən xəta baş verdi' });
  }
}
