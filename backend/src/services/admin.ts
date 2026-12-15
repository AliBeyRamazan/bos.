import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { hashPassword } from '../utils/passwords.js';
import { getDatabase, updateDatabase } from '../database/init.js';
import { normalizeText } from '../utils/string.js';
import { authorizeRightGrant, getUserRole, normalizeRights, resolvePrincipal } from '../security/accessControl.js';
import { normalizePersonName, replaceTeacherNameInText, teacherNameKeys } from './teacherNames.js';
import { linkScheduleTeachers, scheduleRowsIncludingArchive } from './scheduleTeachers.js';
import { forgetDeletedSubjectKeys, rememberDeletedSubjectKeys, renameKafedraEverywhere, renameSubjectEverywhere } from './catalog.js';
import { actorFrom, addDeletedArchiveEntry } from './deletedArchive.js';
import { passwordProblem } from '../utils/passwordPolicy.js';
import { sessionStore } from '../security/sessionStore.js';

// Logins (passport IDs such as AZ00001) are unique regardless of letter case, as login ignores case.
function loginKey(value: unknown) {
  return normalizeText(String(value ?? '')).toLowerCase();
}

function isLoginTaken(db: ReturnType<typeof getDatabase>, username: string, exceptId?: string) {
  const key = loginKey(username);
  return Object.values(db.teachers || {}).some((t: any) => t && t.id !== exceptId && loginKey(t.username) === key);
}

function isEmailTaken(db: ReturnType<typeof getDatabase>, email: unknown, exceptId: string) {
  const key = String(email || '').trim().toLowerCase();
  return Boolean(key) && Object.values(db.teachers || {}).some((teacher: any) => teacher.id !== exceptId && String(teacher.email || '').trim().toLowerCase() === key);
}

function kafedraExists(name: string, db: ReturnType<typeof getDatabase>) {
  return (db.kafedras || []).some((k: any) => k.name === name);
}

// Admin and inspector accounts are created in the 'General' kafedra, so it must always exist.
const SYSTEM_KAFEDRA = 'general';

function isSystemKafedra(kafedra: any) {
  return String(kafedra?.name || '').trim().toLowerCase() === SYSTEM_KAFEDRA;
}

// The administrators who can sign in (a deactivated one cannot): the system keeps at least one.
function countAdmins(db: ReturnType<typeof getDatabase>, exceptId?: string) {
  return Object.values(db.teachers || {}).filter((item: any) => item?.isAdmin && item.isActive !== false && item.id !== exceptId).length;
}

// Lessons reach a teacher by their exact full name, so two teacher accounts with the same first name
// and surname would share each other's journal. Such a duplicate is refused.
function findTeacherWithSameFullName(db: ReturnType<typeof getDatabase>, name: unknown, surname: unknown, exceptId?: string) {
  const keys = new Set(teacherNameKeys({ name, surname }));
  if (keys.size === 0) return null;
  return Object.values(db.teachers || {}).find((item: any) =>
    item && item.id !== exceptId && getUserRole(item) === 'teacher' &&
    teacherNameKeys(item).some((key) => keys.has(key))
  ) || null;
}

function normalizeRole(input: unknown): 'admin' | 'teacher' | 'inspector' {
  const raw = String(input || '').trim().toLowerCase();
  if (raw === 'admin' || raw === 'director') return 'admin';
  if (raw === 'inspector') return 'inspector';
  return 'teacher';
}

function isSeniorTeacherInput(role: unknown, isSeniorTeacher: unknown): boolean {
  const raw = String(role || '').trim().toLowerCase();
  return raw === 'senior_teacher' || isSeniorTeacher === true;
}

// Inspector assignments: { course, team } for one team, or team 0 (or no team) for the whole course.
function normalizeAssignedCourses(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  const parsed = raw
    .map((item) => ({
      course: Number((item as any)?.course),
      team: Number((item as any)?.team ?? 0),
    }))
    .filter((item) =>
      Number.isInteger(item.course) && Number.isInteger(item.team) && item.course >= 1 && item.course <= 20 && item.team >= 0 && item.team <= 999
    );
  const wholeCourses = new Set(parsed.filter((item) => item.team === 0).map((item) => item.course));
  const unique = new Set<string>();
  const out: Array<{ course: number; team: number }> = [];
  for (const item of parsed) {
    // A single team is redundant when the whole course is already assigned.
    if (item.team !== 0 && wholeCourses.has(item.course)) continue;
    const key = `${item.course}:${item.team}`;
    if (unique.has(key)) continue;
    unique.add(key);
    out.push(item);
  }
  return out.sort((left, right) => left.course - right.course || left.team - right.team);
}

function normalizeAssignedSubjectIds(
  raw: unknown,
  db: ReturnType<typeof getDatabase>,
  kafedra?: string
) {
  if (!Array.isArray(raw)) return [];
  const normalizedKafedra = String(kafedra || '').trim().toLowerCase();
  const allowedIds = new Set(
    (db.subjects || [])
      .filter((item: any) =>
        !normalizedKafedra || String(item?.kafedra || '').trim().toLowerCase() === normalizedKafedra
      )
      .map((item: any) => String(item?.id || ''))
      .filter(Boolean)
  );

  return raw
    .map((item) => String(item || '').trim())
    .filter((item, index, array) => Boolean(item) && array.indexOf(item) === index)
    .filter((item) => allowedIds.has(item));
}

