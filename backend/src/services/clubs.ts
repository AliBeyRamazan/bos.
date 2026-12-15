// Clubs (dərnəklər) and extracurricular courses: what each one is for, who leads it, which courses
// may join, the entry conditions and the practical knowledge and skills its entry check looks at,
// and the cadets who are members. Leadership manages them; the records live in the app state.
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { getDatabase, updateDatabase } from '../database/init.js';
import type { AnyRecord, Database } from '../database/state.js';
import { ordinal } from './ordinals.js';
import { resolvePrincipal } from '../security/accessControl.js';
import { semesterFiguresByStudent } from './overview.js';

const MAX_LIST_ITEMS = 12;
const MAX_ITEM_LENGTH = 200;
const MAX_CAPACITY = 500;

type ClubInput = {
  name: string;
  description: string;
  leaderId: string | null;
  capacity: number;
  courses: number[];
  requirements: string[];
  skills: string[];
  meetingTime: string;
  active: boolean;
};

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const nameKey = (value: unknown) => clean(value).toLocaleLowerCase('az');

// The lines of a list field: trimmed, without empty or repeated lines.
function cleanList(value: unknown, label: string): { items: string[]; error?: string } {
  if (value === undefined || value === null) return { items: [] };
  if (!Array.isArray(value)) return { items: [], error: `${label} siyahı olmalıdır` };
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return { items: [], error: `${label} mətn olmalıdır` };
    const text = clean(item);
    if (!text) continue;
    if (text.length > MAX_ITEM_LENGTH) return { items: [], error: `${label}: hər sətir ən çoxu ${MAX_ITEM_LENGTH} simvol ola bilər` };
    if (!items.some((existing) => nameKey(existing) === nameKey(text))) items.push(text);
  }
  if (items.length > MAX_LIST_ITEMS) return { items: [], error: `${label}: ən çoxu ${MAX_LIST_ITEMS} sətir ola bilər` };
  return { items };
}

function readInput(db: Database, body: AnyRecord, clubId?: string): { input?: ClubInput; error?: string } {
  const name = clean(body.name);
  if (name.length < 2) return { error: 'Dərnəyin adı tələb olunur' };
  if ((db.clubs || []).some((club) => club.id !== clubId && nameKey(club.name) === nameKey(name))) {
    return { error: 'Bu adda dərnək artıq var' };
  }
  const capacity = Number(body.capacity);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
    return { error: `Yer sayı 1 ilə ${MAX_CAPACITY} arasında tam ədəd olmalıdır` };
  }
  const maxCourse = Number(db.courseLifecycle?.maxCourse) || 4;
  const coursesRaw = body.courses ?? [];
  if (!Array.isArray(coursesRaw)) return { error: 'Kurslar siyahı olmalıdır' };
  const courses = [...new Set(coursesRaw.map(Number))].sort((left, right) => left - right);
  if (courses.some((course) => !Number.isInteger(course) || course < 1 || course > maxCourse)) {
    return { error: `Kurslar 1 ilə ${maxCourse} arasında olmalıdır` };
  }
  const requirements = cleanList(body.requirements, 'Qəbul şərtləri');
  if (requirements.error) return { error: requirements.error };
  const skills = cleanList(body.skills, 'Yoxlanılan bilik və bacarıqlar');
  if (skills.error) return { error: skills.error };
  const leaderId = clean(body.leaderId) || null;
  if (leaderId && !db.teachers?.[leaderId]) return { error: 'Rəhbər müəllim tapılmadı' };
  return {
    input: {
      name,
      description: clean(body.description),
      leaderId,
      capacity,
      courses,
      requirements: requirements.items,
      skills: skills.items,
      meetingTime: clean(body.meetingTime),
      active: body.active === undefined ? true : Boolean(body.active),
    },
  };
}

type MemberView = {
  studentId: number;
  name: string;
  surname: string;
  course: number;
  team: number;
  studentNumber: string;
  joinedAt: string;
  entryScore: number | null;
};

function teacherName(db: Database, id: unknown) {
  const teacher = id ? db.teachers?.[String(id)] : undefined;
  return teacher ? [teacher.name, teacher.surname].filter(Boolean).join(' ') : '';
}

