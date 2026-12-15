import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { updateDatabase } from '../database/init.js';
import type { AnyRecord, Database } from '../database/state.js';
import { getAccessContext, requireManager } from '../middleware/accessControl.js';
import { type ViewerAccess } from '../security/accessControl.js';
import { teacherFullName } from './teacherNames.js';
import { forgetDeletedSubjectKeys } from './catalog.js';
import { paginate } from '../utils/pagination.js';

// Deleting a cadet, a team, a subject or a kafedra no longer destroys grades and attendance: the
// removed records go into db.deletedArchive as one entry that can be viewed and restored.

export type DeletedArchiveKind = 'student' | 'students' | 'team' | 'subject' | 'kafedra';

type ArchiveActor = { id?: string; username?: string; name?: string };

export type DeletedArchiveData = {
  students?: AnyRecord[];
  grades?: AnyRecord[];
  attendance?: AnyRecord[];
  studentNotes?: AnyRecord[];
  schedule?: AnyRecord[];
  subjects?: AnyRecord[];
  kafedra?: AnyRecord;
  team?: { course: number; team: number };
  // Links that were cut by the deletion and come back with a restore.
  teacherSubjectLinks?: Array<{ teacherId: string; subjectId: string }>;
  teacherKafedras?: Array<{ teacherId: string; kafedra: string }>;
  studentKafedras?: Array<{ studentId: number; kafedra: string }>;
  inspectorAssignments?: Array<{ teacherId: string; course: number; team: number }>;
};

function uniqueNumbers(values: unknown[]) {
  return [...new Set(values.map(Number).filter((value) => Number.isFinite(value) && value > 0))].sort((a, b) => a - b);
}

function countsOf(data: DeletedArchiveData) {
  return {
    students: (data.students || []).length,
    grades: (data.grades || []).length,
    attendance: (data.attendance || []).length,
    notes: (data.studentNotes || []).length,
    schedule: (data.schedule || []).length,
    subjects: (data.subjects || []).length,
  };
}

// Takes the cadets out of the active list together with their grades, attendance and notes and
// returns them as archive data (the caller adds the entry).
export function takeStudentsOut(state: Database, studentIds: Set<number>): DeletedArchiveData {
  const students = (state.students || []).filter((item: any) => studentIds.has(Number(item.id)));
  const removed = new Set(students.map((item: any) => Number(item.id)));
  const belongs = (item: any) => removed.has(Number(item?.studentId));
  const data: DeletedArchiveData = {
    students,
    grades: (state.grades || []).filter(belongs),
    attendance: (state.attendance || []).filter(belongs),
    studentNotes: (state.studentNotes || []).filter(belongs),
  };
  state.students = (state.students || []).filter((item: any) => !removed.has(Number(item.id)));
  state.grades = (state.grades || []).filter((item: any) => !belongs(item));
  state.attendance = (state.attendance || []).filter((item: any) => !belongs(item));
  // Student ids are reused, so leftover notes would show up on a future cadet.
  state.studentNotes = (state.studentNotes || []).filter((item: any) => !belongs(item));
  return data;
}

export function addDeletedArchiveEntry(
  state: Database,
  kind: DeletedArchiveKind,
  title: string,
  data: DeletedArchiveData,
  actor: ArchiveActor
) {
  const students = data.students || [];
  const courses = uniqueNumbers([
    ...students.map((item) => item.course),
    ...(data.team ? [data.team.course] : []),
  ]);
  const teamKeys = [...new Set([
    ...students.map((item) => `${Number(item.course)}:${Number(item.team)}`),
    ...(data.team ? [`${data.team.course}:${data.team.team}`] : []),
  ])];
  const entry = {
    id: randomUUID(),
    kind,
    title,
    deletedAt: new Date().toISOString(),
    deletedById: actor.id || null,
    deletedByUsername: actor.username || null,
    deletedByName: actor.name || actor.username || null,
    courses,
    teamKeys,
    counts: countsOf(data),
    data,
  };
  state.deletedArchive = Array.isArray(state.deletedArchive) ? state.deletedArchive : [];
  state.deletedArchive.unshift(entry);
  return entry;
}

export function actorFrom(req: Request, state: Database): ArchiveActor {
  const id = req.teacher?.id;
  const teacher = id ? state.teachers?.[id] : null;
  return { id, username: req.teacher?.username, name: teacherFullName(teacher) || req.teacher?.username };
}

export function describeStudent(student: any) {
  return `${String(student?.surname || '').trim()} ${String(student?.name || '').trim()}`.trim() || `ID ${student?.id}`;
}

