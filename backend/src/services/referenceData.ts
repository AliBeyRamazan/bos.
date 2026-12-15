// The academy's reference data that only a developer's script used to fill, now kept on the site:
// the academic calendar, the rooms of the timetable, the MTP hours of each subject, and the exam
// commission that signs a subject's record sheets.
//
// PUT /api/admin/calendar          { events }   the whole calendar (admins)
// PUT /api/admin/rooms             { rooms }    every room (admins)
// PUT /api/admin/subjects/:id/plan { plan }     a subject's MTP hours per course (admins)
// GET /api/exams/commission?subject=            a subject's commission (managers)
// PUT /api/exams/commission        { subject, chair, members, head } (managers)
import { Request, Response } from 'express';
import { getDatabase, updateDatabase } from '../database/init.js';
import { resolvePrincipal } from '../security/accessControl.js';
import { subjectKey } from '../utils/subjectKey.js';

type AnyRecord = Record<string, any>;

export const CALENDAR_KINDS = ['andicme_merasimi', 'ders_yoxdur', 'sehra_telimi', 'araliq_imtahani', 'diger'] as const;
export const ROOM_KINDS = ['lecture', 'seminar', 'xarici_dil', 'idman_zali', 'atis_tiri', 'diger'] as const;
const MAX_EVENTS = 1000;
const MAX_ROOMS = 1000;

export class InputError extends Error {}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isDay = (value: string) => DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const maxCourse = () => Number(getDatabase().courseLifecycle?.maxCourse) || 4;

function wholeNumber(value: unknown, min: number, max: number, label: string) {
  const parsed = Number(value ?? 0);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new InputError(`${label} ${min}–${max} arasında tam ədəd olmalıdır`);
  return parsed;
}

function checkEvent(raw: AnyRecord, index: number) {
  const where = `${index + 1}-ci tədbir`;
  const name = text(raw?.name, 160);
  const start = text(raw?.start, 10);
  const end = text(raw?.end, 10) || start;
  if (!name) throw new InputError(`${where}: adı yazılmayıb`);
  if (!isDay(start) || !isDay(end) || end < start) throw new InputError(`${where} (${name}): başlanğıc və son tarix düzgün olmalıdır`);
  const kind = CALENDAR_KINDS.includes(raw?.kind) ? raw.kind : 'diger';
  const courses = Array.isArray(raw?.courses) ? [...new Set(raw.courses.map(Number))].sort((a, b) => a - b) : [];
  if (courses.some((course) => !Number.isInteger(course) || course < 1 || course > maxCourse())) throw new InputError(`${where} (${name}): kurs 1–${maxCourse()} olmalıdır`);
  const event: AnyRecord = { start, end, name, courses, kind, blocksLessons: Boolean(raw?.blocksLessons) };
  // A midterm check keeps what the imported midterm timetable said about it.
  if (raw?.subject) event.subject = text(raw.subject, 200);
  if (raw?.sequence !== undefined && raw?.sequence !== null && raw?.sequence !== '') event.sequence = wholeNumber(raw.sequence, 1, 2, `${where}: aralıq yoxlamanın nömrəsi`);
  if (raw?.time) event.time = text(raw.time, 20);
  if (raw?.topics) event.topics = text(raw.topics, 300);
  return event;
}

function checkRoom(raw: AnyRecord, index: number) {
  const where = `${index + 1}-ci otaq`;
  const name = text(raw?.name, 40);
  if (!name) throw new InputError(`${where}: adı (cədvəldə yazıldığı kimi) yazılmayıb`);
  return {
    name,
    title: text(raw?.title, 120) || name,
    kind: ROOM_KINDS.includes(raw?.kind) ? raw.kind : 'diger',
    capacity: wholeNumber(raw?.capacity, 0, 2000, `${where} (${name}): yerlərin sayı`),
  };
}

const PLAN_PARTS = ['lecture', 'seminar', 'practice', 'kollokvium'] as const;

function checkPlan(raw: unknown) {
  if (!Array.isArray(raw)) throw new InputError('Plan siyahı olmalıdır');
  const plan = raw.map((item: AnyRecord) => {
    const course = wholeNumber(item?.course, 1, maxCourse(), 'Kurs');
    const parts = Object.fromEntries(PLAN_PARTS.map((part) => [part, wholeNumber(item?.[part], 0, 2000, `${course}-ci kurs: saat`)])) as Record<(typeof PLAN_PARTS)[number], number>;
    const sum = PLAN_PARTS.reduce((total, part) => total + parts[part], 0);
    // The total may hold hours of other kinds (an exam's consultation); never fewer than its parts.
    const total = item?.total === undefined || item?.total === '' || item?.total === null ? sum : wholeNumber(item.total, 0, 4000, `${course}-ci kurs: cəmi saat`);
    if (total < sum) throw new InputError(`${course}-ci kurs: cəmi saat (${total}) hissələrin cəmindən (${sum}) az ola bilməz`);
    return { course, total, ...parts };
  });
  if (new Set(plan.map((item) => item.course)).size !== plan.length) throw new InputError('Hər kurs planda bir dəfə olmalıdır');
  return plan.sort((left, right) => left.course - right.course);
}

