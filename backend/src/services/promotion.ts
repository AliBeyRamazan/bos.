// "Yeni tədris ili": every course moves up one, by hand, after a preview. The last course graduates
// into the archive with its grades and attendance; the platoons move with their cadets (the new
// first course starts without platoons, they are added for the new intake); each inspector follows
// their course, stays with the course number or is released, as leadership decides for each; the
// graduates leave their clubs. A backup is taken first where the server makes them.
//
// GET  /api/students/promotion/preview
// POST /api/students/promote  { inspectors: { [accountId]: 'follow' | 'stay' | 'release' }, year, backup? }
import { Request, Response } from 'express';
import { getDatabase, updateDatabase, type Database } from '../database/init.js';
import { getAccessContext, requireAdminViewer } from '../middleware/accessControl.js';
import { getUserRole, normalizeAssignedCourses } from '../security/accessControl.js';
import { buildArchivedStudentRecord, getLifecycleConfig } from './students.js';
import { takeBackupNow } from './backupStatus.js';

type AnyRecord = Record<string, any>;
export type InspectorMove = 'follow' | 'stay' | 'release';
const MOVES = new Set<InspectorMove>(['follow', 'stay', 'release']);
let promotionInProgress = false;
class PromotionConflict extends Error {}

const alreadyPromoted = (year: number) => `Kurslar ${year}-ci ildə artıq bir pillə keçirilib. Təkrar keçirmə kursantları iki pillə irəli aparardı.`;

const studentName = (item: AnyRecord) => `${item.surname || ''} ${item.name || ''}`.trim();

function promotionDate(db: Database, now: Date) {
  const config = getLifecycleConfig(db.courseLifecycle);
  return new Date(now.getFullYear(), config.promotionMonth - 1, config.promotionDay, 0, 0, 0, 0);
}

/** The day has come and this year's courses have not moved up yet: leadership is reminded. */
export function promotionDue(db: Database, now = new Date()) {
  const config = getLifecycleConfig(db.courseLifecycle);
  return now >= promotionDate(db, now) && config.lastPromotionYear !== now.getFullYear();
}

// The platoons each course has now (configured, and those its cadets are in).
function platoonsOf(db: Database, config: ReturnType<typeof getLifecycleConfig>) {
  const byCourse = new Map<number, Set<number>>();
  for (let course = 1; course <= config.maxCourse; course += 1) byCourse.set(course, new Set(config.teamsByCourse?.[String(course)] || []));
  for (const student of db.students || []) {
    const course = Number(student.course);
    const removed = new Set(config.removedTeamsByCourse?.[String(course)] || []);
    if (byCourse.has(course) && !removed.has(Number(student.team))) byCourse.get(course)!.add(Number(student.team));
  }
  return new Map([...byCourse].map(([course, teams]) => [course, [...teams].filter((team) => team > 0).sort((a, b) => a - b)]));
}

const inspectorsOf = (db: Database) => Object.values(db.teachers || {})
  .filter((teacher: AnyRecord) => teacher && getUserRole(teacher) === 'inspector')
  .map((teacher: AnyRecord) => ({ id: String(teacher.id), name: studentName(teacher), username: String(teacher.username || ''), assigned: normalizeAssignedCourses(teacher.assignedCourses) }))
  .sort((left, right) => left.name.localeCompare(right.name, 'az'));