export function listKafedras(req: Request, res: Response) {
  try {
    const db = getDatabase();
    res.json(db.kafedras || []);
  } catch (error) {
    console.error('List kafedras error:', error);
    res.status(500).json({ error: 'Kafedra siyahısı yüklənərkən xəta baş verdi' });
  }
}

export async function createKafedra(req: Request, res: Response) {
  try {
    const { name } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Kafedra adı tələb olunur' });
    }

    const db = getDatabase();
    const normalized = normalizeText(name);
    if ((db.kafedras || []).some((k: any) => k.name === normalized)) {
      return res.status(400).json({ error: 'Bu kafedra artıq mövcuddur' });
    }

    const now = new Date().toISOString();
    const kafedra = { id: randomUUID(), name: normalized, createdAt: now, updatedAt: now };

    await updateDatabase((db) => {
      if (!db.kafedras) {
        db.kafedras = [];
      }
      db.kafedras.push(kafedra);
    });

    res.status(201).json(kafedra);
  } catch (error) {
    console.error('Create kafedra error:', error);
    res.status(500).json({ error: 'Kafedra yaradılarkən xəta baş verdi' });
  }
}

export async function updateKafedra(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const { name } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Kafedra adı tələb olunur' });
    }

    const db = getDatabase();
    const normalized = normalizeText(name);
    const existing = (db.kafedras || []).find((k: any) => k.id === id);

    if (!existing) {
      return res.status(404).json({ error: 'Kafedra tapılmadı' });
    }

    if (isSystemKafedra(existing) && normalized.toLowerCase() !== SYSTEM_KAFEDRA) {
      return res.status(400).json({ error: 'Ümumi kafedra sistem kafedrasıdır, adı dəyişdirilə bilməz' });
    }

    if ((db.kafedras || []).some((k: any) => k.name === normalized && k.id !== id)) {
      return res.status(400).json({ error: 'Bu kafedra adı artıq mövcuddur' });
    }

    const oldName = existing.name;
    const now = new Date().toISOString();

    await updateDatabase((db) => {
      const kafedra = (db.kafedras || []).find((k: any) => k.id === id);
      if (kafedra) {
        kafedra.name = normalized;
        kafedra.updatedAt = now;
      }

      renameKafedraEverywhere(db, oldName, normalized);
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Update kafedra error:', error);
    res.status(500).json({ error: 'Kafedra yenilənərkən xəta baş verdi' });
  }
}

