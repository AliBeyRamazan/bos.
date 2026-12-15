// Journal cell validation, persistence with change tracking, filtered listing,
// and in-memory student/platoon and lesson-records indexes.
import { randomUUID } from 'crypto';
import { touchRecord, updateDatabase, type Database } from '../database/init.js';
import { journalRevision, structureRevision } from '../database/revision.js';
import { canModifyRecord, findStudent, getTeacherIdentity, type ViewerAccess } from '../security/accessControl.js';
import { subjectKey } from '../utils/subjectKey.js';
import {
  ATTENDANCE_STATUSES,
  FREE_WORK_QUESTION_COUNT,
  GRADE_MAX,
  GRADE_MIN,
  JOURNAL_READ_ONLY,
  PRESENT_STATUS,
} from './constants.js';
import { academyDay } from './dates.js';
import {
  LESSON_KIND_LABELS,
  attendanceLessonKind,
  gradeLessonKind,
  gradedKindsMatch,
  normalizeLessonKind,
  recordLessonKind,
  type LessonKind,
} from './lessonKinds.js';

type AnyRecord = Record<string, any>;

export type JournalCell = {
  studentId: number;
  subject: unknown;
  course: number;
  team: number;
  date: string;
};

export type JournalActor = {
  readonly id?: string;
  readonly username?: string;
};

export type JournalErrorBody =
  | string
  | { readonly message: string; readonly code: string; readonly details?: unknown };

export type JournalError = {
  readonly ok: false;
  readonly status: 400 | 403 | 404 | 409 | 423;
  readonly error: JournalErrorBody;
};

export type JournalRecordOutcome<TRecord = AnyRecord> =
  | { readonly ok: true; readonly status: 200 | 201; readonly record: TRecord }
  | JournalError;

export type JournalDeleteOutcome =
  | { readonly ok: true; readonly status: 200 }
  | JournalError;

export type SaveLessonOutcome =
  | { readonly ok: true; readonly status: 200; readonly saved: number; readonly unchanged: number; readonly lockedAt: string }
  | JournalError;

export type RecordGradeInput = {
  readonly kind: 'grade';
  readonly studentId: unknown;
  readonly grade: unknown;
  readonly subject: unknown;
  readonly date?: unknown;
  readonly note?: unknown;
};

export type RecordAttendanceInput = {
  readonly kind: 'attendance';
  readonly studentId: unknown;
  readonly status: unknown;
  readonly subject: unknown;
  readonly date?: unknown;
  readonly lessonType?: unknown;
};

export type RecordJournalInput = RecordGradeInput | RecordAttendanceInput;

export type UpdateGradeInput = {
  readonly kind: 'grade';
  readonly id: string;
  readonly grade?: unknown;
  readonly note?: unknown;
};

export type UpdateAttendanceInput = {
  readonly kind: 'attendance';
  readonly id: string;
  readonly status: unknown;
  readonly lessonType?: unknown;
};

export type UpdateJournalInput = UpdateGradeInput | UpdateAttendanceInput;

export type RemoveJournalInput = {
  readonly kind: 'grade' | 'attendance';
  readonly id: string;
};

export type SaveLessonInput = {
  readonly subject: unknown;
  readonly date: unknown;
  readonly lessonKind: unknown;
  readonly entries: unknown;
};

export type JournalListFilter = {
  readonly studentId?: unknown;
  readonly course?: unknown;
  readonly team?: unknown;
  readonly subject?: unknown;
  readonly date?: unknown;
};

export type LessonRecordsIndexOptions = {
  readonly from: string;
  readonly to: string;
  readonly lockedOnly?: boolean;
};

export type LessonRecordsLookup = {
  hasRecords(lesson: AnyRecord): boolean;
};

const NOTE_TEXT_LIMIT = 500;
const NOTE_ANSWERS_LIMIT = 50;
// A grade is a lesson's (regular) or a free-work entry; any other spelling would open a second
// cell next to a locked one.
const GRADE_ENTRY_TYPES = ['regular', 'free-work'];
// A platoon, or a lecture's birləşmə of several platoons.
const MAX_LESSON_ENTRIES = 400;
const MAX_KEPT_LESSON_INDEXES = 20;

const GRADE_NEEDS_PRESENCE = 'Dərsdə iştirak etməyən kursanta qiymət yazılmır';
const PRESENCE_HAS_GRADE = 'Bu kursantın həmin dərsdə qiyməti var: iştirak etməyib kimi qeyd etmək olmaz';

const isoDay = (value: unknown) => String(value || '').slice(0, 10);

function shortText(value: unknown, limit: number) {
  return String(value ?? '').trim().slice(0, limit);
}

// A record without a date belongs to the academy's day (Baku time), whatever the server's timezone.
function normalizeDate(value: unknown) {
  const text = String(value || '').trim();
  return text ? text.slice(0, 10) : academyDay(new Date());
}

function getEntryType(record: any) {
  const note = record?.note && typeof record.note === 'object' ? record.note : {};
  return String(note.entryType || 'regular').trim() || 'regular';
}

export function isFreeWorkGrade(record: any) {
  return getEntryType(record) === 'free-work';
}

function isLockedGrade(record: any) {
  const note = record?.note && typeof record.note === 'object' ? record.note : {};
  return Boolean(record?.lockedAt || note.lockedAt);
}

// The course/team a record was made in. Grades and new attendance rows store it, so a cadet's
// history stays with the course it belongs to after promotion; older attendance rows fall back to
// the cadet's current course/team.
export function recordCourseTeam(record: any, student?: any) {
  const course = Number(record?.courseId ?? record?.course);
  const team = Number(record?.teamId ?? record?.team);
  return {
    course: Number.isFinite(course) && course > 0 ? course : Number(student?.course),
    team: Number.isFinite(team) && team > 0 ? team : Number(student?.team),
  };
}

function personDisplayName(teacher: any, fallback = '') {
  const fullName = `${String(teacher?.name || '').trim()} ${String(teacher?.surname || '').trim()}`.trim();
  return fullName || String(teacher?.username || fallback || '').trim();
}

// Logins are passport numbers: teachers get records without other users' login IDs.
export function withoutLoginIds(record: AnyRecord) {
  if (!record || typeof record !== 'object') return record;
  const {
    createdByUsername: _created,
    updatedByUsername: _updated,
    resolvedByUsername: _resolved,
    targetTeacherUsername: _target,
    ...rest
  } = record;
  return rest;
}

// A grade or attendance row for a teacher: its "teacher" field is the author's login, so the author
// is named instead.
function journalRecordForTeacher(record: AnyRecord, teachers?: Record<string, AnyRecord>) {
  if (!record || typeof record !== 'object') return record;
  const { teacher: _login, ...rest } = withoutLoginIds(record);
  if (!rest.teacherName) {
    const author = record.createdById ? teachers?.[record.createdById] : undefined;
    const fullName = `${String(author?.name || '').trim()} ${String(author?.surname || '').trim()}`.trim();
    if (fullName) rest.teacherName = fullName;
  }
  return rest;
}

function forViewer(db: AnyRecord, viewer: ViewerAccess, record: AnyRecord) {
  return viewer.isTeacher ? journalRecordForTeacher(record, db.teachers) : record;
}