// Cadet and team entries belong to the courses of their cadets; subject and kafedra entries span
// the whole academy and stay with admins.
function canSeeEntry(viewer: ViewerAccess, entry: any) {
  if (viewer.isAdmin) return true;
  if (!viewer.isInspector) return false;
  if (entry?.kind === 'subject' || entry?.kind === 'kafedra') return false;
  const keys: string[] = Array.isArray(entry?.teamKeys) ? entry.teamKeys : [];
  return keys.length > 0 && keys.every((key) => {
    const [course, team] = key.split(':');
    return viewer.managesTeam(course, team);
  });
}

function summarize(entry: any) {
  const { data, ...rest } = entry || {};
  const students = Array.isArray(data?.students) ? data.students : [];
  return {
    ...rest,
    studentNames: students.slice(0, 10).map(describeStudent),
    subjectNames: (Array.isArray(data?.subjects) ? data.subjects : []).map((item: any) => item?.name).filter(Boolean),
    kafedraName: data?.kafedra?.name || null,
    team: data?.team || null,
  };
}

export function listDeletedArchive(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    if (!requireManager(res, viewer, 'Arxiv yalnız admin və inspektor üçündür')) return;

    const kind = String(req.query.kind || '').trim();
    const q = String(req.query.q || '').trim().toLocaleLowerCase('az');
    const entries = (db.deletedArchive || [])
      .filter((entry: any) => canSeeEntry(viewer, entry))
      .filter((entry: any) => !kind || entry.kind === kind)
      .map(summarize)
      .filter((entry: any) => {
        if (!q) return true;
        const haystack = [entry.title, entry.deletedByName, ...(entry.studentNames || []), ...(entry.subjectNames || []), entry.kafedraName]
          .join(' ')
          .toLocaleLowerCase('az');
        return haystack.includes(q);
      })
      .sort((left: any, right: any) => String(right.deletedAt || '').localeCompare(String(left.deletedAt || '')));

    res.json(paginate(req, res, entries));
  } catch (error) {
    console.error('List deleted archive error:', error);
    res.status(500).json({ error: 'Silinmiş məlumatlar arxivini yükləmək mümkün olmadı' });
  }
}

export function getDeletedArchiveEntry(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    if (!requireManager(res, viewer, 'Arxiv yalnız admin və inspektor üçündür')) return;

    const entry = (db.deletedArchive || []).find((item: any) => String(item?.id) === String(req.params.id));
    if (!entry || !canSeeEntry(viewer, entry)) {
      return res.status(404).json({ error: 'Arxiv qeydi tapılmadı' });
    }
    res.json({ ...summarize(entry), data: entry.data || {} });
  } catch (error) {
    console.error('Get deleted archive entry error:', error);
    res.status(500).json({ error: 'Arxiv qeydini yükləmək mümkün olmadı' });
  }
}

function nextStudentId(state: Database) {
  return Math.max(0, ...[...(state.students || []), ...(state.archivedStudents || [])].map((item: any) => Number(item?.id) || 0)) + 1;
}