export async function deleteKafedra(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const db = getDatabase();
    const kafedra = (db.kafedras || []).find((k: any) => k.id === id);

    if (!kafedra) {
      return res.status(404).json({ error: 'Kafedra tapılmadı' });
    }

    if (isSystemKafedra(kafedra)) {
      return res.status(400).json({ error: 'Ümumi kafedra sistem kafedrasıdır və silinə bilməz' });
    }

    // The kafedra, its subjects and every lesson, grade and attendance row of those subjects go into
    // the deleted-data archive and can be restored from there.
    await updateDatabase((db) => {
      const kafedraSubjects = (db.subjects || []).filter((subject: any) => subject.kafedra === kafedra.name);
      const subjectIdsToDelete = new Set(kafedraSubjects.map((subject: any) => String(subject.id)));
      const subjectValuesToDelete = new Set(
        kafedraSubjects
          .flatMap((subject: any) => [subject.id, subject.name, subject.code])
          .map((value: any) => String(value || ''))
          .filter(Boolean)
      );
      const ofDeletedSubject = (item: any) => subjectValuesToDelete.has(String(item?.subject || ''));

      const data: any = {
        kafedra: { ...kafedra },
        subjects: kafedraSubjects,
        schedule: (db.schedule || []).filter(ofDeletedSubject),
        grades: (db.grades || []).filter(ofDeletedSubject),
        attendance: (db.attendance || []).filter(ofDeletedSubject),
        teacherSubjectLinks: [],
        teacherKafedras: [],
        studentKafedras: [],
      };

      rememberDeletedSubjectKeys(db, kafedraSubjects);
      db.kafedras = (db.kafedras || []).filter((k: any) => k.id !== id);
      db.subjects = (db.subjects || []).filter((subject: any) => subject.kafedra !== kafedra.name);
      db.schedule = (db.schedule || []).filter((item: any) => !ofDeletedSubject(item));
      db.grades = (db.grades || []).filter((item: any) => !ofDeletedSubject(item));
      db.attendance = (db.attendance || []).filter((item: any) => !ofDeletedSubject(item));
      Object.values(db.teachers || {}).forEach((teacher: any) => {
        if (teacher.kafedra === kafedra.name) {
          data.teacherKafedras.push({ teacherId: teacher.id, kafedra: kafedra.name });
          teacher.kafedra = '';
        }
        const assigned = Array.isArray(teacher.assignedSubjectIds) ? teacher.assignedSubjectIds : [];
        assigned
          .filter((subjectId: any) => subjectIdsToDelete.has(String(subjectId)))
          .forEach((subjectId: any) => data.teacherSubjectLinks.push({ teacherId: teacher.id, subjectId: String(subjectId) }));
        teacher.assignedSubjectIds = assigned.filter((subjectId: any) => !subjectIdsToDelete.has(String(subjectId)));
      });
      (db.students || []).forEach((student: any) => {
        if (student.kafedra === kafedra.name) {
          data.studentKafedras.push({ studentId: Number(student.id), kafedra: kafedra.name });
          student.kafedra = '';
        }
      });

      addDeletedArchiveEntry(db, 'kafedra', `Kafedra: ${kafedra.name}`, data, actorFrom(req, db));
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Delete kafedra error:', error);
    res.status(500).json({ error: 'Kafedra silinərkən xəta baş verdi' });
  }
}

export function listSubjects(req: Request, res: Response) {
  try {
    const db = getDatabase();
    res.json(db.subjects || []);
  } catch (error) {
    console.error('List subjects error:', error);
    res.status(500).json({ error: 'Fənn siyahısı yüklənərkən xəta baş verdi' });
  }
}

export async function createSubject(req: Request, res: Response) {
  try {
    const { name, kafedra, code } = req.body;

    if (!name || !name.trim() || !kafedra || !kafedra.trim() || !code || !code.trim()) {
      return res.status(400).json({ error: 'Fənn adı, kafedra və kod tələb olunur' });
    }

    const db = getDatabase();
    const normalizedName = normalizeText(name);
    const normalizedCode = normalizeText(code);
    const normalizedKafedra = normalizeText(kafedra);

    if (!kafedraExists(normalizedKafedra, db)) {
      return res.status(400).json({ error: 'Kafedra tapılmadı' });
    }

    if ((db.subjects || []).some((s: any) => s.name === normalizedName)) {
      return res.status(400).json({ error: 'Bu fənn adı artıq mövcuddur' });
    }

    if ((db.subjects || []).some((s: any) => s.code === normalizedCode)) {
      return res.status(400).json({ error: 'Bu fənn kodu artıq mövcuddur' });
    }

    const now = new Date().toISOString();
    const subject = {
      id: randomUUID(),
      name: normalizedName,
      kafedra: normalizedKafedra,
      code: normalizedCode,
      createdAt: now,
      updatedAt: now,
    };

    await updateDatabase((db) => {
      db.subjects = db.subjects || [];
      forgetDeletedSubjectKeys(db, subject);
      db.subjects.push(subject);
    });

    res.status(201).json(subject);
  } catch (error) {
    console.error('Create subject error:', error);
    res.status(500).json({ error: 'Fənn yaradılarkən xəta baş verdi' });
  }
}

export async function updateSubject(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const { name, kafedra, code } = req.body;

    const db = getDatabase();
    const subject = (db.subjects || []).find((s: any) => s.id === id);

    if (!subject) {
      return res.status(404).json({ error: 'Fənn tapılmadı' });
    }

    const nextName = name ? normalizeText(name) : subject.name;
    const nextCode = code ? normalizeText(code) : subject.code;
    const nextKafedra = kafedra ? normalizeText(kafedra) : subject.kafedra;

    if (!kafedraExists(nextKafedra, db)) {
      return res.status(400).json({ error: 'Kafedra tapılmadı' });
    }

    if ((db.subjects || []).some((s: any) => s.name === nextName && s.id !== id)) {
      return res.status(400).json({ error: 'Bu fənn adı artıq mövcuddur' });
    }

    if ((db.subjects || []).some((s: any) => s.code === nextCode && s.id !== id)) {
      return res.status(400).json({ error: 'Bu fənn kodu artıq mövcuddur' });
    }

    const oldName = subject.name;
    const oldCode = subject.code;

    await updateDatabase((db) => {
      const target = (db.subjects || []).find((s: any) => s.id === id);
      if (target) {
        target.name = nextName;
        target.kafedra = nextKafedra;
        target.code = nextCode;
        target.updatedAt = new Date().toISOString();
      }

      // Lessons, grades, attendance, teacher requests and archived records all refer to the subject
      // by name (older rows by code), so a rename is carried through all of them.
      const renamedValues = [
        ...(oldName !== nextName ? [oldName] : []),
        ...(oldCode !== nextCode && oldCode !== nextName ? [oldCode] : []),
      ];
      renameSubjectEverywhere(db, renamedValues, nextName);
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Update subject error:', error);
    res.status(500).json({ error: 'Fənn yenilənərkən xəta baş verdi' });
  }
}

export async function deleteSubject(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const db = getDatabase();
    const subject = (db.subjects || []).find((s: any) => s.id === id);

    if (!subject) {
      return res.status(404).json({ error: 'Fənn tapılmadı' });
    }

    // The subject with its lessons, grades and attendance goes into the deleted-data archive.
    await updateDatabase((db) => {
      const subjectValues = new Set(
        [subject.id, subject.name, subject.code]
          .map((value: any) => String(value || ''))
          .filter(Boolean)
      );
      const ofSubject = (item: any) => subjectValues.has(String(item?.subject || ''));
      const data: any = {
        subjects: [{ ...subject }],
        schedule: (db.schedule || []).filter(ofSubject),
        grades: (db.grades || []).filter(ofSubject),
        attendance: (db.attendance || []).filter(ofSubject),
        teacherSubjectLinks: [],
      };

      rememberDeletedSubjectKeys(db, [subject]);
      db.subjects = (db.subjects || []).filter((s: any) => s.id !== id);
      db.schedule = (db.schedule || []).filter((item: any) => !ofSubject(item));
      db.grades = (db.grades || []).filter((item: any) => !ofSubject(item));
      db.attendance = (db.attendance || []).filter((item: any) => !ofSubject(item));
      Object.values(db.teachers || {}).forEach((teacher: any) => {
        const assigned = Array.isArray(teacher.assignedSubjectIds) ? teacher.assignedSubjectIds : [];
        if (assigned.some((subjectId: any) => String(subjectId) === String(id))) {
          data.teacherSubjectLinks.push({ teacherId: teacher.id, subjectId: String(id) });
        }
        teacher.assignedSubjectIds = assigned.filter((subjectId: any) => String(subjectId) !== String(id));
      });

      addDeletedArchiveEntry(db, 'subject', `Fənn: ${subject.name}`, data, actorFrom(req, db));
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Delete subject error:', error);
    res.status(500).json({ error: 'Fənn silinərkən xəta baş verdi' });
  }
}

export function listTeachers(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const teachers = Object.values(db.teachers || {}).map((t: any) => {
      const {
        password: _,
        loginPasswordPlain: ____,
        passwordResetToken: __,
        passwordResetExpiry: ___,
        ...rest
      } = t;
      return {
        ...rest,
        role: getUserRole(t),
        isActive: t.isActive !== false,
        assignedCourses: normalizeAssignedCourses(t.assignedCourses),
        assignedSubjectIds: Array.isArray(t.assignedSubjectIds)
          ? t.assignedSubjectIds.map((item: any) => String(item)).filter(Boolean)
          : [],
      };
    });
    res.json(teachers);
  } catch (error) {
    console.error('List teachers error:', error);
    res.status(500).json({ error: 'Müəllim siyahısı yüklənərkən xəta baş verdi' });
  }
}

export async function createTeacher(req: Request, res: Response) {
  try {
    const { username, password, name, surname, title, rank, academicDegree, kafedra, email, phone, isAdmin, isInspector, isSeniorTeacher, role, assignedCourses, assignedSubjectIds, rights } = req.body;

    if (!username || !password || !name || !surname || !title || !kafedra) {
      return res.status(400).json({ error: 'Zəhmət olmasa, bütün tələb olunan xanaları doldurun' });
    }
    const weakPassword = passwordProblem(password);
    if (weakPassword) return res.status(400).json({ error: weakPassword });

    const db = getDatabase();
    const normalizedKafedra = normalizeText(kafedra);

    if (!kafedraExists(normalizedKafedra, db)) {
      return res.status(400).json({ error: 'Kafedra tapılmadı' });
    }

    const normalizedUsername = normalizeText(username);
    if (isLoginTaken(db, normalizedUsername)) {
      return res.status(400).json({ error: 'Bu pasport ID ilə hesab artıq mövcuddur' });
    }

    const normalizedRole =
      role !== undefined
        ? normalizeRole(role)
        : isAdmin
          ? 'admin'
          : isInspector
            ? 'inspector'
            : 'teacher';
    if (normalizedRole === 'teacher') {
      const duplicate = findTeacherWithSameFullName(db, normalizeText(name), normalizeText(surname));
      if (duplicate) {
        return res.status(400).json({
          error: `Bu ad və soyadla müəllim artıq var (${duplicate.username}). İdxalda qarışıqlıq yaranmaması üçün eyni adlı iki müəllim hesabı qəbul edilmir.`,
        });
      }
    }

    const normalizedAssignedCourses =
      normalizedRole === 'inspector' || normalizedRole === 'teacher' ? normalizeAssignedCourses(assignedCourses) : [];
    const normalizedAssignedSubjectIds = normalizeAssignedSubjectIds(
      assignedSubjectIds,
      db,
      normalizedKafedra
    );
    // Rights of its own, or (none sent) the position's.
    const ownRights = normalizeRights(rights, normalizedRole);
    const editor = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    const refused = authorizeRightGrant(db, editor, normalizedRole, title, ownRights);
    if (refused) return res.status(403).json({ error: refused });

    const now = new Date().toISOString();
    const hashedPassword = await hashPassword(password);
    const id = randomUUID();

    const teacher = {
      id,
      username: normalizedUsername,
      password: hashedPassword,
      name: normalizeText(name),
      surname: normalizeText(surname),
      title: normalizeText(title),
      rank: rank ? normalizeText(rank) : '',
      academicDegree: academicDegree ? normalizeText(academicDegree) : '',
      kafedra: normalizedKafedra,
      email: email ? normalizeText(email).toLowerCase() : undefined,
      phone: phone ? normalizeText(phone) : undefined,
      isAdmin: normalizedRole === 'admin',
      isInspector: normalizedRole === 'inspector',
      ...(normalizedRole === 'teacher' && isSeniorTeacherInput(role, isSeniorTeacher) ? { isSeniorTeacher: true } : {}),
      assignedCourses: normalizedAssignedCourses,
      assignedSubjectIds: normalizedAssignedSubjectIds,
      ...(ownRights ? { rights: ownRights } : {}),
      failedLoginAttempts: 0,
      lockedUntil: null,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    };

    // Re-checked inside the updater: another request may have taken the name while bcrypt was hashing.
    let usernameTaken = false;
    let emailTaken = false;
    let nameTaken = false;
    await updateDatabase((db) => {
      usernameTaken = isLoginTaken(db, normalizedUsername);
      emailTaken = isEmailTaken(db, email, id);
      nameTaken = normalizedRole === 'teacher' && Boolean(findTeacherWithSameFullName(db, teacher.name, teacher.surname));
      if (usernameTaken || emailTaken || nameTaken) return;
      db.teachers[id] = teacher;
      linkScheduleTeachers(db);
    });
    if (nameTaken) return res.status(400).json({ error: 'Bu ad və soyadla müəllim artıq var. İdxalda qarışıqlıq yaranmaması üçün ad və soyad fərqli olmalıdır.' });
    if (emailTaken) return res.status(400).json({ error: 'Bu e-poçt ünvanı başqa hesaba məxsusdur' });
    if (usernameTaken) {
      return res.status(400).json({ error: 'Bu pasport ID ilə hesab artıq mövcuddur' });
    }

    const { password: _, ...teacherWithoutPassword } = teacher;
    res.status(201).json(teacherWithoutPassword);
  } catch (error) {
    console.error('Create teacher error:', error);
    res.status(500).json({ error: 'Müəllim yaradılarkən xəta baş verdi' });
  }
}

export async function updateTeacher(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const { username, password, name, surname, title, rank, academicDegree, kafedra, email, phone, isAdmin, isInspector, role, assignedCourses, assignedSubjectIds, rights } = req.body;

    const db = getDatabase();
    const teacher = db.teachers[id];

    if (!teacher) {
      return res.status(404).json({ error: 'Müəllim tapılmadı' });
    }

    const normalizedUsername = username ? normalizeText(username) : '';
    if (normalizedUsername && isLoginTaken(db, normalizedUsername, id)) {
      return res.status(400).json({ error: 'Bu pasport ID ilə hesab artıq mövcuddur' });
    }

    if (kafedra) {
      const normalizedKafedra = normalizeText(kafedra);
      if (!kafedraExists(normalizedKafedra, db)) {
        return res.status(400).json({ error: 'Kafedra tapılmadı' });
      }
    }

    const targetRole =
      role !== undefined
        ? normalizeRole(role)
        : isAdmin !== undefined
          ? (isAdmin ? 'admin' : 'teacher')
          : isInspector !== undefined
            ? (isInspector ? 'inspector' : getUserRole(teacher))
            : getUserRole(teacher);
    if (teacher.isAdmin && targetRole !== 'admin') {
      if (id === req.teacher?.id) {
        return res.status(400).json({ error: 'Öz admin səlahiyyətinizi ləğv edə bilməzsiniz' });
      }
      if (countAdmins(db, id) === 0) {
        return res.status(400).json({ error: 'Sistemdə ən azı bir admin qalmalıdır' });
      }
    }

    const nextName = name ? normalizeText(name) : teacher.name;
    const nextSurname = surname ? normalizeText(surname) : teacher.surname;
    if (targetRole === 'teacher') {
      const duplicate = findTeacherWithSameFullName(db, nextName, nextSurname, id);
      if (duplicate) {
        return res.status(400).json({
          error: `Bu ad və soyadla müəllim artıq var (${duplicate.username}). İdxalda qarışıqlıq yaranmaması üçün eyni adlı iki müəllim hesabı qəbul edilmir.`,
        });
      }
    }

    const normalizedAssignedCourses =
      targetRole === 'inspector' || targetRole === 'teacher'
        ? normalizeAssignedCourses(
            assignedCourses !== undefined ? assignedCourses : teacher.assignedCourses
          )
        : [];
    const nextKafedra = kafedra ? normalizeText(kafedra) : teacher.kafedra;
    const normalizedAssignedSubjectIds = normalizeAssignedSubjectIds(
      assignedSubjectIds !== undefined ? assignedSubjectIds : teacher.assignedSubjectIds,
      db,
      nextKafedra
    );

    // The account's own rights: sent (null gives the position's back), kept, or dropped with a new role
    // (another role's sections do not carry over).
    const roleChanged = getUserRole(teacher) !== targetRole;
    const nextRights = rights !== undefined
      ? normalizeRights(rights, targetRole)
      : roleChanged ? null : normalizeRights(teacher.rights, targetRole);
    const nextTitle = title ? normalizeText(title) : teacher.title;
    const editor = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    const refused = authorizeRightGrant(db, editor, targetRole, nextTitle, nextRights);
    if (refused) return res.status(403).json({ error: refused });

    if (password) {
      const weakPassword = passwordProblem(password);
      if (weakPassword) return res.status(400).json({ error: weakPassword });
    }
    const hashedPassword = password ? await hashPassword(password) : teacher.password;

    let usernameTaken = false;
    let emailTaken = false;
    let lastAdmin = false;
    let nameTaken = false;
    await updateDatabase((db) => {
      const target = db.teachers[id];
      if (!target) return;
      usernameTaken = Boolean(normalizedUsername) && isLoginTaken(db, normalizedUsername, id);
      emailTaken = isEmailTaken(db, email, id);
      // Checked again here: password hashing above gives another admin time to demote someone too.
      lastAdmin = Boolean(target.isAdmin) && targetRole !== 'admin' && countAdmins(db, id) === 0;
      nameTaken = targetRole === 'teacher' && Boolean(findTeacherWithSameFullName(db, nextName, nextSurname, id));
      if (usernameTaken || emailTaken || lastAdmin || nameTaken) return;
      // Resolve legacy labels before changing the account. Existing links survive all name changes.
      linkScheduleTeachers(db);
      const credentialsChanged = Boolean(password || (normalizedUsername && normalizedUsername !== normalizeText(target.username)));
      // The UI caches role and inspector courses from login, so a change there must start a new session.
      const nextSeniorTeacher =
        targetRole === 'teacher'
          ? (req.body.role !== undefined || req.body.isSeniorTeacher !== undefined
              ? isSeniorTeacherInput(req.body.role, req.body.isSeniorTeacher)
              : Boolean(target.isSeniorTeacher))
          : false;
      const accessChanged =
        getUserRole(target) !== targetRole ||
        Boolean(target.isSeniorTeacher) !== nextSeniorTeacher ||
        JSON.stringify(normalizeAssignedCourses(target.assignedCourses)) !== JSON.stringify(normalizedAssignedCourses);

      // Update display labels only on this account's lessons; ownership stays on the stored IDs.
      const nameChanged = normalizePersonName(target.name) !== normalizePersonName(nextName)
        || normalizePersonName(target.surname) !== normalizePersonName(nextSurname);
      if (nameChanged && getUserRole(target) === 'teacher' && targetRole === 'teacher') {
        const before = { name: target.name, surname: target.surname };
        const after = { name: nextName, surname: nextSurname };
        scheduleRowsIncludingArchive(db).forEach((lesson: any) => {
          const renamed = lesson.teacherIds?.includes(id) ? replaceTeacherNameInText(lesson.teacher, before, after) : lesson.teacher;
          if (renamed !== lesson.teacher) {
            lesson.teacher = renamed;
            lesson.updatedAt = new Date().toISOString();
          }
          // The name a rejected hand-over restores must follow the rename too.
          if (lesson.replacedTeacher && lesson.replacedTeacherIds?.includes(id)) {
            const original = replaceTeacherNameInText(lesson.replacedTeacher, before, after);
            if (original !== lesson.replacedTeacher) {
              lesson.replacedTeacher = original;
              lesson.updatedAt = new Date().toISOString();
            }
          }
        });
      }

      target.username = normalizedUsername || target.username;
      target.password = hashedPassword;
      target.name = nextName;
      target.surname = nextSurname;
      target.title = title ? normalizeText(title) : target.title;
      target.rank = rank !== undefined ? normalizeText(rank) : target.rank;
      target.academicDegree = academicDegree !== undefined ? normalizeText(academicDegree) : target.academicDegree;
      target.kafedra = kafedra ? normalizeText(kafedra) : target.kafedra;
      if (email !== undefined) target.email = email ? normalizeText(email).toLowerCase() : undefined;
      target.phone = phone ? normalizeText(phone) : target.phone;
      target.isAdmin = targetRole === 'admin';
      target.isInspector = targetRole === 'inspector';
      if (nextSeniorTeacher) target.isSeniorTeacher = true;
      else delete target.isSeniorTeacher;
      target.assignedCourses = normalizedAssignedCourses;
      target.assignedSubjectIds = normalizedAssignedSubjectIds;
      if (nextRights) target.rights = nextRights;
      else delete target.rights;
      if (credentialsChanged || accessChanged) {
        target.authVersion = Number(target.authVersion || 1) + 1;
      } else {
        target.authVersion = Number(target.authVersion || 1);
      }
      if (credentialsChanged) {
        target.failedLoginAttempts = 0;
        target.lockedUntil = null;
      }
      target.updatedAt = new Date().toISOString();
    });
    if (nameTaken) return res.status(400).json({ error: 'Bu ad və soyadla müəllim artıq var. İdxalda qarışıqlıq yaranmaması üçün ad və soyad fərqli olmalıdır.' });
    if (lastAdmin) return res.status(400).json({ error: 'Sistemdə ən azı bir admin qalmalıdır' });
    if (emailTaken) return res.status(400).json({ error: 'Bu e-poçt ünvanı başqa hesaba məxsusdur' });
    if (usernameTaken) {
      return res.status(400).json({ error: 'Bu pasport ID ilə hesab artıq mövcuddur' });
    }

    const updated = db.teachers[id];
    const { password: _, ...teacherWithoutPassword } = updated;
    res.json(teacherWithoutPassword);
  } catch (error) {
    console.error('Update teacher error:', error);
    res.status(500).json({ error: 'Müəllim məlumatları yenilənərkən xəta baş verdi' });
  }
}

// POST /admin/teachers/:id/deactivate and /reactivate. A deactivated account cannot sign in and
// its tokens stop working at once; the account, its lessons, records and history stay,
// and leadership can restore it.
async function setAccountActive(req: Request, res: Response, active: boolean) {
  try {
    const { id } = req.params;
    const db = getDatabase();
    const teacher = db.teachers[id];
    if (!teacher) return res.status(404).json({ error: 'Müəllim tapılmadı' });
    if (!active) {
      if (id === req.teacher?.id) return res.status(400).json({ error: 'Öz hesabınızı deaktiv edə bilməzsiniz' });
      if (teacher.isAdmin && teacher.isActive !== false && countAdmins(db, id) === 0) {
        return res.status(400).json({ error: 'Sistemdə ən azı bir aktiv admin qalmalıdır' });
      }
    }
    if ((teacher.isActive !== false) === active) return res.json({ success: true, isActive: active, unchanged: true });
    let lastAdmin = false;
    await updateDatabase((draft) => {
      const target = draft.teachers[id];
      if (!target) return;
      if (!active && target.isAdmin && countAdmins(draft, id) === 0) {
        lastAdmin = true;
        return;
      }
      target.isActive = active;
      // Every token of the account ends with the change (and a restored account starts fresh).
      target.authVersion = Number(target.authVersion || 1) + 1;
      target.updatedAt = new Date().toISOString();
    });
    if (lastAdmin) return res.status(400).json({ error: 'Sistemdə ən azı bir aktiv admin qalmalıdır' });
    await sessionStore.revokeUser(id, active ? 'account_reactivated' : 'account_deactivated');
    res.json({ success: true, isActive: active });
  } catch (error) {
    console.error('Set account active error:', error);
    res.status(500).json({ error: 'Hesabın vəziyyəti dəyişdirilmədi' });
  }
}

export const deactivateTeacher = (req: Request, res: Response) => setAccountActive(req, res, false);
export const reactivateTeacher = (req: Request, res: Response) => setAccountActive(req, res, true);

export async function deleteTeacher(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const db = getDatabase();
    const teacher = db.teachers[id];

    if (!teacher) {
      return res.status(404).json({ error: 'Müəllim tapılmadı' });
    }

    if (id === req.teacher?.id) {
      return res.status(400).json({ error: 'Öz hesabınızı silə bilməzsiniz' });
    }
    if (teacher.isAdmin && countAdmins(db, id) === 0) {
      return res.status(400).json({ error: 'Sistemdə ən azı bir admin qalmalıdır' });
    }

    let lastAdmin = false;
    await updateDatabase((db) => {
      if (db.teachers[id]?.isAdmin && countAdmins(db, id) === 0) {
        lastAdmin = true;
        return;
      }
      delete db.teachers[id];
    });
    if (lastAdmin) return res.status(400).json({ error: 'Sistemdə ən azı bir admin qalmalıdır' });

    res.json({ success: true });
  } catch (error) {
    console.error('Delete teacher error:', error);
    res.status(500).json({ error: 'Müəllim silinərkən xəta baş verdi' });
  }
}