// Grade notes are free-form JSON from the client; keep only the known fields and bound their size,
// so a single request cannot store megabytes of text in the journal. When a record was saved and
// locked is the server's to say: the client's times are not kept.
function sanitizeGradeNote(note: unknown): AnyRecord | undefined {
  if (!note || typeof note !== 'object' || Array.isArray(note)) return undefined;
  const source = note as AnyRecord;
  const result: AnyRecord = {};
  if (source.entryType !== undefined) result.entryType = shortText(source.entryType, 30);
  // The lesson kind of the grade's cell, under its journal label ("Kollokvium").
  const kind = recordLessonKind(source.lessonType);
  if (kind) result.lessonType = LESSON_KIND_LABELS[kind];
  if (Array.isArray(source.answers)) {
    result.answers = source.answers.slice(0, NOTE_ANSWERS_LIMIT).map((answer: unknown) =>
      typeof answer === 'number' && Number.isFinite(answer) ? answer : shortText(answer, 10)
    );
  }
  if (source.totalScore !== undefined && Number.isFinite(Number(source.totalScore))) {
    result.totalScore = Number(source.totalScore);
  }
  for (const key of ['comment', 'topic']) {
    if (source[key] !== undefined) result[key] = shortText(source[key], NOTE_TEXT_LIMIT);
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

// The spelling a new record gets: the schedule's spelling of that subject (or the subject list's),
// because the journal asks for its records by the scheduled spelling.
export function canonicalSubject(
  db: AnyRecord,
  viewer: ViewerAccess | null,
  course: unknown,
  team: unknown,
  subject: unknown,
) {
  const given = String(subject ?? '').trim();
  const ownLesson = viewer?.isTeacher ? viewer.scheduledSubject(course, team, given) : undefined;
  if (ownLesson) return ownLesson;
  const key = subjectKey(given);
  let scheduled = '';
  for (const lesson of db.schedule || []) {
    if (Number(lesson?.course) !== Number(course) || Number(lesson?.team) !== Number(team)) continue;
    const spelling = String(lesson?.subject || '').trim();
    if (subjectKey(spelling) !== key) continue;
    if (spelling === given) return spelling;
    scheduled = scheduled || spelling;
  }
  if (scheduled) return scheduled;
  const listed = (db.subjects || [])
    .map((item: AnyRecord) => String(item?.name || '').trim())
    .find((name: string) => name && subjectKey(name) === key);
  return listed || given.replace(/\s+/g, ' ');
}

// Records that do not name their course/team (older attendance) belong to the cadet's day anywhere.
function sameCourseTeam(record: AnyRecord, cell: JournalCell) {
  const course = record?.courseId;
  const team = record?.teamId;
  return (course === undefined || course === null || course === '' || Number(course) === cell.course)
    && (team === undefined || team === null || team === '' || Number(team) === cell.team);
}

function inCell(record: AnyRecord, cell: JournalCell) {
  return Boolean(record)
    && Number(record.studentId) === cell.studentId
    && isoDay(record.date) === cell.date
    && subjectKey(record.subject) === subjectKey(cell.subject)
    && sameCourseTeam(record, cell);
}

// The lesson grades of a cell. Without a kind: those of every graded kind (an older request that
// did not say which lesson it meant). A lecture has no grades.
export function cellGrades(grades: AnyRecord[] | undefined, cell: JournalCell, kind?: LessonKind) {
  if (kind === 'lecture') return [];
  return (grades || []).filter(
    (grade) => inCell(grade, cell) && !isFreeWorkGrade(grade) && gradedKindsMatch(gradeLessonKind(grade), kind),
  );
}

// The attendance rows of a cell: the lecture's, one graded kind's, or (without a kind) any graded kind's.
export function cellAttendance(attendance: AnyRecord[] | undefined, cell: JournalCell, kind?: LessonKind) {
  return (attendance || []).filter((record) => {
    if (!inCell(record, cell)) return false;
    const own = attendanceLessonKind(record.lessonType);
    return kind ? own === kind : own !== 'lecture';
  });
}

// The free-work entry a cadet handed in on a day.
function freeWorkEntries(grades: AnyRecord[] | undefined, cell: JournalCell) {
  return (grades || []).filter((grade) => inCell(grade, cell) && isFreeWorkGrade(grade));
}

function cellOf(record: AnyRecord, student: AnyRecord | null): JournalCell {
  const { course, team } = recordCourseTeam(record, student);
  return {
    studentId: Number(record.studentId),
    subject: record.subject,
    course,
    team,
    date: normalizeDate(record.date),
  };
}

// The lesson a grade belongs to: a lesson day, or (free work) any lesson of the subject.
function lessonDateFor(grade: any) {
  return getEntryType(grade) === 'free-work' ? undefined : grade.date;
}

// Whether the viewer may see a grade. Admins: all. Inspectors: grades made in their courses, and
// the whole history of the cadets currently in them. Teachers: grades of their own lessons and the
// grades they entered themselves.
export function canViewGrade(viewer: ViewerAccess, grade: any, student: any) {
  if (viewer.isAdmin) return true;
  const { course, team } = recordCourseTeam(grade, student);
  if (viewer.isInspector) {
    return viewer.managesTeam(course, team) || Boolean(student && viewer.managesTeam(student.course, student.team));
  }
  if (!grade?.subject) return false;
  return viewer.hasLesson(course, team, grade.subject, lessonDateFor(grade))
    || (Boolean(grade.createdById) && grade.createdById === viewer.id);
}

// Same rules as grades: admins see all, inspectors their courses (and the history of the cadets in
// them), teachers their own lessons and the rows they entered.
export function canViewAttendance(viewer: ViewerAccess, record: any, student: any) {
  if (viewer.isAdmin) return true;
  const { course, team } = recordCourseTeam(record, student);
  if (viewer.isInspector) {
    return viewer.managesTeam(course, team) || Boolean(student && viewer.managesTeam(student.course, student.team));
  }
  if (!record?.subject) return false;
  return viewer.hasLesson(course, team, record.subject, record.date)
    || (Boolean(record.createdById) && record.createdById === viewer.id);
}

// In-memory student/platoon and lesson-records indexes; self-validated against db identity,
// journal/structure revisions, and underlying array references and lengths.

type ByStudent = Map<number, Map<string, AnyRecord>>;
type ByPlatoon = Map<string, Map<string, AnyRecord>>;

type StudentIndexEntry = {
  revision: number;
  structure: number;
  db: AnyRecord;
  gradesArray: unknown;
  gradesLength: number;
  attendanceArray: unknown;
  attendanceLength: number;
  studentsArray: unknown;
  studentsLength: number;
  grades: ByStudent;
  attendance: ByStudent;
  students: Map<number, AnyRecord>;
  gradesByPlatoon: ByPlatoon;
  attendanceByPlatoon: ByPlatoon;
};

type InternalLessonRecordsIndex = LessonRecordsLookup & {
  addGrade(grade: AnyRecord): void;
  addMark(record: AnyRecord): void;
};

type LessonIndexEntry = {
  revision: number;
  structure: number;
  db: AnyRecord;
  gradesArray: unknown;
  gradesLength: number;
  attendanceArray: unknown;
  attendanceLength: number;
  scheduleArray: unknown;
  scheduleLength: number;
  studentsArray: unknown;
  studentsLength: number;
  index: InternalLessonRecordsIndex;
};

let keptStudentIndex: StudentIndexEntry | null = null;
const keptLessonIndexes = new Map<string, LessonIndexEntry>();

function addToStudentMap(byStudent: ByStudent, record: AnyRecord) {
  const id = Number(record?.studentId);
  if (!Number.isFinite(id)) return;
  let own = byStudent.get(id);
  if (!own) {
    own = new Map();
    byStudent.set(id, own);
  }
  own.set(String(record.id), record);
}

function groupByStudent(records: AnyRecord[] | undefined) {
  const byStudent: ByStudent = new Map();
  for (const record of records || []) addToStudentMap(byStudent, record);
  return byStudent;
}

function addToPlatoonMap(byPlatoon: ByPlatoon, record: AnyRecord, students: Map<number, AnyRecord>) {
  const place = recordCourseTeam(record, students.get(Number(record?.studentId)));
  const key = `${place.course}:${place.team}`;
  let own = byPlatoon.get(key);
  if (!own) {
    own = new Map();
    byPlatoon.set(key, own);
  }
  own.set(String(record.id), record);
}

function groupByPlatoon(records: AnyRecord[] | undefined, students: Map<number, AnyRecord>) {
  const byPlatoon: ByPlatoon = new Map();
  for (const record of records || []) addToPlatoonMap(byPlatoon, record, students);
  return byPlatoon;
}

function isStudentIndexFresh(entry: StudentIndexEntry, db: AnyRecord) {
  return entry.db === db
    && entry.revision === journalRevision()
    && entry.structure === structureRevision()
    && entry.gradesArray === db.grades
    && entry.gradesLength === (db.grades || []).length
    && entry.attendanceArray === db.attendance
    && entry.attendanceLength === (db.attendance || []).length
    && entry.studentsArray === db.students
    && entry.studentsLength === (db.students || []).length;
}

function currentStudentIndex(db: AnyRecord): StudentIndexEntry {
  if (keptStudentIndex && isStudentIndexFresh(keptStudentIndex, db)) return keptStudentIndex;
  const students = new Map<number, AnyRecord>((db.students || []).map((student: AnyRecord) => [Number(student.id), student]));
  keptStudentIndex = {
    revision: journalRevision(),
    structure: structureRevision(),
    db,
    gradesArray: db.grades,
    gradesLength: (db.grades || []).length,
    attendanceArray: db.attendance,
    attendanceLength: (db.attendance || []).length,
    studentsArray: db.students,
    studentsLength: (db.students || []).length,
    grades: groupByStudent(db.grades),
    attendance: groupByStudent(db.attendance),
    students,
    gradesByPlatoon: groupByPlatoon(db.grades, students),
    attendanceByPlatoon: groupByPlatoon(db.attendance, students),
  };
  return keptStudentIndex;
}

const NONE: AnyRecord[] = [];

/** A cadet's grades (free work included), in the journal's order. */
export function gradesOf(db: AnyRecord, studentId: unknown): Iterable<AnyRecord> {
  return currentStudentIndex(db).grades.get(Number(studentId))?.values() || NONE;
}

/** A cadet's attendance marks, in the journal's order. */
export function attendanceOf(db: AnyRecord, studentId: unknown): Iterable<AnyRecord> {
  return currentStudentIndex(db).attendance.get(Number(studentId))?.values() || NONE;
}

function platoonRecords(
  db: AnyRecord,
  collection: 'grades' | 'attendance',
  course: unknown,
  team: unknown,
): Iterable<AnyRecord> {
  const index = currentStudentIndex(db);
  return (collection === 'grades' ? index.gradesByPlatoon : index.attendanceByPlatoon)
    .get(`${Number(course)}:${Number(team)}`)
    ?.values() || NONE;
}

function isLessonIndexFresh(entry: LessonIndexEntry, db: AnyRecord) {
  return entry.db === db
    && entry.revision === journalRevision()
    && entry.structure === structureRevision()
    && entry.gradesArray === db.grades
    && entry.gradesLength === (db.grades || []).length
    && entry.attendanceArray === db.attendance
    && entry.attendanceLength === (db.attendance || []).length
    && entry.scheduleArray === db.schedule
    && entry.scheduleLength === (db.schedule || []).length
    && entry.studentsArray === db.students
    && entry.studentsLength === (db.students || []).length;
}

function buildLessonRecordsIndex(db: AnyRecord, options: LessonRecordsIndexOptions): InternalLessonRecordsIndex {
  const { from, to, lockedOnly = false } = options;
  const students = new Map<number, AnyRecord>((db.students || []).map((student: AnyRecord) => [Number(student.id), student]));
  // Few distinct subjects, many records: the normalized subject is computed once per spelling.
  const subjectKeys = new Map<string, string>();
  const keyOfSubject = (value: unknown) => {
    const text = String(value || '');
    let key = subjectKeys.get(text);
    if (key === undefined) {
      key = subjectKey(text);
      subjectKeys.set(text, key);
    }
    return key;
  };
  const dayKey = (course: unknown, team: unknown, subject: unknown, day: string) =>
    `${Number(course)}:${Number(team)}:${keyOfSubject(subject)}:${day}`;

  const recorded = new Map<string, { lecture: boolean; anyGraded: boolean; kinds: Set<LessonKind> }>();
  const entryFor = (record: AnyRecord) => {
    const day = isoDay(record.date);
    if (!day || day < from || day > to) return null;
    const student = students.get(Number(record.studentId));
    const key = dayKey(record.courseId ?? student?.course, record.teamId ?? student?.team, record.subject, day);
    let entry = recorded.get(key);
    if (!entry) {
      entry = { lecture: false, anyGraded: false, kinds: new Set<LessonKind>() };
      recorded.set(key, entry);
    }
    return entry;
  };
  const addGrade = (grade: AnyRecord) => {
    if (!grade || isFreeWorkGrade(grade) || (lockedOnly && !isLockedGrade(grade))) return;
    const kind = gradeLessonKind(grade);
    if (kind === 'lecture') return;
    const entry = entryFor(grade);
    if (!entry) return;
    if (kind) entry.kinds.add(kind);
    else entry.anyGraded = true;
  };
  const addMark = (record: AnyRecord) => {
    if (!record || (lockedOnly && !record.lockedAt)) return;
    const entry = entryFor(record);
    if (!entry) return;
    const kind = attendanceLessonKind(record.lessonType);
    if (kind === 'lecture') entry.lecture = true;
    else entry.kinds.add(kind);
  };
  for (const grade of db.grades || []) addGrade(grade);
  for (const record of db.attendance || []) addMark(record);

  // The graded kinds the timetable has on each lesson day.
  const scheduledKinds = new Map<string, Set<LessonKind>>();
  for (const lesson of db.schedule || []) {
    const day = isoDay(lesson?.date);
    if (!day || day < from || day > to) continue;
    const kind = normalizeLessonKind(lesson.lessonKind);
    if (!kind || kind === 'lecture') continue;
    const key = dayKey(lesson.course, lesson.team, lesson.subject, day);
    scheduledKinds.set(key, (scheduledKinds.get(key) || new Set<LessonKind>()).add(kind));
  }

  return {
    addGrade,
    addMark,
    hasRecords(lesson: AnyRecord) {
      const key = dayKey(lesson?.course, lesson?.team, lesson?.subject, isoDay(lesson?.date));
      const entry = recorded.get(key);
      if (!entry) return false;
      const kind = normalizeLessonKind(lesson?.lessonKind);
      if (!kind) return entry.lecture || entry.anyGraded || entry.kinds.size > 0;
      if (kind === 'lecture') return entry.lecture;
      if (entry.anyGraded || entry.kinds.has(kind)) return true;
      const scheduled = scheduledKinds.get(key);
      return [...entry.kinds].some((recordedKind) => !scheduled?.has(recordedKind));
    },
  };
}

/** Which timetable lessons have journal records within [from, to]. Cached and kept in sync by Journal writes. */
export function lessonRecordsIndex(db: AnyRecord, options: LessonRecordsIndexOptions): LessonRecordsLookup {
  const key = `${options.from}|${options.to}|${Boolean(options.lockedOnly)}`;
  const kept = keptLessonIndexes.get(key);
  if (kept && isLessonIndexFresh(kept, db)) return kept.index;
  const index = buildLessonRecordsIndex(db, options);
  if (keptLessonIndexes.size > MAX_KEPT_LESSON_INDEXES) keptLessonIndexes.clear();
  keptLessonIndexes.set(key, {
    revision: journalRevision(),
    structure: structureRevision(),
    db,
    gradesArray: db.grades,
    gradesLength: (db.grades || []).length,
    attendanceArray: db.attendance,
    attendanceLength: (db.attendance || []).length,
    scheduleArray: db.schedule,
    scheduleLength: (db.schedule || []).length,
    studentsArray: db.students,
    studentsLength: (db.students || []).length,
    index,
  });
  return index;
}

// Runs updateDatabase(..., { recordsOnly: true }) and incrementally syncs fresh student/platoon
// and lesson-records indexes when records are added or updated in place.
async function persistJournalWrite(
  db: Database,
  mutate: (draft: Database) => { written?: { grades?: AnyRecord[]; attendance?: AnyRecord[] }; structural?: boolean } | void,
) {
  const revisionBefore = journalRevision();
  const freshStudent = keptStudentIndex && isStudentIndexFresh(keptStudentIndex, db) ? keptStudentIndex : null;
  const freshLessons: LessonIndexEntry[] = [];
  for (const kept of keptLessonIndexes.values()) {
    if (isLessonIndexFresh(kept, db)) freshLessons.push(kept);
  }

  let written: { grades?: AnyRecord[]; attendance?: AnyRecord[] } | undefined;
  let structural = false;
  let targetDb: Database | null = null;
  const write = updateDatabase((draft) => {
    targetDb = draft;
    const result = mutate(draft);
    if (result) {
      written = result.written;
      structural = Boolean(result.structural);
    }
  }, { recordsOnly: true });

  const nextRevision = revisionBefore + 1;
  const committedDb = targetDb as Database | null;
  if (!structural && written && committedDb && journalRevision() === nextRevision) {
    if (freshStudent && freshStudent.db === committedDb) {
      for (const grade of written.grades || []) {
        addToStudentMap(freshStudent.grades, grade);
        addToPlatoonMap(freshStudent.gradesByPlatoon, grade, freshStudent.students);
      }
      for (const mark of written.attendance || []) {
        addToStudentMap(freshStudent.attendance, mark);
        addToPlatoonMap(freshStudent.attendanceByPlatoon, mark, freshStudent.students);
      }
      freshStudent.revision = nextRevision;
      freshStudent.gradesArray = committedDb.grades;
      freshStudent.gradesLength = (committedDb.grades || []).length;
      freshStudent.attendanceArray = committedDb.attendance;
      freshStudent.attendanceLength = (committedDb.attendance || []).length;
      freshStudent.studentsArray = committedDb.students;
      freshStudent.studentsLength = (committedDb.students || []).length;
    }
    for (const kept of freshLessons) {
      if (kept.db !== committedDb) continue;
      for (const grade of written.grades || []) kept.index.addGrade(grade);
      for (const mark of written.attendance || []) kept.index.addMark(mark);
      kept.revision = nextRevision;
      kept.gradesArray = committedDb.grades;
      kept.gradesLength = (committedDb.grades || []).length;
      kept.attendanceArray = committedDb.attendance;
      kept.attendanceLength = (committedDb.attendance || []).length;
      kept.scheduleArray = committedDb.schedule;
      kept.scheduleLength = (committedDb.schedule || []).length;
      kept.studentsArray = committedDb.students;
      kept.studentsLength = (committedDb.students || []).length;
    }
  }

  await write;
}

// Whether a teacher may write records of this graded kind on that day: the timetable gives the
// lesson that kind, or a kollokvium is held in the slot of a seminar or practice. A day's records of
// the platoon are then all of one kind, so a saved seminar cannot gain a kollokvium (or a practice)
// beside it.
function gradedKindAllowed(
  db: Database,
  viewer: ViewerAccess,
  course: unknown,
  team: unknown,
  subject: unknown,
  date: string,
  kind: LessonKind,
  dayRecords?: { grades: AnyRecord[]; attendance: AnyRecord[] },
) {
  if (kind === 'lecture') return false;
  if (viewer.hasGradedKind(course, team, subject, date, kind)) return true;
  if (kind !== 'kollokvium' || !viewer.hasLessonOfKind(course, team, subject, date, 'graded')) return false;
  const wanted = subjectKey(subject);
  const sameLesson = (record: AnyRecord) => {
    if (String(record.date || '').slice(0, 10) !== date || subjectKey(record.subject) !== wanted) return false;
    const place = recordCourseTeam(record);
    return place.course === Number(course) && place.team === Number(team);
  };
  const otherGrade = (dayRecords?.grades || db.grades || []).some(
    (grade: AnyRecord) => sameLesson(grade) && !isFreeWorkGrade(grade) && (gradeLessonKind(grade) || 'seminar') !== 'kollokvium',
  );
  const otherMark = (dayRecords?.attendance || db.attendance || []).some(
    (mark: AnyRecord) => sameLesson(mark) && !['lecture', 'kollokvium'].includes(attendanceLessonKind(mark.lessonType)),
  );
  return !otherGrade && !otherMark;
}

function kindNotScheduled(kind: LessonKind) {
  return `Bu tarixdə bu fəndən «${LESSON_KIND_LABELS[kind]}» dərsiniz yoxdur`;
}

// A cell's attendance mark that says the cadet was not at the lesson.
function absenceInCell(db: Database, cell: JournalCell, kind: LessonKind | undefined) {
  if (!kind || kind === 'lecture') return null;
  return cellAttendance(db.attendance, cell, kind).find((mark) => String(mark.status || '').trim() !== PRESENT_STATUS) || null;
}

// A cell's grades: a cadet who has one was at the lesson.
function gradesInCell(db: Database, cell: JournalCell, kind: LessonKind) {
  return kind === 'lecture' ? [] : cellGrades(db.grades, cell, kind);
}

// A free work's score: the sum of its ten answers (each 0 or 1), or a total typed without them.
function freeWorkScore(grade: unknown, note: AnyRecord | undefined): { error: string } | { total: number; answers?: number[] } {
  const answers = note?.answers;
  if (Array.isArray(answers)) {
    if (answers.length !== FREE_WORK_QUESTION_COUNT || answers.some((answer) => answer !== 0 && answer !== 1)) {
      return { error: `Sərbəst işin ${FREE_WORK_QUESTION_COUNT} sualının hər birinə 0 və ya 1 yazılır` };
    }
    const total = (answers as number[]).reduce((sum, answer) => sum + answer, 0);
    if (Number(grade) !== total) return { error: 'Sərbəst işin balı cavabların cəmi ilə üst-üstə düşmür' };
    return { total, answers: answers as number[] };
  }
  const total = Number(grade);
  if (!Number.isInteger(total) || total < 0 || total > FREE_WORK_QUESTION_COUNT) {
    return { error: `Sərbəst işin balı 0-dan ${FREE_WORK_QUESTION_COUNT}-a qədər tam ədəd olmalıdır` };
  }
  return { total };
}

// What a grade's note says about the cell it goes to: a lesson grade or free work, and the kind of
// the lesson. Checked before anything is stored.
function readGradeNote(note: unknown):
  | { error: string }
  | { freeWork: boolean; entryTypeGiven: boolean; kind?: LessonKind } {
  const source = note && typeof note === 'object' && !Array.isArray(note) ? (note as AnyRecord) : {};
  const entryTypeGiven = source.entryType !== undefined && source.entryType !== null;
  if (entryTypeGiven && !GRADE_ENTRY_TYPES.includes(source.entryType)) {
    return { error: 'Qiymətin növü düzgün deyil' };
  }
  const freeWork = source.entryType === 'free-work';
  if (freeWork) return { freeWork, entryTypeGiven };
  const kindGiven = String(source.lessonType ?? '').trim() !== '';
  const kind = recordLessonKind(source.lessonType);
  if (kindGiven && !kind) return { error: 'Dərsin növü düzgün deyil' };
  if (kind === 'lecture') return { error: 'Mühazirədə qiymət yazılmır' };
  return { freeWork, entryTypeGiven, kind };
}

// The note a grade keeps: the client's fields, with the cell it belongs to (free work or the lesson
// kind) fixed by the server.
function noteForCell(note: AnyRecord | undefined, freeWork: boolean, kind: LessonKind | undefined) {
  if (!note) return kind ? { lessonType: LESSON_KIND_LABELS[kind] } : undefined;
  const result: AnyRecord = { ...note };
  if (freeWork) {
    result.entryType = 'free-work';
    delete result.lessonType;
  } else {
    if (result.entryType !== undefined) result.entryType = 'regular';
    if (kind) result.lessonType = LESSON_KIND_LABELS[kind];
    else delete result.lessonType;
  }
  return result;
}

// A teacher marks a lecture's attendance on a day of their lecture, a graded lesson's on a day of
// a lesson of that kind (a lesson the schedule gives no kind counts as any; a kollokvium may be held
// in a seminar's slot).
function attendanceLessonMissing(
  viewer: ViewerAccess,
  db: Database,
  course: unknown,
  team: unknown,
  subject: unknown,
  date: string,
  kind: LessonKind,
) {
  const lecture = kind === 'lecture';
  if (!viewer.hasLessonOfKind(course, team, subject, date, lecture ? 'lecture' : 'graded')) {
    if (!viewer.hasLesson(course, team, subject, date)) return 'Bu tarixdə bu fənn üzrə dərsiniz yoxdur';
    return lecture ? 'Bu tarixdə bu fəndən mühazirəniz yoxdur' : 'Bu tarixdə bu fəndən yalnız mühazirəniz var';
  }
  return lecture || gradedKindAllowed(db, viewer, course, team, subject, date, kind) ? null : kindNotScheduled(kind);
}

// A mark moves to another lesson kind only into an empty cell of a lesson the teacher has that day.
function attendanceKindChangeDenied(
  viewer: ViewerAccess,
  db: Database,
  record: AnyRecord,
  nextKind: LessonKind,
): JournalError | null {
  if (attendanceLessonKind(record.lessonType) === nextKind) return null;
  const cell = cellOf(record, findStudent(db, record.studentId));
  if (cellAttendance(db.attendance, cell, nextKind).some((item) => item.id !== record.id)) {
    return { ok: false, status: 409, error: 'Bu kursantın həmin dərs üzrə davamiyyət qeydi artıq var' };
  }
  const missing = viewer.isTeacher
    ? attendanceLessonMissing(viewer, db, cell.course, cell.team, cell.subject, cell.date, nextKind)
    : null;
  return missing ? { ok: false, status: 403, error: missing } : null;
}

// Only the lesson's teacher writes the journal, and only their own grades that are not yet locked;
// inspectors and leadership read it and approve corrections (requests.ts applies them).
function checkGradeChange(viewer: ViewerAccess, db: Database, grade: any, actor?: JournalActor): JournalError | null {
  const student = findStudent(db, grade.studentId);
  const { course, team } = recordCourseTeam(grade, student);
  if (viewer.isManager) return { ok: false, status: 403, error: JOURNAL_READ_ONLY };
  if (!grade.subject || !viewer.hasLesson(course, team, grade.subject, lessonDateFor(grade))) {
    return { ok: false, status: 403, error: 'Bu qiymət üçün giriş icazəniz yoxdur' };
  }
  if (!canModifyRecord(db, grade, actor?.id, actor?.username)) {
    return { ok: false, status: 403, error: 'Bu qiyməti dəyişmək üçün icazəniz yoxdur' };
  }
  if (isLockedGrade(grade)) {
    return { ok: false, status: 423, error: 'Bu qiymət artıq təsdiqlənib, düzəliş etmək mümkün deyil' };
  }
  return null;
}

function checkAttendanceChange(viewer: ViewerAccess, db: Database, record: any, actor?: JournalActor): JournalError | null {
  const student = findStudent(db, record.studentId);
  const { course, team } = recordCourseTeam(record, student);
  if (viewer.isManager) return { ok: false, status: 403, error: JOURNAL_READ_ONLY };
  if (!record.subject || !viewer.hasLesson(course, team, record.subject, record.date)) {
    return { ok: false, status: 403, error: 'Bu davamiyyət qeydi üçün giriş icazəniz yoxdur' };
  }
  if (!canModifyRecord(db, record, actor?.id, actor?.username)) {
    return { ok: false, status: 403, error: 'Bu davamiyyət qeydini dəyişmək üçün icazəniz yoxdur' };
  }
  if (record.lockedAt) {
    return { ok: false, status: 423, error: 'Bu davamiyyət qeydi artıq təsdiqlənib, düzəliş üçün sorğu göndərin' };
  }
  return null;
}

function parseOptionalInt(value: unknown): number | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  return parseInt(String(value), 10);
}

function parseOptionalNumber(value: unknown): number | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  return Number(value);
}