export function promotionPreview(db: Database, now = new Date()) {
  const config = getLifecycleConfig(db.courseLifecycle);
  const platoons = platoonsOf(db, config);
  const count = (course: number) => (db.students || []).filter((student) => Number(student.course) === course).length;
  const graduates = new Set((db.students || []).filter((student) => Number(student.course) >= config.maxCourse).map((student) => Number(student.id)));
  return {
    year: now.getFullYear(),
    due: promotionDue(db, now),
    promotionDate: promotionDate(db, now).toISOString(),
    lastPromotionYear: config.lastPromotionYear,
    maxCourse: config.maxCourse,
    courses: Array.from({ length: config.maxCourse }, (_, index) => {
      const course = index + 1;
      return { course, students: count(course), platoons: platoons.get(course) || [], becomes: course < config.maxCourse ? course + 1 : null };
    }),
    graduates: graduates.size,
    inspectors: inspectorsOf(db),
    clubMembersGraduating: (db.clubs || []).reduce((sum: number, club: AnyRecord) => sum + (club.members || []).filter((member: AnyRecord) => graduates.has(Number(member.studentId))).length, 0),
    // Teachers limited to some courses keep their courses: a subject is taught in the same course every year.
    limitedTeachers: Object.values(db.teachers || {}).filter((teacher: AnyRecord) => teacher && getUserRole(teacher) === 'teacher' && normalizeAssignedCourses(teacher.assignedCourses).length > 0).length,
  };
}

const shiftCourses = (record: Record<string, number[]> | undefined, maxCourse: number) => {
  const shifted: Record<string, number[]> = { '1': [] };
  for (const [key, teams] of Object.entries(record || {})) {
    const course = Number(key);
    if (Number.isInteger(course) && course >= 1 && course < maxCourse) shifted[String(course + 1)] = teams;
  }
  return shifted;
};

/** Moves every course up one in the state (inside an update); returns what it did. */
export function promoteInState(db: Database, now: Date, moves: Record<string, InspectorMove>) {
  const config = getLifecycleConfig(db.courseLifecycle);
  const graduated = new Set<number>();
  const promoted: AnyRecord[] = [];
  db.archivedStudents = Array.isArray(db.archivedStudents) ? db.archivedStudents : [];
  for (const student of db.students || []) {
    const course = Number(student.course || 0);
    if (course >= config.maxCourse) {
      graduated.add(Number(student.id));
      db.archivedStudents.push(buildArchivedStudentRecord(db, student, now, 'graduated'));
      continue;
    }
    promoted.push({ ...student, course: course + 1, updatedAt: now.toISOString() });
  }
  db.students = promoted;
  if (graduated.size) {
    db.grades = (db.grades || []).filter((item) => !graduated.has(Number(item.studentId)));
    db.attendance = (db.attendance || []).filter((item) => !graduated.has(Number(item.studentId)));
  }

  // The platoons go up with their cadets; the new first course has none until they are added.
  db.courseLifecycle = {
    ...config,
    teamsByCourse: shiftCourses(config.teamsByCourse, config.maxCourse),
    removedTeamsByCourse: shiftCourses(config.removedTeamsByCourse, config.maxCourse),
    lastPromotionYear: now.getFullYear(),
  };

  const inspectorResults: Array<{ name: string; move: InspectorMove; before: string; after: string }> = [];
  const describe = (list: Array<{ course: number; team: number }>) => list.map((item) => (item.team ? `${item.course}/${item.team}` : `${item.course}-ci kurs`)).join(', ') || '—';
  for (const teacher of Object.values(db.teachers || {}) as AnyRecord[]) {
    if (!teacher || getUserRole(teacher) !== 'inspector') continue;
    const move = moves[String(teacher.id)] || 'stay';
    const before = normalizeAssignedCourses(teacher.assignedCourses);
    const after = move === 'release' ? [] : move === 'follow'
      ? before.map((item) => ({ ...item, course: item.course + 1 })).filter((item) => item.course <= config.maxCourse)
      : before;
    if (move !== 'stay') {
      teacher.assignedCourses = after;
      teacher.updatedAt = now.toISOString();
    }
    inspectorResults.push({ name: studentName(teacher), move, before: describe(before), after: describe(after) });
  }

  let clubMembersRemoved = 0;
  for (const club of db.clubs || []) {
    const members = Array.isArray(club.members) ? club.members : [];
    const kept = members.filter((member: AnyRecord) => !graduated.has(Number(member.studentId)));
    clubMembersRemoved += members.length - kept.length;
    if (kept.length !== members.length) club.members = kept;
  }
  // Kept for the audit log's entry of this move.
  db.courseLifecycle.lastPromotion = { at: now.toISOString(), graduated: graduated.size, promoted: promoted.length, inspectors: inspectorResults, clubMembersRemoved };
  return { graduated: graduated.size, promoted: promoted.length, inspectors: inspectorResults, clubMembersRemoved };
}