// A club as the screens read it: the leader's name and the members with their course and platoon.
// A member who left the active list (graduated or deleted) is not shown and frees the place.
function clubView(db: Database, club: AnyRecord, students: Map<number, AnyRecord>) {
  // The club's meetings, oldest first: a member's attendance counts those held since they joined.
  const sessions = (Array.isArray(club.sessions) ? club.sessions : [])
    .map((session: AnyRecord) => ({ id: String(session.id), date: String(session.date || ''), present: new Set((Array.isArray(session.present) ? session.present : []).map(Number)) }))
    .filter((session: { date: string }) => /^\d{4}-\d{2}-\d{2}$/.test(session.date))
    .sort((a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date));
  const members = (Array.isArray(club.members) ? club.members : [])
    .map((member: AnyRecord): MemberView | null => {
      const student = students.get(Number(member.studentId));
      if (!student) return null;
      return {
        studentId: Number(student.id),
        name: String(student.name || ''),
        surname: String(student.surname || ''),
        course: Number(student.course),
        team: Number(student.team),
        studentNumber: String(student.studentNumber || ''),
        joinedAt: String(member.joinedAt || ''),
        entryScore: typeof member.entryScore === 'number' ? member.entryScore : null,
        ...(() => {
          const since = String(member.joinedAt || '').slice(0, 10);
          const held = sessions.filter((session: { date: string }) => !since || session.date >= since);
          return { sessionsHeld: held.length, sessionsAttended: held.filter((session: { present: Set<number> }) => session.present.has(Number(student.id))).length };
        })(),
      };
    })
    .filter((member: MemberView | null): member is MemberView => member !== null);
  return {
    id: String(club.id),
    name: String(club.name || ''),
    description: String(club.description || ''),
    leaderId: club.leaderId ? String(club.leaderId) : null,
    leaderName: teacherName(db, club.leaderId),
    capacity: Number(club.capacity) || 0,
    courses: Array.isArray(club.courses) ? club.courses.map(Number) : [],
    requirements: Array.isArray(club.requirements) ? club.requirements.map(String) : [],
    skills: Array.isArray(club.skills) ? club.skills.map(String) : [],
    meetingTime: String(club.meetingTime || ''),
    active: club.active !== false,
    members,
    memberCount: members.length,
    sessions: sessions.map((session: { id: string; date: string; present: Set<number> }) => ({ id: session.id, date: session.date, present: [...session.present] })),
    createdAt: String(club.createdAt || ''),
    updatedAt: String(club.updatedAt || ''),
  };
}

function studentsById(db: Database) {
  return new Map((db.students || []).map((student: AnyRecord) => [Number(student.id), student]));
}

function viewOf(clubId: string) {
  const db = getDatabase();
  const club = (db.clubs || []).find((item) => String(item.id) === clubId);
  return club ? clubView(db, club, studentsById(db)) : null;
}

// POST /api/clubs/:id/sessions: a meeting and who was at it; a second note of the same day replaces it.
export async function saveClubSession(req: Request, res: Response) {
  try {
    const date = String(req.body?.date || '');
    const present = [...new Set((Array.isArray(req.body?.present) ? req.body.present : []).map(Number).filter((id: number) => Number.isInteger(id) && id > 0))];
    let found = false;
    await updateDatabase((state) => {
      const club = (state.clubs || []).find((item: AnyRecord) => String(item.id) === req.params.id);
      if (!club) return;
      found = true;
      const members = new Set((club.members || []).map((member: AnyRecord) => Number(member.studentId)));
      const session = { id: randomUUID(), date, present: present.filter((id) => members.has(id)) };
      club.sessions = [...(Array.isArray(club.sessions) ? club.sessions : []).filter((item: AnyRecord) => item.date !== date), session];
      club.updatedAt = new Date().toISOString();
    });
    if (!found) return res.status(404).json({ error: 'Dərnək tapılmadı' });
    res.json(viewOf(req.params.id));
  } catch (error) {
    console.error('Save club session error:', error);
    res.status(500).json({ error: 'Məşğələ yadda saxlanmadı' });
  }
}