export function list(
  db: Database,
  viewer: ViewerAccess,
  collection: 'grades' | 'attendance',
  filter: JournalListFilter = {},
): AnyRecord[] {
  const wantedStudentId = parseOptionalInt(filter.studentId);
  const wantedCourse = parseOptionalNumber(filter.course);
  const wantedTeam = parseOptionalNumber(filter.team);
  const wantedSubject = filter.subject ? subjectKey(filter.subject) : '';
  const wantedDate = filter.date ? normalizeDate(filter.date) : '';

  const studentById = currentStudentIndex(db).students;

  let source: Iterable<AnyRecord>;
  if (wantedStudentId !== null) {
    source = Number.isFinite(wantedStudentId)
      ? (collection === 'grades' ? gradesOf(db, wantedStudentId) : attendanceOf(db, wantedStudentId))
      : NONE;
  } else if (wantedCourse !== null && wantedTeam !== null) {
    source = Number.isFinite(wantedCourse) && Number.isFinite(wantedTeam)
      ? platoonRecords(db, collection, wantedCourse, wantedTeam)
      : NONE;
  } else {
    source = db[collection] || NONE;
  }

  const canView = collection === 'grades' ? canViewGrade : canViewAttendance;
  const records: AnyRecord[] = [];
  for (const item of source) {
    if (wantedStudentId !== null && Number(item.studentId) !== wantedStudentId) continue;
    if (wantedDate && normalizeDate(item.date) !== wantedDate) continue;
    const student = studentById.get(Number(item.studentId));
    if (wantedCourse !== null || wantedTeam !== null) {
      const place = recordCourseTeam(item, student);
      if (wantedCourse !== null && place.course !== wantedCourse) continue;
      if (wantedTeam !== null && place.team !== wantedTeam) continue;
    }
    if (wantedSubject && subjectKey(item.subject) !== wantedSubject) continue;
    if (!canView(viewer, item, student)) continue;
    records.push(item);
  }

  records.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return records.map((item) => forViewer(db, viewer, item));
}