// Puts an entry's records back. Returns an error text when something in the way (a duplicate cadet
// number, subject or kafedra name) has to be resolved first; nothing is changed in that case.
function restoreEntry(state: Database, entry: any): string | null {
  const data: DeletedArchiveData = entry?.data || {};
  const students = data.students || [];
  const activeNumbers = new Set(
    [...(state.students || []), ...(state.archivedStudents || [])]
      .map((item: any) => String(item?.studentNumber || '').trim())
      .filter(Boolean)
  );
  const duplicate = students.find((item) => activeNumbers.has(String(item?.studentNumber || '').trim()));
  if (duplicate) {
    return `Bu vəsiqə nömrəsi artıq istifadə olunur: ${duplicate.studentNumber} (${describeStudent(duplicate)})`;
  }
  for (const subject of data.subjects || []) {
    const clash = (state.subjects || []).find((item: any) =>
      item.id === subject.id || item.name === subject.name || (subject.code && item.code === subject.code)
    );
    if (clash) return `Bu fənn artıq mövcuddur: ${clash.name}`;
  }
  if (data.kafedra && (state.kafedras || []).some((item: any) => item.name === data.kafedra?.name || item.id === data.kafedra?.id)) {
    return `Bu kafedra artıq mövcuddur: ${data.kafedra.name}`;
  }

  const now = new Date().toISOString();
  if (data.kafedra) {
    state.kafedras = [...(state.kafedras || []), { ...data.kafedra, updatedAt: now }];
  }
  for (const subject of data.subjects || []) {
    forgetDeletedSubjectKeys(state, subject);
    state.subjects = [...(state.subjects || []), { ...subject, updatedAt: now }];
  }

  // Cadet ids are reused after deletion; a cadet whose id was taken meanwhile gets a new one and
  // their records follow.
  const idMap = new Map<number, number>();
  const usedIds = new Set((state.students || []).map((item: any) => Number(item.id)));
  for (const student of students) {
    const oldId = Number(student.id);
    let newId = oldId;
    if (usedIds.has(newId)) newId = nextStudentId(state);
    usedIds.add(newId);
    idMap.set(oldId, newId);
    state.students = [...(state.students || []), { ...student, id: newId, restoredAt: now, updatedAt: now }];
  }
  const remap = (record: any) =>
    idMap.has(Number(record.studentId)) ? { ...record, studentId: idMap.get(Number(record.studentId)) } : record;
  const addMissing = (current: AnyRecord[] | undefined, incoming: AnyRecord[] | undefined, map = (item: any) => item) => {
    const ids = new Set((current || []).map((item: any) => String(item?.id || '')));
    return [...(current || []), ...(incoming || []).filter((item) => !ids.has(String(item?.id || ''))).map(map)];
  };
  state.grades = addMissing(state.grades, data.grades, remap);
  state.attendance = addMissing(state.attendance, data.attendance, remap);
  state.studentNotes = addMissing(state.studentNotes, data.studentNotes, remap);
  state.schedule = addMissing(state.schedule, data.schedule);

  for (const link of data.teacherSubjectLinks || []) {
    const teacher = state.teachers?.[link.teacherId];
    if (!teacher) continue;
    const ids = new Set((teacher.assignedSubjectIds || []).map(String));
    ids.add(String(link.subjectId));
    teacher.assignedSubjectIds = [...ids];
  }
  for (const link of data.teacherKafedras || []) {
    const teacher = state.teachers?.[link.teacherId];
    if (teacher && !String(teacher.kafedra || '').trim()) teacher.kafedra = link.kafedra;
  }
  for (const link of data.studentKafedras || []) {
    const student = (state.students || []).find((item: any) => Number(item.id) === (idMap.get(Number(link.studentId)) ?? Number(link.studentId)));
    if (student && !String(student.kafedra || '').trim()) student.kafedra = link.kafedra;
  }
  if (data.team) {
    const lifecycle = state.courseLifecycle && typeof state.courseLifecycle === 'object' ? state.courseLifecycle : {};
    const courseKey = String(data.team.course);
    const teams = new Set<number>((lifecycle.teamsByCourse?.[courseKey] || []).map(Number));
    teams.add(Number(data.team.team));
    const removed = new Set<number>((lifecycle.removedTeamsByCourse?.[courseKey] || []).map(Number));
    removed.delete(Number(data.team.team));
    state.courseLifecycle = {
      ...lifecycle,
      teamsByCourse: { ...(lifecycle.teamsByCourse || {}), [courseKey]: [...teams].sort((a, b) => a - b) },
      removedTeamsByCourse: { ...(lifecycle.removedTeamsByCourse || {}), [courseKey]: [...removed].sort((a, b) => a - b) },
    };
  }
  for (const link of data.inspectorAssignments || []) {
    const teacher = state.teachers?.[link.teacherId];
    if (!teacher?.isInspector) continue;
    const assignments = Array.isArray(teacher.assignedCourses) ? teacher.assignedCourses : [];
    if (!assignments.some((item: any) => Number(item?.course) === link.course && Number(item?.team) === link.team)) {
      teacher.assignedCourses = [...assignments, { course: link.course, team: link.team }];
    }
  }

  state.deletedArchive = (state.deletedArchive || []).filter((item: any) => item?.id !== entry.id);
  return null;
}

export async function restoreDeletedArchiveEntry(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    if (!requireManager(res, viewer, 'Arxivdən bərpa yalnız admin və inspektor üçündür')) return;

    const entryId = String(req.params.id || '');
    const entry = (db.deletedArchive || []).find((item: any) => String(item?.id) === entryId);
    if (!entry || !canSeeEntry(viewer, entry)) {
      return res.status(404).json({ error: 'Arxiv qeydi tapılmadı' });
    }

    let conflict: string | null = null;
    let restored = false;
    await updateDatabase((state) => {
      const target = (state.deletedArchive || []).find((item: any) => String(item?.id) === entryId);
      if (!target) return;
      conflict = restoreEntry(state, target);
      restored = !conflict;
    });

    if (conflict) {
      return res.status(409).json({ error: conflict });
    }
    if (!restored) {
      return res.status(404).json({ error: 'Arxiv qeydi tapılmadı' });
    }
    res.json({ success: true, restored: summarize(entry) });
  } catch (error) {
    console.error('Restore deleted archive entry error:', error);
    res.status(500).json({ error: 'Arxivdən bərpa zamanı xəta baş verdi' });
  }
}