// ---- Accounts from a file (POST /admin/teachers/import, /import/check) ----------------------------
// The rows are checked with the same rules as one account at a time; /check answers the check alone
// (the import dialog shows it, and the audit log does not count it as an import), and a real import
// writes every row or none.

const MAX_IMPORT_ROWS = 500;
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_FORMAT = /^\+?[0-9][0-9\s\-()]{6,24}$/;
const DEFAULT_TITLES = { teacher: 'Müəllim', inspector: 'İnspektor', admin: 'Administrator' } as const;

type ImportCheck = {
  index: number;
  errors: string[];
  // A kafedra the file names that does not exist yet (made when createKafedras is asked for).
  newKafedra?: string;
  account?: {
    username: string; password: string; name: string; surname: string; title: string; rank: string; academicDegree: string;
    kafedra: string; email?: string; phone?: string; role: 'admin' | 'teacher' | 'inspector'; assignedCourses: Array<{ course: number; team: number }>;
  };
};

function checkImportRows(db: ReturnType<typeof getDatabase>, rows: any[], createKafedras: boolean): ImportCheck[] {
  const seenLogins = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  const seenNames = new Map<string, number>();
  return rows.map((raw, index) => {
    const errors: string[] = [];
    const text = (value: unknown) => normalizeText(String(value ?? ''));
    const role = normalizeRole(raw?.role);
    const username = text(raw?.username);
    const password = String(raw?.password ?? '');
    const name = text(raw?.name);
    const surname = text(raw?.surname);
    const title = text(raw?.title) || DEFAULT_TITLES[role];
    const kafedra = text(raw?.kafedra) || (role === 'teacher' ? '' : 'General');
    const email = text(raw?.email).toLowerCase() || undefined;
    const phone = text(raw?.phone) || undefined;
    const assignedCourses = role === 'admin' ? [] : normalizeAssignedCourses(raw?.assignedCourses);

    if (username.length < 3 || username.length > 50) errors.push('Pasport ID 3–50 simvol olmalıdır');
    else if (isLoginTaken(db, username)) errors.push(`Bu pasport ID artıq sistemdə var: ${username}`);
    else if (seenLogins.has(loginKey(username))) errors.push(`Pasport ID faylda təkrarlanır (${seenLogins.get(loginKey(username))! + 1}-ci sətir)`);
    const weak = passwordProblem(password);
    if (weak) errors.push(weak);
    if (name.length < 2 || name.length > 50) errors.push('Ad 2–50 simvol olmalıdır');
    if (surname.length < 2 || surname.length > 50) errors.push('Soyad 2–50 simvol olmalıdır');
    if (title.length < 2 || title.length > 100) errors.push('Vəzifə 2–100 simvol olmalıdır');
    let newKafedra: string | undefined;
    if (kafedra.length < 2) errors.push('Kafedra göstərilməyib');
    else if (!kafedraExists(kafedra, db)) {
      if (createKafedras) newKafedra = kafedra;
      else errors.push(`Kafedra tapılmadı: ${kafedra}`);
    }
    if (email && !EMAIL_FORMAT.test(email)) errors.push('E-poçt düzgün deyil');
    else if (email && isEmailTaken(db, email, '')) errors.push('Bu e-poçt başqa hesaba məxsusdur');
    else if (email && seenEmails.has(email)) errors.push('E-poçt faylda təkrarlanır');
    if (phone && !PHONE_FORMAT.test(phone)) errors.push('Telefon düzgün deyil');
    if (role === 'inspector' && assignedCourses.length === 0) errors.push('İnspektor üçün kurs göstərilməyib');
    if (role === 'teacher' && name && surname) {
      // Lessons reach a teacher by the full name, so a namesake is refused here as one at a time.
      const duplicate = findTeacherWithSameFullName(db, name, surname);
      const nameKey = teacherNameKeys({ name, surname })[0] || '';
      if (duplicate) errors.push(`Bu ad və soyadla müəllim artıq var (${duplicate.username})`);
      else if (nameKey && seenNames.has(nameKey)) errors.push(`Eyni ad və soyad faylda təkrarlanır (${seenNames.get(nameKey)! + 1}-ci sətir)`);
      if (nameKey && !seenNames.has(nameKey)) seenNames.set(nameKey, index);
    }
    if (username && !seenLogins.has(loginKey(username))) seenLogins.set(loginKey(username), index);
    if (email && !seenEmails.has(email)) seenEmails.set(email, index);
    return {
      index,
      errors,
      newKafedra,
      account: errors.length ? undefined : { username, password, name, surname, title, rank: text(raw?.rank), academicDegree: text(raw?.academicDegree), kafedra, email, phone, role, assignedCourses },
    };
  });
}