export function getPromotionPreview(req: Request, res: Response) {
  const context = getAccessContext(req, res);
  if (!context) return;
  if (!requireAdminViewer(res, context.viewer, 'Yeni tədris ili yalnız rəhbərlik üçündür')) return;
  res.json(promotionPreview(context.db));
}

export async function promoteCourses(req: Request, res: Response) {
  let ownsOperation = false;
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    // Every course moves at once, so it stays with admins.
    if (!requireAdminViewer(res, context.viewer, 'Kursların keçirilməsi yalnız rəhbərlik üçündür')) return;
    const now = new Date();
    const config = getLifecycleConfig(context.db.courseLifecycle);
    // Typing the year confirms which move this is: a second one the same year would move everyone
    // up two courses and send the 3rd course out as graduates.
    if (Number(req.body?.year) !== now.getFullYear()) {
      return res.status(400).json({ error: `Təsdiq üçün ${now.getFullYear()} ilini yazın` });
    }
    if (config.lastPromotionYear === now.getFullYear()) {
      return res.status(409).json({ error: alreadyPromoted(now.getFullYear()) });
    }
    const raw = req.body?.inspectors && typeof req.body.inspectors === 'object' ? req.body.inspectors : {};
    const moves: Record<string, InspectorMove> = {};
    for (const inspector of inspectorsOf(context.db)) {
      const move = raw[inspector.id];
      if (!MOVES.has(move)) return res.status(400).json({ error: `${inspector.name}: inspektorun kursu ilə keçəcəyini, qalacağını və ya ayrılacağını seçin` });
      moves[inspector.id] = move;
    }

    // Claim before awaiting the backup: another tab must not start the same annual operation.
    if (promotionInProgress) return res.status(409).json({ error: 'Kursların keçirilməsi artıq davam edir. Nəticəni gözləyin.' });
    promotionInProgress = true;
    ownsOperation = true;

    let backup: { ok: boolean; file?: string; error?: string } | null = null;
    if (req.body?.backup !== false) {
      backup = await takeBackupNow();
      if (backup && !backup.ok) {
        return res.status(503).json({ error: `Ehtiyat nüsxə alınmadı, kurslar keçirilmədi: ${backup.error || 'naməlum xəta'}` });
      }
    }

    let result: ReturnType<typeof promoteInState> | null = null;
    await updateDatabase((db) => {
      // Check the committed operation's guard again at the mutation, after every asynchronous step.
      if (getLifecycleConfig(db.courseLifecycle).lastPromotionYear === now.getFullYear()) {
        throw new PromotionConflict(alreadyPromoted(now.getFullYear()));
      }
      if (inspectorsOf(db).some((inspector) => !MOVES.has(moves[inspector.id]))) {
        throw new PromotionConflict('İnspektorların siyahısı dəyişib. Önizləməni yeniləyin və yenidən təsdiqləyin.');
      }
      result = promoteInState(db, now, moves);
    });
    res.json({ ...(result as unknown as ReturnType<typeof promoteInState>), backup, preview: promotionPreview(getDatabase(), now) });
  } catch (error) {
    if (error instanceof PromotionConflict) return res.status(409).json({ error: error.message });
    console.error('Promote courses error:', error);
    res.status(500).json({ error: 'Kurslar keçirilərkən xəta baş verdi' });
  } finally {
    if (ownsOperation) promotionInProgress = false;
  }
}