export async function record(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: RecordJournalInput,
): Promise<JournalRecordOutcome> {
  if (input.kind === 'grade') {
    return recordGrade(db, viewer, actor, input);
  }
  return recordAttendance(db, viewer, actor, input);
}

async function recordGrade(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: RecordGradeInput,
): Promise<JournalRecordOutcome> {
  const { studentId, grade, subject, date } = input;
  if (!studentId || grade === undefined || !subject) {
    return { ok: false, status: 400, error: 'Zəhmət olmasa, bütün tələb olunan xanaları doldurun' };
  }
  const numericGrade = Number(grade);
  if (numericGrade < GRADE_MIN || numericGrade > GRADE_MAX) {
    return { ok: false, status: 400, error: `Qiymət ${GRADE_MIN}-${GRADE_MAX} arasında olmalıdır` };
  }

  const cellNote = readGradeNote(input.note);
  if ('error' in cellNote) {
    return { ok: false, status: 400, error: cellNote.error };
  }
  const { freeWork } = cellNote;
  let { kind } = cellNote;
  // A lesson grade is a whole number; free work is the sum of its answers.
  if (!freeWork && !Number.isInteger(grade)) {
    return { ok: false, status: 400, error: 'Qiymət tam ədəd olmalıdır' };
  }

  if (viewer.isManager) {
    return { ok: false, status: 403, error: JOURNAL_READ_ONLY };
  }

  const student = findStudent(db, studentId);
  if (!student) {
    return { ok: false, status: 404, error: 'Kursant tapılmadı' };
  }
  if (!viewer.coversTeam(student.course, student.team)) {
    return { ok: false, status: 403, error: 'Bu kursant üzrə giriş icazəniz yoxdur' };
  }

  // The grade belongs to the cadet's current course/team, whatever the client sent.
  const normalizedCourseId = String(student.course);
  const normalizedTeamId = String(student.team);
  const normalizedDate = normalizeDate(date);

  if (viewer.isTeacher && normalizedDate > academyDay(new Date())) {
    return { ok: false, status: 400, error: 'Hələ keçirilməmiş dərsə qiymət yazmaq olmaz' };
  }
  // Free work is handed in on any day: the teacher only has to teach the subject to the platoon. A
  // lesson grade needs a graded lesson that day: a lecture's journal keeps attendance only.
  if (viewer.isTeacher) {
    const allowed = freeWork
      ? viewer.hasLesson(student.course, student.team, subject)
      : viewer.hasLessonOfKind(student.course, student.team, subject, normalizedDate, 'graded');
    if (!allowed) {
      const lectureOnly = !freeWork && viewer.hasLesson(student.course, student.team, subject, normalizedDate);
      return {
        ok: false,
        status: 403,
        error: lectureOnly ? 'Mühazirədə qiymət yazılmır' : 'Bu tarixdə bu fənn üzrə dərsiniz yoxdur',
      };
    }
    // A client older than lesson kinds names none: the grade belongs to the teacher's one graded
    // lesson of that day, so a colleague's lesson of another kind keeps its own cell.
    if (!freeWork && !kind) kind = viewer.scheduledGradedKind(student.course, student.team, subject, normalizedDate);
    if (!freeWork && kind && !gradedKindAllowed(db, viewer, student.course, student.team, subject, normalizedDate, kind)) {
      return { ok: false, status: 403, error: kindNotScheduled(kind) };
    }
  }

  // Stored under the schedule's spelling: the journal finds it there, and another spelling of the
  // subject cannot open a second cell next to a locked one.
  const normalizedSubject = canonicalSubject(db, viewer, student.course, student.team, subject);
  const teacherIdentity = getTeacherIdentity(actor);
  const teacherName = personDisplayName(db.teachers?.[teacherIdentity.id], teacherIdentity.username);
  const sanitized = sanitizeGradeNote(input.note);
  if (freeWork) {
    const score = freeWorkScore(grade, sanitized);
    if ('error' in score) return { ok: false, status: 400, error: score.error };
    Object.assign(sanitized || {}, { totalScore: score.total });
  }
  const now = new Date().toISOString();
  // A lesson grade is locked the moment the teacher saves it, at the server's time: changing it
  // afterwards takes an approved correction. Free work stays open to its author.
  const submittedAt = freeWork ? undefined : now;
  const lockedAt = freeWork ? undefined : now;

  const cell: JournalCell = {
    studentId: Number(studentId),
    subject: normalizedSubject,
    course: Number(student.course),
    team: Number(student.team),
    date: normalizedDate,
  };
  // Every lesson grade of the cadet's lesson of this kind is one cell, whatever entry type or
  // subject spelling an older record has; a grade older than lesson kinds shares every graded cell.
  const sameCell = freeWork ? freeWorkEntries(db.grades, cell) : cellGrades(db.grades, cell, kind);
  const existing = sameCell.find((item) => gradeLessonKind(item) === kind) || sameCell[0];
  if (existing) {
    // A save repeated after a failure finds the value it sent already approved: nothing to change.
    // Only the teacher's own record answers so; a colleague's is refused below, not handed out.
    if (
      !viewer.isManager
      && isLockedGrade(existing)
      && Number(existing.grade) === Number(grade)
      && canModifyRecord(db, existing, actor?.id, actor?.username)
    ) {
      return { ok: true, status: 200, record: forViewer(db, viewer, existing) };
    }
    const denied = checkGradeChange(viewer, db, existing, actor);
    if (denied) return denied;

    const previousKind = freeWork ? undefined : gradeLessonKind(existing);
    const cellKind = freeWork ? undefined : previousKind || kind;
    if (!freeWork && absenceInCell(db, cell, cellKind)) {
      return { ok: false, status: 409, error: GRADE_NEEDS_PRESENCE };
    }

    let updatedRecord: AnyRecord | null = null;
    await persistJournalWrite(db, (draft) => {
      const target = (draft.grades || []).find((item: AnyRecord) => item.id === existing.id);
      if (!target) return { structural: true };
      target.grade = grade;
      target.note = noteForCell(
        sanitized || (target.note && typeof target.note === 'object' ? target.note : undefined),
        freeWork,
        cellKind,
      ) || target.note;
      target.submittedAt = submittedAt || target.submittedAt;
      target.lockedAt = lockedAt || target.lockedAt;
      target.updatedById = teacherIdentity.id;
      target.updatedByUsername = teacherIdentity.username;
      target.updatedAt = now;
      touchRecord(draft, 'grades', target);
      updatedRecord = { ...target };
      return { written: { grades: [target] }, structural: previousKind !== cellKind };
    });

    return { ok: true, status: 200, record: forViewer(db, viewer, updatedRecord || existing) };
  }

  if (!freeWork && absenceInCell(db, cell, kind)) {
    return { ok: false, status: 409, error: GRADE_NEEDS_PRESENCE };
  }

  const gradeRecord = {
    id: randomUUID(),
    studentId: Number(studentId),
    date: normalizedDate,
    grade,
    subject: normalizedSubject,
    teacher: teacherIdentity.username,
    teacherName,
    note: noteForCell(sanitized, freeWork, kind),
    submittedAt,
    lockedAt,
    createdById: teacherIdentity.id,
    createdByUsername: teacherIdentity.username,
    courseId: normalizedCourseId,
    teamId: normalizedTeamId,
    createdAt: now,
    updatedAt: now,
  };

  await persistJournalWrite(db, (draft) => {
    if (!Array.isArray(draft.grades)) draft.grades = [];
    draft.grades.push(gradeRecord);
    return { written: { grades: [gradeRecord] } };
  });

  return { ok: true, status: 201, record: forViewer(db, viewer, gradeRecord) };
}