class ImportConflict extends Error {}

export function checkTeacherImport(req: Request, res: Response) {
  return importTeachers(req, res, true);
}

export async function importTeachers(req: Request, res: Response, checkOnly = false) {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
    if (!rows || rows.length === 0) return res.status(400).json({ error: 'İdxal üçün sətir yoxdur' });
    if (rows.length > MAX_IMPORT_ROWS) return res.status(400).json({ error: `Bir dəfəyə ən çox ${MAX_IMPORT_ROWS} hesab idxal etmək olar` });
    const createKafedras = req.body?.createKafedras === true;
    const checked = checkImportRows(getDatabase(), rows, createKafedras);
    const report = checked.map(({ index, errors, newKafedra }) => ({ index, errors, ...(newKafedra ? { newKafedra } : {}) }));
    if (checkOnly) return res.json({ rows: report });
    if (checked.some((row) => row.errors.length)) {
      return res.status(400).json({ error: 'Faylda xətalı sətirlər var: onları düzəldin və ya çıxarın', rows: report });
    }

    const now = new Date().toISOString();
    // The passwords are hashed three at a time (the hashing pool's workers): one by one, a staff list
    // of 130 took over half a minute; all at once would keep the pool from the sign-ins meanwhile.
    const hashes: string[] = new Array(checked.length);
    let next = 0;
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (next < checked.length) {
        const index = next++;
        hashes[index] = await hashPassword(checked[index].account!.password);
      }
    }));
    const accounts: Array<Record<string, any>> = [];
    for (const [index, row] of checked.entries()) {
      const account = row.account!;
      accounts.push({
        id: randomUUID(),
        username: account.username,
        password: hashes[index],
        name: account.name,
        surname: account.surname,
        title: account.title,
        rank: account.rank,
        academicDegree: account.academicDegree,
        kafedra: account.kafedra,
        email: account.email,
        phone: account.phone,
        isAdmin: account.role === 'admin',
        isInspector: account.role === 'inspector',
        assignedCourses: account.assignedCourses,
        assignedSubjectIds: [],
        failedLoginAttempts: 0,
        lockedUntil: null,
        authVersion: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    const kafedrasMade: string[] = [];
    await updateDatabase((draft) => {
      // Checked again under the write: another request may have taken a login meanwhile. Nothing is
      // changed before this check, so a conflict leaves the state as it was.
      if (checkImportRows(draft, rows, createKafedras).some((row) => row.errors.length)) throw new ImportConflict();
      draft.kafedras = Array.isArray(draft.kafedras) ? draft.kafedras : [];
      for (const row of checked) {
        const name = row.newKafedra;
        if (!name || kafedrasMade.includes(name)) continue;
        draft.kafedras.push({ id: randomUUID(), name, createdAt: now, updatedAt: now });
        kafedrasMade.push(name);
      }
      for (const account of accounts) draft.teachers[account.id] = account;
      linkScheduleTeachers(draft);
    });
    return res.status(201).json({ created: accounts.length, kafedrasCreated: kafedrasMade });
  } catch (error) {
    if (error instanceof ImportConflict) return res.status(409).json({ error: 'Hesablar bu arada dəyişib. Faylı yenidən yoxlayın.' });
    console.error('Import teachers error:', error);
    return res.status(500).json({ error: 'Hesablar idxal edilmədi' });
  }
}

// POST /admin/teachers/:id/sessions/end: every open session of the account ends at once (its tokens
// stop working); the account itself stays as it is.
export async function endTeacherSessions(req: Request, res: Response) {
  try {
    const { id } = req.params;
    if (id === req.teacher?.id) return res.status(400).json({ error: 'Öz sessiyanızı «Çıxış» ilə bağlayın' });
    const teacher = getDatabase().teachers?.[id];
    if (!teacher) return res.status(404).json({ error: 'Hesab tapılmadı' });
    await updateDatabase((draft) => {
      const target = draft.teachers[id];
      if (target) target.authVersion = Number(target.authVersion || 1) + 1;
    });
    await sessionStore.revokeUser(id, 'admin_forced_end');
    return res.json({ success: true });
  } catch (error) {
    console.error('End sessions error:', error);
    return res.status(500).json({ error: 'Sessiyalar bağlanmadı' });
  }
}