const fail = (res: Response, error: unknown, fallback: string) => {
  if (error instanceof InputError) return res.status(400).json({ error: error.message });
  console.error(`${fallback}:`, error);
  return res.status(500).json({ error: fallback });
};

/** A calendar or a list of rooms as stored, checked; InputError says what is wrong. */
export function checkedCalendar(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > MAX_EVENTS) throw new InputError(`Təqvim ən çoxu ${MAX_EVENTS} tədbirdən ibarət siyahı olmalıdır`);
  return raw.map(checkEvent).sort((left, right) => left.start.localeCompare(right.start) || left.name.localeCompare(right.name, 'az'));
}

export function checkedRooms(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > MAX_ROOMS) throw new InputError(`Otaqlar ən çoxu ${MAX_ROOMS} sətirlik siyahı olmalıdır`);
  const rooms = raw.map(checkRoom);
  const names = rooms.map((room) => room.name.toLocaleLowerCase('az'));
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice) throw new InputError(`Otaq iki dəfə yazılıb: ${rooms[names.indexOf(twice)].name}`);
  return rooms.sort((left, right) => left.name.localeCompare(right.name, 'az', { numeric: true }));
}

export async function replaceCalendar(req: Request, res: Response) {
  try {
    const events = checkedCalendar(req.body?.events);
    await updateDatabase((db) => {
      db.calendarEvents = events;
    });
    res.json({ events });
  } catch (error) {
    fail(res, error, 'Akademik təqvim saxlanılmadı');
  }
}

export async function replaceRooms(req: Request, res: Response) {
  try {
    const rooms = checkedRooms(req.body?.rooms);
    await updateDatabase((db) => {
      db.rooms = rooms;
    });
    res.json({ rooms });
  } catch (error) {
    fail(res, error, 'Otaqlar saxlanılmadı');
  }
}

export async function updateSubjectPlan(req: Request, res: Response) {
  try {
    const plan = checkPlan(req.body?.plan);
    const id = String(req.params.id || '');
    if (!(getDatabase().subjects || []).some((subject: AnyRecord) => String(subject.id) === id)) return res.status(404).json({ error: 'Fənn tapılmadı' });
    await updateDatabase((db) => {
      const subject = (db.subjects || []).find((item: AnyRecord) => String(item.id) === id);
      if (subject) {
        subject.plan = plan;
        subject.updatedAt = new Date().toISOString();
      }
    });
    res.json({ plan });
  } catch (error) {
    fail(res, error, 'Fənnin planı saxlanılmadı');
  }
}

function requireManagerViewer(req: Request, res: Response) {
  const viewer = req.principal ?? resolvePrincipal(getDatabase(), req.teacher?.id);
  if (!viewer?.isManager) {
    res.status(403).json({ error: 'İmtahan komissiyası rəhbərlik və inspektorlar üçündür' });
    return false;
  }
  return true;
}

const commissionOf = (subject: string) => (getDatabase().examCommissions || []).find((item: AnyRecord) => subjectKey(item.subject) === subjectKey(subject)) || null;

export function getExamCommission(req: Request, res: Response) {
  if (!requireManagerViewer(req, res)) return;
  const subject = text(req.query.subject, 200);
  const stored = subject ? commissionOf(subject) : null;
  res.json({ commission: stored ? { chair: stored.chair, members: stored.members, head: stored.head } : null });
}

export async function saveExamCommission(req: Request, res: Response) {
  try {
    if (!requireManagerViewer(req, res)) return;
    const subject = text(req.body?.subject, 200);
    if (!subject) throw new InputError('Fənn göstərilməyib');
    const commission = {
      subject,
      chair: text(req.body?.chair, 160),
      members: (Array.isArray(req.body?.members) ? req.body.members : []).slice(0, 6).map((name: unknown) => text(name, 160)),
      head: text(req.body?.head, 160),
      updatedAt: new Date().toISOString(),
      updatedById: req.teacher?.id || null,
    };
    await updateDatabase((db) => {
      const kept = (db.examCommissions || []).filter((item: AnyRecord) => subjectKey(item.subject) !== subjectKey(subject));
      db.examCommissions = [...kept, commission];
    }, { journalUntouched: true });
    res.json({ commission: { chair: commission.chair, members: commission.members, head: commission.head } });
  } catch (error) {
    fail(res, error, 'İmtahan komissiyası saxlanılmadı');
  }
}
