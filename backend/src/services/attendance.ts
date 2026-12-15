import { Request, Response } from 'express';
import { getAccessContext } from '../middleware/accessControl.js';
import { paginate } from '../utils/pagination.js';
import { canViewAttendance, list, record, remove, update } from './journal.js';

export { canViewAttendance };

export function listAttendance(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { studentId, course, team, subject, date } = req.query;
    const attendance = list(db, viewer, 'attendance', { studentId, course, team, subject, date });
    res.json(paginate(req, res, attendance));
  } catch (error) {
    console.error('Get attendance error:', error);
    res.status(500).json({ error: 'Davamiyyət qeydləri yüklənərkən xəta baş verdi' });
  }
}

export async function createAttendance(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { studentId, status, subject, date, lessonType } = req.body;
    const outcome = await record(db, viewer, req.teacher, {
      kind: 'attendance',
      studentId,
      status,
      subject,
      date,
      lessonType,
    });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.status(outcome.status).json(outcome.record);
  } catch (error) {
    console.error('Record attendance error:', error);
    res.status(500).json({ error: 'Davamiyyət qeyd edilərkən xəta baş verdi' });
  }
}

export async function updateAttendance(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { id } = req.params;
    const { status, lessonType } = req.body;
    const outcome = await update(db, viewer, req.teacher, {
      kind: 'attendance',
      id,
      status,
      lessonType,
    });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.status(outcome.status).json(outcome.record);
  } catch (error) {
    console.error('Update attendance error:', error);
    res.status(500).json({ error: 'Davamiyyət qeydi yenilənərkən xəta baş verdi' });
  }
}

export async function deleteAttendance(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const { id } = req.params;
    const outcome = await remove(db, viewer, req.teacher, { kind: 'attendance', id });
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete attendance error:', error);
    res.status(500).json({ error: 'Davamiyyət qeydi silinərkən xəta baş verdi' });
  }
}