// GET /api/clubs/:id/insights: the members' semester score, attendance and risk next to the cadets
// of the same courses, so leadership sees whether the club goes with good results.
export async function getClubInsights(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const club = (db.clubs || []).find((item: AnyRecord) => String(item.id) === req.params.id);
    if (!club) return res.status(404).json({ error: 'Dərnək tapılmadı' });
    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (!viewer) return res.status(403).json({ error: 'Müəllim tapılmadı' });
    const ids = new Set((club.members || []).map((member: AnyRecord) => Number(member.studentId)));
    const courses = new Set((Array.isArray(club.courses) ? club.courses : []).map(Number));
    // An empty list of courses means every course.
    const peers = (db.students || []).filter((student: AnyRecord) => !courses.size || courses.has(Number(student.course)));
    const figures = semesterFiguresByStudent(db, viewer, peers);
    const mean = (values: Array<number | null>) => {
      const list = values.filter((value): value is number => typeof value === 'number');
      return list.length ? Math.round((list.reduce((sum, value) => sum + value, 0) / list.length) * 10) / 10 : null;
    };
    const memberFigures = peers.filter((student: AnyRecord) => ids.has(Number(student.id))).map((student: AnyRecord) => ({ studentId: Number(student.id), ...figures.get(Number(student.id))! }));
    const others = peers.filter((student: AnyRecord) => !ids.has(Number(student.id))).map((student: AnyRecord) => figures.get(Number(student.id))!);
    res.json({
      members: memberFigures,
      summary: {
        members: { score: mean(memberFigures.map((item) => item.averageScore)), attendance: mean(memberFigures.map((item) => item.attendanceRate)), risk: memberFigures.filter((item) => item.riskReasons.length).length },
        peers: { score: mean(others.map((item) => item.averageScore)), attendance: mean(others.map((item) => item.attendanceRate)), count: others.length },
      },
    });
  } catch (error) {
    console.error('Club insights error:', error);
    res.status(500).json({ error: 'Üzvlərin göstəriciləri hesablanmadı' });
  }
}

export async function listClubs(_req: Request, res: Response) {
  const db = getDatabase();
  const students = studentsById(db);
  // Active clubs first, then by name.
  const clubs = (db.clubs || [])
    .map((club) => clubView(db, club, students))
    .sort((left, right) => Number(right.active) - Number(left.active) || left.name.localeCompare(right.name, 'az'));
  res.json(clubs);
}

export async function createClub(req: Request, res: Response) {
  try {
    const { input, error } = readInput(getDatabase(), req.body || {});
    if (!input) return res.status(400).json({ error });
    const now = new Date().toISOString();
    const club = { id: randomUUID(), ...input, members: [], createdAt: now, updatedAt: now, createdById: req.teacher?.id || null };
    await updateDatabase((db) => {
      if (!Array.isArray(db.clubs)) db.clubs = [];
      db.clubs.push(club);
    });
    res.status(201).json(viewOf(club.id));
  } catch (error) {
    console.error('Create club error:', error);
    res.status(500).json({ error: 'Dərnək yaradılarkən xəta baş verdi' });
  }
}

export async function updateClub(req: Request, res: Response) {
  try {
    const clubId = String(req.params.id);
    const db = getDatabase();
    const existing = (db.clubs || []).find((item) => String(item.id) === clubId);
    if (!existing) return res.status(404).json({ error: 'Dərnək tapılmadı' });
    const { input, error } = readInput(db, req.body || {}, clubId);
    if (!input) return res.status(400).json({ error });
    const memberCount = clubView(db, existing, studentsById(db)).memberCount;
    if (input.capacity < memberCount) {
      return res.status(400).json({ error: `Yer sayı üzvlərin sayından az ola bilməz: dərnəyin ${memberCount} üzvü var` });
    }
    await updateDatabase((state) => {
      const club = (state.clubs || []).find((item) => String(item.id) === clubId);
      if (club) Object.assign(club, input, { updatedAt: new Date().toISOString() });
    });
    res.json(viewOf(clubId));
  } catch (error) {
    console.error('Update club error:', error);
    res.status(500).json({ error: 'Dərnək yenilənərkən xəta baş verdi' });
  }
}