async function recordAttendance(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: RecordAttendanceInput,
): Promise<JournalRecordOutcome> {
  const { studentId, status, subject, date, lessonType } = input;
  if (!studentId || !status || !subject || !(ATTENDANCE_STATUSES as readonly string[]).includes(String(status))) {
    return { ok: false, status: 400, error: 'Zəhmət olmasa, bütün tələb olunan xanaları doldurun' };
  }
  if (viewer.isManager) {
    return { ok: false, status: 403, error: JOURNAL_READ_ONLY };
  }

  const student = findStudent(db, studentId);
  if (!student) {
    return { ok: false, status: 404, error: 'Kursant tapılmadı' };
  }
  if (!viewer.coversTeam(student.course, student.team)) {
    return { ok: false, status: 403, error: 'Bu kursant üzrə giriş icazəniz yoxdur' };
  }

  const now = new Date().toISOString();
  // A mark is locked the moment the teacher saves it, at the server's time.
  const submittedAt = now;
  const lockedAt = now;
  const recordDate = normalizeDate(date);
  // The mark belongs to one kind of lesson. A client older than lesson kinds names none: the mark
  // goes to the teacher's one graded lesson of that day, else it marks a seminar.
  const kind: LessonKind = recordLessonKind(lessonType)
    || (viewer.isTeacher ? viewer.scheduledGradedKind(student.course, student.team, subject, recordDate) : undefined)
    || 'seminar';
  const kindLabel = LESSON_KIND_LABELS[kind];

  if (viewer.isTeacher) {
    if (recordDate > academyDay(new Date())) {
      return { ok: false, status: 400, error: 'Hələ keçirilməmiş dərsə davamiyyət yazmaq olmaz' };
    }
    const missing = attendanceLessonMissing(viewer, db, student.course, student.team, subject, recordDate, kind);
    if (missing) return { ok: false, status: 403, error: missing };
  }

  // Stored under the schedule's spelling: the journal finds it there, and another spelling of the
  // subject cannot open a second cell next to a locked one.
  const normalizedSubject = canonicalSubject(db, viewer, student.course, student.team, subject);
  const teacherIdentity = getTeacherIdentity(actor);
  const teacherName = personDisplayName(db.teachers?.[teacherIdentity.id], teacherIdentity.username);

  const cell: JournalCell = {
    studentId: Number(studentId),
    subject: normalizedSubject,
    course: Number(student.course),
    team: Number(student.team),
    date: recordDate,
  };
  const existing = cellAttendance(db.attendance, cell, kind)[0];
  // Checked after the lock below: a locked cell answers that it is locked.
  const contradictsGrade = String(status).trim() !== PRESENT_STATUS && gradesInCell(db, cell, kind).length > 0;

  if (existing) {
    // A save repeated after a failure finds the mark it sent already approved: nothing to change.
    // Only the teacher's own record answers so; a colleague's is refused below, not handed out.
    if (
      !viewer.isManager
      && existing.lockedAt
      && String(existing.status) === String(status)
      && canModifyRecord(db, existing, actor?.id, actor?.username)
    ) {
      return { ok: true, status: 200, record: forViewer(db, viewer, existing) };
    }
    const denied = checkAttendanceChange(viewer, db, existing, actor);
    if (denied) return denied;
    if (contradictsGrade) return { ok: false, status: 409, error: PRESENCE_HAS_GRADE };

    const previousKind = attendanceLessonKind(existing.lessonType);
    let updatedRecord: AnyRecord | null = null;
    await persistJournalWrite(db, (draft) => {
      draft.attendance = Array.isArray(draft.attendance) ? draft.attendance : [];
      const target = draft.attendance.find((item: AnyRecord) => item.id === existing.id);
      if (!target) return { structural: true };
      target.status = status;
      target.lessonType = kindLabel;
      target.submittedAt = submittedAt;
      target.lockedAt = lockedAt;
      target.updatedById = teacherIdentity.id;
      target.updatedByUsername = teacherIdentity.username;
      target.updatedAt = now;
      touchRecord(draft, 'attendance', target);
      updatedRecord = { ...target };
      return { written: { attendance: [target] }, structural: previousKind !== kind };
    });

    if (!updatedRecord) {
      return { ok: false, status: 404, error: 'Davamiyyət qeydi tapılmadı' };
    }
    return { ok: true, status: 200, record: forViewer(db, viewer, updatedRecord) };
  }

  if (contradictsGrade) {
    return { ok: false, status: 409, error: PRESENCE_HAS_GRADE };
  }

  const attendanceRecord = {
    id: randomUUID(),
    studentId: Number(studentId),
    date: recordDate,
    status,
    lessonType: kindLabel,
    submittedAt,
    lockedAt,
    subject: normalizedSubject,
    courseId: String(student.course),
    teamId: String(student.team),
    teacher: teacherIdentity.username,
    teacherName,
    createdById: teacherIdentity.id,
    createdByUsername: teacherIdentity.username,
    createdAt: now,
    updatedAt: now,
  };

  await persistJournalWrite(db, (draft) => {
    if (!Array.isArray(draft.attendance)) draft.attendance = [];
    draft.attendance.push(attendanceRecord);
    return { written: { attendance: [attendanceRecord] } };
  });

  return { ok: true, status: 201, record: forViewer(db, viewer, attendanceRecord) };
}