export async function deleteClub(req: Request, res: Response) {
  try {
    const clubId = String(req.params.id);
    if (!(getDatabase().clubs || []).some((item) => String(item.id) === clubId)) {
      return res.status(404).json({ error: 'Dərnək tapılmadı' });
    }
    await updateDatabase((db) => {
      db.clubs = (db.clubs || []).filter((item) => String(item.id) !== clubId);
    });
    res.json({ success: true });
  } catch (error) {
    console.error('Delete club error:', error);
    res.status(500).json({ error: 'Dərnək silinərkən xəta baş verdi' });
  }
}

// A cadet joins after passing the club's entry check; the score of that check is optional.
export async function addClubMember(req: Request, res: Response) {
  try {
    const clubId = String(req.params.id);
    const studentId = Number(req.body?.studentId);
    const entryScore = req.body?.entryScore === undefined || req.body?.entryScore === null ? null : Number(req.body.entryScore);
    const db = getDatabase();
    const club = (db.clubs || []).find((item) => String(item.id) === clubId);
    if (!club) return res.status(404).json({ error: 'Dərnək tapılmadı' });
    if (club.active === false) return res.status(409).json({ error: 'Qeyri-aktiv dərnəyə kursant qəbul edilmir' });
    const students = studentsById(db);
    const student = students.get(studentId);
    if (!student) return res.status(404).json({ error: 'Kursant tapılmadı' });
    const view = clubView(db, club, students);
    if (view.members.some((member) => member.studentId === studentId)) {
      return res.status(409).json({ error: 'Kursant artıq bu dərnəyin üzvüdür' });
    }
    if (view.memberCount >= view.capacity) return res.status(409).json({ error: 'Dərnəkdə boş yer qalmayıb' });
    if (view.courses.length && !view.courses.includes(Number(student.course))) {
      return res.status(409).json({ error: `Bu dərnəyə yalnız ${view.courses.map((course: number) => ordinal(course)).join(', ')} kurs kursantları qəbul olunur` });
    }
    if (entryScore !== null && (!Number.isFinite(entryScore) || entryScore < 0 || entryScore > 100 || Math.round(entryScore * 10) !== entryScore * 10)) {
      return res.status(400).json({ error: 'Qəbul balı 0 ilə 100 arasında, ən çoxu bir onluq rəqəmlə olmalıdır' });
    }
    await updateDatabase((state) => {
      const target = (state.clubs || []).find((item) => String(item.id) === clubId);
      if (!target) return;
      // Places freed by cadets who left the active list go to the newcomer.
      const active = new Set((state.students || []).map((item: AnyRecord) => Number(item.id)));
      target.members = (Array.isArray(target.members) ? target.members : []).filter((member: AnyRecord) => active.has(Number(member.studentId)));
      target.members.push({ studentId, joinedAt: new Date().toISOString(), entryScore });
      target.updatedAt = new Date().toISOString();
    });
    res.status(201).json(viewOf(clubId));
  } catch (error) {
    console.error('Add club member error:', error);
    res.status(500).json({ error: 'Kursant dərnəyə əlavə edilərkən xəta baş verdi' });
  }
}

export async function removeClubMember(req: Request, res: Response) {
  try {
    const clubId = String(req.params.id);
    const studentId = Number(req.params.studentId);
    const club = (getDatabase().clubs || []).find((item) => String(item.id) === clubId);
    if (!club) return res.status(404).json({ error: 'Dərnək tapılmadı' });
    if (!(club.members || []).some((member: AnyRecord) => Number(member.studentId) === studentId)) {
      return res.status(404).json({ error: 'Kursant bu dərnəyin üzvü deyil' });
    }
    await updateDatabase((db) => {
      const target = (db.clubs || []).find((item) => String(item.id) === clubId);
      if (!target) return;
      target.members = (target.members || []).filter((member: AnyRecord) => Number(member.studentId) !== studentId);
      target.updatedAt = new Date().toISOString();
    });
    res.json(viewOf(clubId));
  } catch (error) {
    console.error('Remove club member error:', error);
    res.status(500).json({ error: 'Kursant dərnəkdən çıxarılarkən xəta baş verdi' });
  }
}