export async function update(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: UpdateJournalInput,
): Promise<JournalRecordOutcome> {
  if (input.kind === 'grade') {
    return updateGradeRecord(db, viewer, actor, input);
  }
  return updateAttendanceRecord(db, viewer, actor, input);
}

async function updateGradeRecord(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: UpdateGradeInput,
): Promise<JournalRecordOutcome> {
  const { id, grade } = input;
  if (grade !== undefined && (Number(grade) < GRADE_MIN || Number(grade) > GRADE_MAX)) {
    return { ok: false, status: 400, error: `Qiymət ${GRADE_MIN}-${GRADE_MAX} arasında olmalıdır` };
  }

  const existing = (db.grades || []).find((item: AnyRecord) => item.id === id);
  if (!existing) {
    return { ok: false, status: 404, error: 'Qiymət tapılmadı' };
  }

  const denied = checkGradeChange(viewer, db, existing, actor);
  if (denied) return denied;

  const freeWork = isFreeWorkGrade(existing);
  const incoming = input.note !== undefined ? readGradeNote(input.note) : null;
  if (incoming && 'error' in incoming) {
    return { ok: false, status: 400, error: incoming.error };
  }
  // A lesson grade and a free-work entry live in different cells: one does not become the other.
  if (incoming && incoming.entryTypeGiven && incoming.freeWork !== freeWork) {
    return { ok: false, status: 400, error: 'Dərs qiyməti ilə sərbəst iş bir-birinə çevrilə bilməz' };
  }
  if (grade !== undefined && !freeWork && !Number.isInteger(grade)) {
    return { ok: false, status: 400, error: 'Qiymət tam ədəd olmalıdır' };
  }

  // A grade moves to another lesson kind only into an empty cell of a lesson of that kind, so a
  // cell never holds two grades (a grade older than lesson kinds included).
  const currentKind = freeWork ? undefined : gradeLessonKind(existing);
  const nextKind = freeWork ? undefined : incoming?.kind || currentKind;
  const student = findStudent(db, existing.studentId);
  const cell = cellOf(existing, student);
  if (nextKind && nextKind !== currentKind) {
    if (cellGrades(db.grades, cell, nextKind).some((item) => item.id !== existing.id)) {
      return { ok: false, status: 409, error: 'Bu kursantın həmin dərs üzrə qiyməti artıq var' };
    }
    if (!gradedKindAllowed(db, viewer, cell.course, cell.team, existing.subject, cell.date, nextKind)) {
      return { ok: false, status: 403, error: kindNotScheduled(nextKind) };
    }
  }
  if (!freeWork && absenceInCell(db, cell, nextKind)) {
    return { ok: false, status: 409, error: GRADE_NEEDS_PRESENCE };
  }

  const sanitized = input.note !== undefined ? sanitizeGradeNote(input.note) : undefined;
  if (freeWork) {
    const score = freeWorkScore(grade !== undefined ? grade : existing.grade, sanitized ?? existing.note);
    if ('error' in score) return { ok: false, status: 400, error: score.error };
    if (sanitized) sanitized.totalScore = score.total;
  }
  const note = sanitized !== undefined ? noteForCell(sanitized, freeWork, nextKind) : undefined;
  const teacherIdentity = getTeacherIdentity(actor);
  const now = new Date().toISOString();

  let updatedRecord: AnyRecord | null = null;
  await persistJournalWrite(db, (draft) => {
    const target = (draft.grades || []).find((item: AnyRecord) => item.id === id);
    if (!target) return { structural: true };
    target.grade = grade !== undefined ? grade : target.grade;
    target.note = note || target.note;
    // A lesson grade is locked when it is saved.
    if (!freeWork) {
      target.submittedAt = now;
      target.lockedAt = now;
    }
    target.updatedById = teacherIdentity.id;
    target.updatedByUsername = teacherIdentity.username;
    target.updatedAt = now;
    touchRecord(draft, 'grades', target);
    updatedRecord = { ...target };
    return { written: { grades: [target] }, structural: nextKind !== currentKind };
  });

  if (!updatedRecord) {
    return { ok: false, status: 404, error: 'Qiymət tapılmadı' };
  }
  return { ok: true, status: 200, record: forViewer(db, viewer, updatedRecord) };
}

async function updateAttendanceRecord(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: UpdateAttendanceInput,
): Promise<JournalRecordOutcome> {
  const { id, status, lessonType } = input;
  if (!(ATTENDANCE_STATUSES as readonly string[]).includes(String(status))) {
    return { ok: false, status: 400, error: 'Davamiyyət statusu düzgün deyil' };
  }

  const existing = (db.attendance || []).find((item: AnyRecord) => item.id === id);
  if (!existing) {
    return { ok: false, status: 404, error: 'Davamiyyət qeydi tapılmadı' };
  }

  const denied = checkAttendanceChange(viewer, db, existing, actor);
  if (denied) return denied;

  const currentKind = attendanceLessonKind(existing.lessonType);
  const nextKind = lessonType ? attendanceLessonKind(lessonType) : null;
  const kindDenied = nextKind ? attendanceKindChangeDenied(viewer, db, existing, nextKind) : null;
  if (kindDenied) return kindDenied;

  const cellKind = nextKind || currentKind;
  if (
    String(status).trim() !== PRESENT_STATUS
    && gradesInCell(db, cellOf(existing, findStudent(db, existing.studentId)), cellKind).length > 0
  ) {
    return { ok: false, status: 409, error: PRESENCE_HAS_GRADE };
  }

  const now = new Date().toISOString();
  const teacherIdentity = getTeacherIdentity(actor);
  let updatedRecord: AnyRecord | null = null;
  await persistJournalWrite(db, (draft) => {
    if (!Array.isArray(draft.attendance)) draft.attendance = [];
    const target = draft.attendance.find((item: AnyRecord) => item.id === id);
    if (!target) return { structural: true };
    target.status = status;
    if (nextKind) target.lessonType = LESSON_KIND_LABELS[nextKind];
    // Locked when saved.
    target.submittedAt = now;
    target.lockedAt = now;
    target.updatedById = teacherIdentity.id;
    target.updatedByUsername = teacherIdentity.username;
    target.updatedAt = now;
    touchRecord(draft, 'attendance', target);
    updatedRecord = { ...target };
    return { written: { attendance: [target] }, structural: Boolean(nextKind && nextKind !== currentKind) };
  });

  if (!updatedRecord) {
    return { ok: false, status: 404, error: 'Davamiyyət qeydi tapılmadı' };
  }
  return { ok: true, status: 200, record: forViewer(db, viewer, updatedRecord) };
}

export async function remove(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: RemoveJournalInput,
): Promise<JournalDeleteOutcome> {
  if (input.kind === 'grade') {
    const existing = (db.grades || []).find((item: AnyRecord) => item.id === input.id);
    if (!existing) {
      return { ok: false, status: 404, error: 'Qiymət tapılmadı' };
    }
    const denied = checkGradeChange(viewer, db, existing, actor);
    if (denied) {
      return denied.status === 423
        ? { ok: false, status: 423, error: 'Bu qiymət artıq təsdiqlənib, silmək mümkün deyil' }
        : denied;
    }
    await persistJournalWrite(db, (draft) => {
      draft.grades = (draft.grades || []).filter((item: AnyRecord) => item.id !== input.id);
      return { structural: true };
    });
    return { ok: true, status: 200 };
  }

  const existing = (db.attendance || []).find((item: AnyRecord) => item.id === input.id);
  if (!existing) {
    return { ok: false, status: 404, error: 'Davamiyyət qeydi tapılmadı' };
  }
  const denied = checkAttendanceChange(viewer, db, existing, actor);
  if (denied) {
    return denied.status === 403 && !viewer.isManager
      ? { ok: false, status: 403, error: 'Bu davamiyyət qeydini silmək üçün icazəniz yoxdur' }
      : denied;
  }
  await persistJournalWrite(db, (draft) => {
    draft.attendance = Array.isArray(draft.attendance) ? draft.attendance : [];
    draft.attendance = draft.attendance.filter((item: AnyRecord) => item.id !== input.id);
    return { structural: true };
  });
  return { ok: true, status: 200 };
}

type LessonEntry = { studentId: number; status: string; grade: number | null };

function numberFromScalar(value: unknown) {
  return typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
}

function readLessonEntries(value: unknown): { error: string } | { entries: LessonEntry[] } {
  if (!Array.isArray(value) || value.length === 0) return { error: 'Yadda saxlanacaq qeyd yoxdur' };
  if (value.length > MAX_LESSON_ENTRIES) return { error: 'Bir dərsdə qeyd sayı həddən artıqdır' };
  const entries: LessonEntry[] = [];
  const seen = new Set<number>();
  for (const item of value) {
    const studentId = numberFromScalar(item?.studentId);
    const status = typeof item?.status === 'string' ? item.status.trim() : '';
    const rawGrade = typeof item?.grade === 'string' ? item.grade.trim() : item?.grade;
    const grade = rawGrade === null || rawGrade === undefined || rawGrade === '' ? null : numberFromScalar(rawGrade);
    if (!Number.isInteger(studentId) || studentId <= 0 || seen.has(studentId)) {
      return { error: 'Kursantların siyahısı düzgün deyil' };
    }
    if (!(ATTENDANCE_STATUSES as readonly string[]).includes(status)) {
      return { error: 'Davamiyyət statusu düzgün deyil' };
    }
    if (grade !== null && (!Number.isInteger(grade) || grade < GRADE_MIN || grade > GRADE_MAX)) {
      return { error: `Qiymət ${GRADE_MIN}-${GRADE_MAX} arasında tam ədəd olmalıdır` };
    }
    seen.add(studentId);
    entries.push({ studentId, status, grade });
  }
  return { entries };
}

export async function saveLesson(
  db: Database,
  viewer: ViewerAccess,
  actor: JournalActor | undefined,
  input: SaveLessonInput,
): Promise<SaveLessonOutcome> {
  if (!viewer.isTeacher) {
    return { ok: false, status: 403, error: JOURNAL_READ_ONLY };
  }

  const subject = String(input.subject ?? '').trim();
  const date = String(input.date ?? '').trim();
  const kind = normalizeLessonKind(input.lessonKind);
  if (!subject || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !kind) {
    return { ok: false, status: 400, error: 'Dərs düzgün göstərilməyib' };
  }
  if (date > academyDay(new Date())) {
    return { ok: false, status: 400, error: 'Hələ keçirilməmiş dərsə qeyd yazmaq olmaz' };
  }
  const read = readLessonEntries(input.entries);
  if ('error' in read) {
    return { ok: false, status: 400, error: read.error };
  }

  const lecture = kind === 'lecture';
  const kindLabel = LESSON_KIND_LABELS[kind];
  // The day's records of the subject, picked out once from the lesson's platoons' cadets, not a
  // pass over the whole journal.
  const wanted = subjectKey(subject);
  const ofDay = (item: AnyRecord) => String(item?.date || '').slice(0, 10) === date && subjectKey(item?.subject) === wanted;
  const platoons = new Set(read.entries.map((entry) => {
    const student = findStudent(db, entry.studentId);
    return student ? `${Number(student.course)}:${Number(student.team)}` : '';
  }));
  const cadetIds = new Set<number>(read.entries.map((entry) => entry.studentId));
  for (const student of db.students || []) {
    if (platoons.has(`${Number(student.course)}:${Number(student.team)}`)) cadetIds.add(Number(student.id));
  }
  const dayRecords: { grades: AnyRecord[]; attendance: AnyRecord[] } = { grades: [], attendance: [] };
  for (const id of cadetIds) {
    for (const grade of gradesOf(db, id)) if (ofDay(grade)) dayRecords.grades.push(grade);
    for (const mark of attendanceOf(db, id)) if (ofDay(mark)) dayRecords.attendance.push(mark);
  }

  // Everything is checked before anything is written.
  type Plan = {
    entry: LessonEntry;
    student: AnyRecord;
    cell: JournalCell;
    attendance: AnyRecord | null;
    grade: AnyRecord | null;
    writeAttendance: boolean;
    writeGrade: boolean;
  };
  const plans: Plan[] = [];
  const lessonChecked = new Set<string>();
  const lockedNames: string[] = [];

  for (const entry of read.entries) {
    const student = findStudent(db, entry.studentId);
    if (!student) return { ok: false, status: 404, error: 'Kursant tapılmadı' };
    if (!viewer.coversTeam(student.course, student.team)) {
      return { ok: false, status: 403, error: 'Bu kursant üzrə giriş icazəniz yoxdur' };
    }
    const platoon = `${student.course}:${student.team}`;
    if (!lessonChecked.has(platoon)) {
      const held = lecture
        ? viewer.hasLessonOfKind(student.course, student.team, subject, date, 'lecture')
        : viewer.hasLessonOfKind(student.course, student.team, subject, date, 'graded')
          && gradedKindAllowed(db, viewer, student.course, student.team, subject, date, kind, dayRecords);
      if (!held) {
        const any = viewer.hasLesson(student.course, student.team, subject, date);
        return {
          ok: false,
          status: 403,
          error: any ? kindNotScheduled(kind) : 'Bu tarixdə bu fənn üzrə dərsiniz yoxdur',
        };
      }
      lessonChecked.add(platoon);
    }
    if (lecture && entry.grade !== null) {
      return { ok: false, status: 400, error: 'Mühazirədə qiymət yazılmır' };
    }
    if (entry.grade !== null && entry.status !== PRESENT_STATUS) {
      return {
        ok: false,
        status: 400,
        error: `${student.surname} ${student.name}: dərsdə iştirak etməyən kursanta qiymət yazılmır`,
      };
    }
    const cell: JournalCell = {
      studentId: Number(student.id),
      subject: canonicalSubject(db, viewer, student.course, student.team, subject),
      course: Number(student.course),
      team: Number(student.team),
      date,
    };
    const attendance = cellAttendance(dayRecords.attendance, cell, kind)[0] || null;
    const grades = cellGrades(dayRecords.grades, cell, kind);
    const grade = grades.find((item) => gradeLessonKind(item) === kind) || grades[0] || null;

    // A locked cell keeps what it has: the same values again are a repeated save (nothing is
    // written), anything else needs a correction request. An unlocked record (older than server
    // locks) is the lesson's to overwrite.
    const attendanceChanges = !attendance || String(attendance.status).trim() !== entry.status;
    const gradeChanges = !lecture && (entry.grade === null ? Boolean(grade) : !grade || Number(grade.grade) !== entry.grade);
    const writeAttendance = attendanceChanges || !attendance?.lockedAt;
    const writeGrade = gradeChanges || Boolean(grade && entry.grade !== null && !isLockedGrade(grade));
    if ((attendanceChanges && attendance?.lockedAt) || (gradeChanges && grade && isLockedGrade(grade))) {
      lockedNames.push(`${student.surname} ${student.name}`);
      continue;
    }
    if (writeAttendance || writeGrade) {
      plans.push({ entry, student, cell, attendance, grade, writeAttendance, writeGrade });
    }
  }

  if (lockedNames.length) {
    return {
      ok: false,
      status: 423,
      error: {
        message: `Bu kursantların qeydi artıq bağlanıb: ${lockedNames.join(', ')}. Dəyişiklik üçün düzəliş sorğusu göndərin.`,
        code: 'locked',
        details: lockedNames,
      },
    };
  }

  const identity = getTeacherIdentity(actor);
  const teacherName = personDisplayName(db.teachers?.[identity.id], identity.username);
  const now = new Date().toISOString();
  if (plans.length === 0) {
    return { ok: true, status: 200, saved: 0, unchanged: read.entries.length, lockedAt: now };
  }

  let saved = 0;
  await persistJournalWrite(db, (draft) => {
    draft.attendance = Array.isArray(draft.attendance) ? draft.attendance : [];
    draft.grades = Array.isArray(draft.grades) ? draft.grades : [];

    // The lesson's existing records, found in one pass each (not a pass over the whole journal for
    // every cadet of the platoon).
    const byId = (items: AnyRecord[], ids: Set<unknown>) => {
      const found = new Map<unknown, AnyRecord>();
      if (ids.size) for (const item of items) if (ids.has(item.id)) found.set(item.id, item);
      return found;
    };
    const marksById = byId(draft.attendance, new Set(plans.filter((plan) => plan.attendance).map((plan) => plan.attendance!.id)));
    const gradesById = byId(draft.grades, new Set(plans.filter((plan) => plan.grade).map((plan) => plan.grade!.id)));

    const written: { grades: AnyRecord[]; attendance: AnyRecord[] } = { grades: [], attendance: [] };
    let structural = false;

    for (const { entry, student, cell, attendance, grade, writeAttendance, writeGrade } of plans) {
      const stamp = {
        submittedAt: now,
        lockedAt: now,
        updatedById: identity.id,
        updatedByUsername: identity.username,
        updatedAt: now,
      };
      const mark = attendance ? marksById.get(attendance.id) || null : null;
      if (!writeAttendance) {
        // kept as saved
      } else if (mark) {
        if (attendanceLessonKind(mark.lessonType) !== kind) structural = true;
        Object.assign(mark, { status: entry.status, lessonType: kindLabel }, stamp);
        touchRecord(draft, 'attendance', mark);
        written.attendance.push(mark);
      } else {
        const created = {
          id: randomUUID(),
          studentId: cell.studentId,
          date,
          status: entry.status,
          lessonType: kindLabel,
          subject: cell.subject,
          courseId: String(student.course),
          teamId: String(student.team),
          teacher: identity.username,
          teacherName,
          createdById: identity.id,
          createdByUsername: identity.username,
          createdAt: now,
          ...stamp,
        };
        draft.attendance.push(created);
        written.attendance.push(created);
      }

      if (!lecture && writeGrade) {
        const existingGrade = grade ? gradesById.get(grade.id) || null : null;
        if (entry.grade === null) {
          if (existingGrade) {
            draft.grades = draft.grades.filter((item: AnyRecord) => item.id !== existingGrade.id);
            structural = true;
          }
        } else if (existingGrade) {
          if (gradeLessonKind(existingGrade) !== kind) structural = true;
          Object.assign(
            existingGrade,
            {
              grade: entry.grade,
              note: {
                ...(existingGrade.note && typeof existingGrade.note === 'object' ? existingGrade.note : {}),
                entryType: 'regular',
                lessonType: kindLabel,
              },
            },
            stamp,
          );
          touchRecord(draft, 'grades', existingGrade);
          written.grades.push(existingGrade);
        } else {
          const created = {
            id: randomUUID(),
            studentId: cell.studentId,
            date,
            grade: entry.grade,
            subject: cell.subject,
            teacher: identity.username,
            teacherName,
            note: { entryType: 'regular', lessonType: kindLabel },
            createdById: identity.id,
            createdByUsername: identity.username,
            courseId: String(student.course),
            teamId: String(student.team),
            createdAt: now,
            ...stamp,
          };
          draft.grades.push(created);
          written.grades.push(created);
        }
      }
      saved += 1;
    }

    return { written, structural };
  });

  return { ok: true, status: 200, saved, unchanged: read.entries.length - saved, lockedAt: now };
}
