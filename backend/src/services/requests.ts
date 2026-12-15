import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { getDatabase, touchRecord, updateDatabase } from '../database/init.js';
import {
  resolvePrincipal,
  scheduleRowBelongsToTeacher,
  teacherCoversTeam,
  type ViewerAccess,
} from '../security/accessControl.js';
import { normalizePersonName, scheduleTeacherTextMatches, teacherFullName } from './teacherNames.js';
import { subjectKey } from '../utils/subjectKey.js';
import { ATTENDANCE_STATUSES, GRADE_MAX, GRADE_MIN } from './constants.js';
import {
  LESSON_KIND_LABELS,
  attendanceLessonKind,
  gradeLessonKind,
  normalizeLessonKind,
  recordLessonKind,
  type LessonKind,
} from './lessonKinds.js';
import { canonicalSubject, cellAttendance, cellGrades, lessonRecordsIndex, withoutLoginIds, type JournalCell } from './journal.js';
import { academyDay, formatDate } from './dates.js';
import { ordinal } from './ordinals.js';
import { paginate } from '../utils/pagination.js';
import { linkScheduleTeachers, scheduleRowNamesTeacher, teachersOfScheduleRow } from './scheduleTeachers.js';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PRESENT = 'iştirak edir';

function matchesOwner(item: any, teacherId?: string, teacherUsername?: string) {
  const ownerId = String(item?.createdById || '').trim();
  const id = String(teacherId || '').trim();
  // Records that know their author are matched by id only, so a new account that reuses an old
  // username does not inherit someone else's requests.
  if (ownerId) return Boolean(id) && ownerId === id;
  const ownerUsername = String(item?.createdByUsername || item?.teacherName || '').trim().toLowerCase();
  const username = String(teacherUsername || '').trim().toLowerCase();
  return Boolean(ownerUsername && username && ownerUsername === username);
}

function parseCourseNumber(value: unknown) {
  const match = String(value || '').match(/\d+/);
  return match ? Number(match[0]) : null;
}

function courseSummaryKey(course: number) {
  return course <= 2 ? `${course}-ci kurs` : `${course}-cu kurs`;
}

function normalizeKey(value: unknown) {
  return String(value || '').trim();
}

function normalizeDate(value: unknown) {
  const text = String(value || '').trim();
  return text ? text.slice(0, 10) : '';
}

function normalizeRequestStatus(value: unknown) {
  const text = String(value || 'Gozlemede').trim().toLowerCase();
  if (text.includes('tesdiq')) return 'tesdiqlendi';
  if (text.includes('redd')) return 'reddedildi';
  return 'gozlemede';
}

function parseTeamNumber(value: unknown) {
  const match = String(value || '').match(/\d+/);
  return match ? Number(match[0]) : null;
}

function isGradeEditRequest(item: any) {
  const type = String(item?.requestType || '').trim().toLowerCase();
  return type === 'grade-edit' || type === '';
}

export function isReplacementRequest(item: any) {
  return String(item?.requestType || '').trim().toLowerCase() === 'replacement-teacher';
}

// The kinds of request the journal files: a correction of a cadet's cell (or, from older clients, a
// request to unlock a lesson) and a hand-over of a lesson to a colleague. A request without a type is
// a correction, as older clients sent it.
export const REQUEST_TYPES = ['grade-edit', 'replacement-teacher'] as const;
function normalizeRequestType(value: unknown) {
  const text = String(value ?? '').trim().toLowerCase();
  return text ? text : 'grade-edit';
}

// A teacher may file at most this many requests about one lesson: enough to correct a whole
// platoon after a slip, without letting one account flood the request list.
export const REQUESTS_PER_LESSON_LIMIT = 25;

// The subject as the lesson check reads it, so a second spelling does not open a second quota.
function lessonRequestKey(request: any) {
  return [
    parseCourseNumber(request?.course),
    parseTeamNumber(request?.team),
    subjectKey(request?.subject),
    normalizeDate(request?.date),
  ].join('|');
}

// The kind of lesson a correction is about. Requests older than lesson kinds meant a graded lesson,
// of whichever kind that day had.
function requestLessonKind(request: any): LessonKind | undefined {
  return recordLessonKind(request?.lessonType);
}

// What a correction asks for: a whole grade (the cadet was present and graded) or an attendance
// status (no grade). 'grade' and 'attendance' are the older one-field forms; 'cell' takes either.
function readCorrection(request: any): { grade: number } | { status: string } | null {
  const field = String(request?.changeField || '').trim();
  const text = String(request?.proposedValue ?? '').trim();
  if (/^\d{1,2}$/.test(text)) {
    const grade = Number(text);
    if (grade < GRADE_MIN || grade > GRADE_MAX || field === 'attendance') return null;
    return field === 'grade' || field === 'cell' ? { grade } : null;
  }
  if (!(ATTENDANCE_STATUSES as readonly string[]).includes(text) || field === 'grade') return null;
  return field === 'attendance' || field === 'cell' ? { status: text } : null;
}

// The cadet of a correction request has to belong to the lesson the request names: they are in
// that course/team now, or they already have a grade or attendance mark of that very lesson (made
// before a promotion moved them on).
function studentBelongsToLesson(state: any, studentId: number, lesson: { course: number; team: number; subject: unknown; date: unknown }) {
  const { course, team } = lesson;
  const student = (state.students || []).find((item: any) => Number(item?.id) === studentId);
  if (!student) return { found: false, belongs: false };
  if (Number(student.course) === course && Number(student.team) === team) return { found: true, belongs: true };
  const subject = subjectKey(lesson.subject);
  const date = normalizeDate(lesson.date);
  const inLesson = (record: any) =>
    Number(record?.studentId) === studentId && Number(record?.courseId) === course && Number(record?.teamId) === team &&
    subjectKey(record?.subject) === subject &&
    (ISO_DATE_PATTERN.test(date) ? normalizeDate(record?.date) === date : String(record?.note?.entryType || '') === 'free-work');
  const belongs = (state.grades || []).some(inLesson) || (state.attendance || []).some(inLesson);
  return { found: true, belongs };
}

function unlockGradesForRequest(state: any, request: any) {
  const course = parseCourseNumber(request?.course);
  const team = parseTeamNumber(request?.team);
  const subject = normalizeKey(request?.subject);
  const date = normalizeDate(request?.date);
  // The journal sends "Serbest isler" instead of a date for free-work (sərbəst işlər) corrections.
  const isFreeWorkRequest = Boolean(date) && !ISO_DATE_PATTERN.test(date);
  const requesterId = normalizeKey(request?.createdById);
  const requesterUsername = normalizeKey(request?.createdByUsername || request?.teacherName).toLowerCase();
  let unlockedCount = 0;

  // Without a concrete lesson nothing is unlocked, rather than every grade of the requester.
  if (course === null || team === null || !subject) return 0;

  state.grades = Array.isArray(state.grades) ? state.grades : [];
  for (const grade of state.grades) {
    if (!grade) continue;
    if (Number(grade.courseId) !== course) continue;
    if (Number(grade.teamId) !== team) continue;
    if (normalizeKey(grade.subject) !== subject) continue;
    const isFreeWorkGrade = String(grade?.note?.entryType || '') === 'free-work';
    if (isFreeWorkRequest) {
      if (!isFreeWorkGrade) continue;
    } else if (date && normalizeDate(grade.date) !== date) {
      continue;
    }

    const ownerId = normalizeKey(grade.createdById);
    const ownerUsername = normalizeKey(grade.createdByUsername || grade.teacher).toLowerCase();
    if (requesterId && ownerId && ownerId !== requesterId) continue;
    if (!requesterId && requesterUsername && ownerUsername && ownerUsername !== requesterUsername) continue;

    const note = grade.note && typeof grade.note === 'object' ? { ...grade.note } : grade.note;
    const wasLocked = Boolean(grade.lockedAt || (note && typeof note === 'object' && note.lockedAt));
    if (!wasLocked) continue;

    delete grade.lockedAt;
    if (note && typeof note === 'object') {
      delete note.lockedAt;
      grade.note = note;
    }
    grade.updatedAt = new Date().toISOString();
    touchRecord(state, 'grades', grade);
    unlockedCount += 1;
  }

  return unlockedCount;
}

// The schedule rows a replacement request hands to a colleague: the chosen lesson, and for a lecture
// every platoon's row of that joint lecture (same day, start time, subject and teacher), because a
// lecture is read to the whole birləşmə at once. The substitute replaces the requester's name in the
// cell; a co-teacher named in the same cell stays unchanged. The lesson remembers which request
// changed it, so rejecting or withdrawing that request restores these lessons and no other.
function replacementLessons(state: any, request: any) {
  const course = parseCourseNumber(request?.course);
  const team = parseTeamNumber(request?.team);
  const subject = subjectKey(request?.subject);
  const date = normalizeDate(request?.date);
  const lessonId = normalizeKey(request?.lessonId);
  if (course === null || team === null || !subject || !ISO_DATE_PATTERN.test(date)) return [];
  const sameLesson = (lesson: any) =>
    Number(lesson?.course) === course && subjectKey(lesson?.subject) === subject && normalizeDate(lesson?.date) === date;
  const rows = (state.schedule || []).filter((lesson: any) =>
    (!lessonId || String(lesson?.id) === lessonId) && Number(lesson?.team) === team && sameLesson(lesson)
  );
  const lecture = rows.find((lesson: any) => normalizeLessonKind(lesson?.lessonKind) === 'lecture');
  if (!lecture) return rows;
  return (state.schedule || []).filter((lesson: any) =>
    sameLesson(lesson) && normalizeLessonKind(lesson?.lessonKind) === 'lecture' &&
    String(lesson?.startTime || '') === String(lecture.startTime || '') &&
    normalizePersonName(lesson?.teacher) === normalizePersonName(lecture.teacher)
  );
}

// The account a request names as the substitute: by id, or by username for older clients.
function resolveTargetTeacher(state: any, request: any) {
  const id = normalizeKey(request?.targetTeacherId);
  if (id && state.teachers?.[id]) return state.teachers[id];
  const username = normalizeKey(request?.targetTeacherUsername).toLowerCase();
  if (!username) return null;
  return (Object.values(state.teachers || {}) as any[]).find((item) => normalizeKey(item?.username).toLowerCase() === username) || null;
}

// The substitute: an active teacher account of the requester's kafedra, not the requester.
export function findReplacementTarget(state: any, requester: any, request: any) {
  if (!requester) return null;
  const kafedra = normalizeKey(requester.kafedra).toLowerCase();
  const target = resolveTargetTeacher(state, request);
  if (!target || target.id === requester.id) return null;
  if (target.isAdmin || target.isInspector || target.isActive === false) return null;
  if (!kafedra || normalizeKey(target.kafedra).toLowerCase() !== kafedra) return null;
  return target;
}

// Whether a colleague may hold every lesson of a hand-over. An account the admin limited to other
// courses or platoons would not see the lesson, so nobody could fill its journal.
function canHoldLessons(teacher: any, lessons: any[]) {
  return lessons.every((lesson: any) => teacherCoversTeam(teacher, lesson?.course, lesson?.team));
}

// Gives one schedule row to the substitute: only the substitute teaches the lesson now, and the note
// keeps whom they replace. False when the row does not name the requester.
function handOverRow(state: any, lesson: any, request: any, requester: any, target: any) {
  linkScheduleTeachers(state, [lesson]);
  const targetName = teacherFullName(target) || normalizeKey(target.username);
  const requesterName = teacherFullName(requester) || normalizeKey(request?.teacherName);
  const currentText = String(lesson?.teacher || '');
  if (requester && !scheduleRowNamesTeacher(lesson, requester)) return false;
  const parts = currentText.split('/').map((part) => part.trim()).filter(Boolean);
  const replacementLabel = `${targetName} (${requesterName} əvəzinə)`;
  let nextParts = requester
    ? parts.map((part) => (scheduleTeacherTextMatches(part, requester) ? replacementLabel : part))
    : [replacementLabel];
  if (requester && !scheduleTeacherTextMatches(currentText, requester)) {
    nextParts = [...teachersOfScheduleRow(state, lesson).filter((teacher) => teacher.id !== requester.id).map(teacherFullName), replacementLabel];
  }
  // Keep the original schedule name clean even if a second request replaces an
  // already annotated entry. Rejection must restore that name without brackets.
  const originalText = String(lesson.replacedTeacher || currentText);
  lesson.replacedTeacher = originalText.replace(/\s*\(Əvəz edir\s+[^()]*\)/giu, '').replace(/\s*\([^()]*?\s+əvəzinə\)/giu, '').replace(/\s+/g, ' ').trim();
  lesson.replacedTeacherIds ??= [...lesson.teacherIds];
  lesson.unresolvedReplacedTeacherNames ??= [...(lesson.unresolvedTeacherNames || [])];
  lesson.teacherIds = [...new Set([...lesson.teacherIds.filter((id: string) => id !== requester?.id), String(target.id)])];
  lesson.replacementRequestId = String(request.id);
  lesson.teacher = [...new Set(nextParts)].join(' / ');
  lesson.updatedAt = new Date().toISOString();
  return true;
}

function reassignLessonsForRequest(state: any, request: any) {
  const requester = request?.createdById ? state.teachers?.[request.createdById] : null;
  const target = resolveTargetTeacher(state, request);
  if (!target) return 0;
  let reassignedCount = 0;
  for (const lesson of replacementLessons(state, request)) {
    if (handOverRow(state, lesson, request, requester, target)) reassignedCount += 1;
  }
  return reassignedCount;
}

// The schedule rows a hand-over gave to the substitute and still holds.
function handedOverLessons(state: any, request: any) {
  if (!request?.pendingApplied) return [] as any[];
  const requestId = String(request.id);
  const tagged = (state.schedule || []).filter((lesson: any) => String(lesson?.replacementRequestId || '') === requestId);
  if (tagged.length) return tagged;
  // Lessons changed before the request id was recorded: the one lesson of this request that is
  // still annotated with this substitute.
  return replacementLessons(state, request).filter((lesson: any) =>
    lesson.replacedTeacher && !lesson.replacementRequestId &&
    (String(lesson.teacher || '').includes(`(Əvəz edir ${normalizeKey(request.targetTeacherName)})`) ||
      String(lesson.teacher || '').includes(`${normalizeKey(request.targetTeacherName)} (`))
  );
}

// Whether the substitute has already written journal records (grades or attendance they created or
// last changed) for a lesson the request handed over. Such a lesson has been held: giving it back to
// the requester would leave the substitute's records in a lesson that is no longer theirs.
function substituteRecordedLessons(state: any, request: any, lessons: any[]) {
  const target = resolveTargetTeacher(state, request);
  if (!target || !lessons.length) return false;
  const targetId = String(target.id);
  const bySubstitute = (record: any) => String(record?.createdById || '') === targetId || String(record?.updatedById || '') === targetId;
  const days = lessons.map((lesson: any) => normalizeDate(lesson?.date)).filter(Boolean).sort();
  const index = lessonRecordsIndex(
    { students: state.students, schedule: state.schedule, grades: (state.grades || []).filter(bySubstitute), attendance: (state.attendance || []).filter(bySubstitute) },
    { from: days[0] || '', to: days[days.length - 1] || '' }
  );
  return lessons.some((lesson: any) => index.hasRecords(lesson));
}

// Gives back the lessons this request handed over (rejected or withdrawn while pending).
function restoreRejectedReplacement(state: any, request: any) {
  const restored: any[] = [];
  for (const lesson of handedOverLessons(state, request)) {
    if (!lesson.replacedTeacher) continue;
    lesson.teacher = lesson.replacedTeacher;
    if (Array.isArray(lesson.replacedTeacherIds)) lesson.teacherIds = [...lesson.replacedTeacherIds];
    else delete lesson.teacherIds;
    lesson.unresolvedTeacherNames = [...(lesson.unresolvedReplacedTeacherNames || [])];
    delete lesson.replacedTeacher;
    delete lesson.replacedTeacherIds;
    delete lesson.unresolvedReplacedTeacherNames;
    delete lesson.replacementRequestId;
    lesson.updatedAt = new Date().toISOString();
    restored.push(lesson);
  }
  return restored;
}

// A timetable upload replaces the rows of the uploaded days with new rows (new ids), which would
// silently undo the hand-overs on those days. Each row a pending or approved hand-over gave away is
// handed over again in the new row of the same lesson: same course, platoon, day, start time and
// subject, still naming the requester. The hand-overs whose lesson the new timetable no longer has
// (moved, removed or given to another teacher) are returned for the uploader to see.
export function carryHandoversOver(state: any, droppedRows: any[], newRows: any[]) {
  const requests = new Map<string, any>((state.requests || []).map((item: any) => [String(item?.id), item]));
  const unmatched: any[] = [];
  let carried = 0;
  for (const old of droppedRows) {
    const requestId = String(old?.replacementRequestId || '');
    if (!requestId) continue;
    const request = requests.get(requestId);
    if (!request || !isReplacementRequest(request) || normalizeRequestStatus(request.status) === 'reddedildi') continue;
    const requester = request.createdById ? state.teachers?.[request.createdById] : null;
    const target = resolveTargetTeacher(state, request);
    const match = target && newRows.find((row: any) =>
      !row.replacementRequestId && Number(row.course) === Number(old.course) && Number(row.team) === Number(old.team) &&
      normalizeDate(row.date) === normalizeDate(old.date) && String(row.startTime || '') === String(old.startTime || '') &&
      subjectKey(row.subject) === subjectKey(old.subject) &&
      (requester ? scheduleRowNamesTeacher(row, requester) : normalizePersonName(row.teacher) === normalizePersonName(old.replacedTeacher))
    );
    if (match && handOverRow(state, match, request, requester, target)) {
      // The request names the lesson by id: it follows the lesson to its new row.
      if (String(request.lessonId || '') === String(old.id)) request.lessonId = String(match.id);
      carried += 1;
      continue;
    }
    unmatched.push({
      requestId: request.id,
      status: request.status,
      course: Number(old.course),
      team: Number(old.team),
      subject: String(old.subject || ''),
      date: normalizeDate(old.date),
      startTime: String(old.startTime || ''),
      teacher: String(old.replacedTeacher || request.teacherName || ''),
      substitute: target ? teacherFullName(target) : String(request.targetTeacherName || ''),
    });
  }
  return { carried, unmatched };
}

// The kinds the timetable has on a cell's day: the graded kinds, whether a lecture is held, and
// whether a lesson there names no kind (it then counts as either).
function scheduledKinds(state: any, cell: JournalCell) {
  const graded: LessonKind[] = [];
  let lecture = false;
  let unkinded = false;
  let any = false;
  for (const lesson of state.schedule || []) {
    if (Number(lesson?.course) !== cell.course || Number(lesson?.team) !== cell.team) continue;
    if (normalizeDate(lesson?.date) !== cell.date || subjectKey(lesson?.subject) !== subjectKey(cell.subject)) continue;
    any = true;
    const kind = normalizeLessonKind(lesson?.lessonKind);
    if (!kind) unkinded = true;
    else if (kind === 'lecture') lecture = true;
    else if (!graded.includes(kind)) graded.push(kind);
  }
  return { graded, lecture, unkinded, any };
}

// The graded kind the timetable has for a cell's day: the kind a correction older than lesson kinds
// meant, when the cell has no record to tell.
function scheduledGradedKind(state: any, cell: JournalCell): LessonKind | undefined {
  return scheduledKinds(state, cell).graded[0];
}

// The lesson a request older than lesson kinds is about: the graded lesson of that day, or the
// lecture when the day has only a lecture (in the timetable, or, without a timetable row, in the
// cell's marks). The same reading createRequest gives a kind-less request filed by an old client.
function legacyRequestKind(state: any, cell: JournalCell): LessonKind | undefined {
  const scheduled = scheduledKinds(state, cell);
  if (scheduled.any) return scheduled.lecture && !scheduled.unkinded && scheduled.graded.length === 0 ? 'lecture' : undefined;
  const lectureOnly = cellAttendance(state.attendance, cell, 'lecture').length > 0 &&
    cellAttendance(state.attendance, cell).length === 0 && cellGrades(state.grades, cell).length === 0;
  return lectureOnly ? 'lecture' : undefined;
}

// A correction changes a saved cell: a lesson whose journal was never saved has nothing to correct
// (its records of that kind; a request without a kind means the graded lesson, of whichever kind).
function lessonHasRecords(state: any, lesson: { course: number; team: number; subject: unknown; date: string }, kind: LessonKind | undefined) {
  const index = lessonRecordsIndex(state, { from: lesson.date, to: lesson.date });
  const kinds: LessonKind[] = kind ? [kind] : ['seminar', 'practice', 'kollokvium'];
  return kinds.some((lessonKind) => index.hasRecords({ ...lesson, lessonKind }));
}

// An approved correction sets the whole journal cell of the cadet's lesson, as a save does: a grade
// means the cadet was present and graded; a status means no grade. Only the records of the request's
// lesson kind change: a lecture's attendance, or a graded lesson's grade and attendance. False when
// the request names no cell that can be set (nothing is changed then).
function applyGradeEditRequest(state: any, request: any) {
  const studentId = Number(request.studentId);
  const date = normalizeDate(request.date);
  const subject = normalizeKey(request.subject);
  const { course, team } = requestTeam(request);
  if (!studentId || !ISO_DATE_PATTERN.test(date) || !subject || course === null || team === null) return false;
  const change = readCorrection(request);
  if (!change) return false;
  if (!(state.students || []).some((item: any) => Number(item.id) === studentId)) return false;
  const cell: JournalCell = { studentId, subject, course, team, date };
  const kind = requestLessonKind(request) || legacyRequestKind(state, cell);
  if (kind === 'lecture' && 'grade' in change) return false;

  const now = new Date().toISOString();
  const author = {
    teacher: request.createdByUsername || request.teacherName,
    teacherName: request.teacherName,
    createdById: request.createdById,
    createdByUsername: request.createdByUsername,
  };
  state.grades = Array.isArray(state.grades) ? state.grades : [];
  state.attendance = Array.isArray(state.attendance) ? state.attendance : [];
  const grades = cellGrades(state.grades, cell, kind);
  const marks = cellAttendance(state.attendance, cell, kind);
  // The kind the cell's records carry: the request's, else what the cell or the timetable says.
  const cellKind: LessonKind = kind
    || gradeLessonKind(grades[0])
    || (marks[0] ? attendanceLessonKind(marks[0].lessonType) : undefined)
    || scheduledGradedKind(state, cell)
    || 'seminar';
  const label = LESSON_KIND_LABELS[cellKind];

  if ('grade' in change) {
    let grade = grades.find((record) => gradeLessonKind(record) === cellKind) || grades[0];
    if (!grade) {
      grade = { id: randomUUID(), studentId, subject, date, courseId: String(course), teamId: String(team), ...author, createdAt: now };
      state.grades.push(grade);
    }
    grade.grade = change.grade;
    grade.lockedAt = now;
    grade.note = { ...(grade.note && typeof grade.note === 'object' ? grade.note : {}), entryType: 'regular', lessonType: label, lockedAt: now };
    grade.updatedAt = now;
    touchRecord(state, 'grades', grade);
  } else if (grades.length) {
    // A status says the cadet was not graded in that lesson: the cell's grade goes.
    const removed = new Set(grades.map((record) => record.id));
    state.grades = state.grades.filter((record: any) => !removed.has(record?.id));
  }

  let mark = marks.find((record) => attendanceLessonKind(record.lessonType) === cellKind) || marks[0];
  if (!mark) {
    mark = { id: randomUUID(), studentId, subject, date, courseId: String(course), teamId: String(team), ...author, createdAt: now };
    state.attendance.push(mark);
  }
  mark.status = 'status' in change ? change.status : PRESENT;
  mark.lessonType = label;
  // An approved correction is final for the teacher, as with grades.
  mark.lockedAt = now;
  mark.updatedAt = now;
  touchRecord(state, 'attendance', mark);
  return true;
}

// The course/team a request is about ("2-ci kurs", "Taqim 1").
function requestTeam(request: any) {
  return { course: parseCourseNumber(request?.course), team: parseTeamNumber(request?.team) };
}

// What the cell of a correction holds now, read the way applyGradeEditRequest reads it: the value
// the journal shows (the grade, else the attendance status, else nothing) and a fingerprint of all
// its grades and statuses. Null when the request names no cadet's cell of a lesson day.
function correctionCellNow(state: any, request: any) {
  const studentId = Number(request?.studentId);
  const date = normalizeDate(request?.date);
  const subject = normalizeKey(request?.subject);
  const { course, team } = requestTeam(request);
  if (!studentId || !ISO_DATE_PATTERN.test(date) || !subject || course === null || team === null) return null;
  const cell: JournalCell = { studentId, subject, course, team, date };
  const kind = requestLessonKind(request) || legacyRequestKind(state, cell);
  const grades = cellGrades(state.grades, cell, kind).map((record) => String(record.grade ?? '')).filter(Boolean).sort();
  const statuses = cellAttendance(state.attendance, cell, kind).map((record) => String(record.status ?? '')).filter(Boolean).sort();
  return { value: grades[0] ?? statuses[0] ?? '', fingerprint: `${grades.join(',')}|${statuses.join(',')}` };
}

// The cell a correction is about, for "one pending correction per cell": the lesson, the cadet and
// whether it is the lecture or the graded lesson of that day.
function correctionCellKey(request: any) {
  const studentId = Number(request?.studentId);
  if (!studentId) return '';
  return [lessonRequestKey(request), studentId, requestLessonKind(request) === 'lecture' ? 'lecture' : 'graded'].join('|');
}

// A request's lesson as notices name it: "Cinayət hüququ — 2-ci kurs, Taqım 1, 05.10.2026".
function requestLessonLabel(item: any) {
  const course = parseCourseNumber(item?.course);
  const team = parseTeamNumber(item?.team);
  const courseLabel = course === null ? normalizeKey(item?.course) : `${ordinal(course)} kurs`;
  return `${normalizeKey(item?.subject)} — ${courseLabel}, Taqım ${team ?? ''}, ${formatDate(item?.date)}`;
}

// The newest notices kept: the alerts show the latest ten a user may see.
const NOTIFICATIONS_KEPT = 500;

// A notice of the request desk. It reaches the recipients; with a course it also reaches the managers
// of that course/team (see notificationVisible in alerts.ts).
function addNotification(state: any, notice: Record<string, unknown>) {
  state.notifications = Array.isArray(state.notifications) ? state.notifications : [];
  state.notifications.unshift({ audience: 'lesson', createdAt: new Date().toISOString(), ...notice });
  if (state.notifications.length > NOTIFICATIONS_KEPT) state.notifications.length = NOTIFICATIONS_KEPT;
}

function managesRequest(viewer: ViewerAccess, request: any) {
  if (viewer.isAdmin) return true;
  if (!viewer.isInspector) return false;
  const { course, team } = requestTeam(request);
  return course !== null && team !== null && viewer.managesTeam(course, team);
}

function canSeeRequest(viewer: ViewerAccess, request: any) {
  return managesRequest(viewer, request) || (!viewer.isManager && matchesOwner(request, viewer.id, viewer.username));
}

function nextRequestId(requests: any[]) {
  const used = new Set(requests.map((item) => String(item?.id)));
  let id = Date.now();
  while (used.has(String(id))) id += 1;
  return id;
}

// Who answered a request, by name and role: leadership reads the decisions as a history.
function withResolver(db: any, item: any) {
  const resolver = item?.resolvedById ? db.teachers?.[item.resolvedById] : undefined;
  if (!resolver) return item;
  return {
    ...item,
    resolvedByName: [resolver.name, resolver.surname].filter(Boolean).join(' '),
    resolvedByRole: resolver.isAdmin ? 'admin' : resolver.isInspector ? 'inspector' : 'teacher',
  };
}

// Request records back the Sorqu panel: admins see all, inspectors the requests of their courses,
// teachers their own ("Sorğularım"). Each item, newest first:
//   id, requestType ('grade-edit' | 'replacement-teacher'), status ('Gozlemede' | 'Tesdiqlendi' |
//   'Reddedildi'), createdAt, message;
//   the lesson: course ("2-ci kurs"), team ("Taqim 1"), subject, date (YYYY-MM-DD), lessonType
//   ("Mühazirə", "Seminar", "Təcrübə", "Kollokvium"; absent on requests older than lesson kinds),
//   and for a hand-over lessonId and startTime;
//   a correction: studentId, changeField, currentValue (the cell when the request was filed, read by
//   the server; '' for an empty cell) → proposedValue;
//   a hand-over: targetTeacherId and targetTeacherName (the colleague), reassignedLessonCount;
//   the decision: resolvedAt (when it was decided), resolvedByName and resolvedByRole (who decided),
//   resolutionNote (the decider's note, when one was written).
// Teachers get no login names (createdByUsername, targetTeacherUsername, resolvedByUsername).
export function listRequests(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (!viewer) {
      return res.status(403).json({ error: 'Müəllim tapılmadı' });
    }
    const requests = [...(db.requests || [])]
      .filter((item: any) => canSeeRequest(viewer, item))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    // Logins are passport numbers: a teacher's own requests come without colleagues' usernames.
    res.json(paginate(req, res, requests).map((item: any) => (viewer.isTeacher ? withoutLoginIds(withResolver(db, item)) : withResolver(db, item))));
  } catch (error) {
    console.error('List requests error:', error);
    res.status(500).json({ error: 'Sorğular yüklənərkən xəta baş verdi' });
  }
}

export function getRequestSummary(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);

    if (!viewer?.isManager) {
      return res.status(403).json({ error: 'Bu məlumata baxmaq üçün admin və ya inspektor icazəsi tələb olunur' });
    }

    const effectiveRequests = (db.requests || []).filter(
      (request: any) => normalizeRequestStatus(request?.status) === 'gozlemede' && managesRequest(viewer, request)
    );

    const maxCourse = Number(db.courseLifecycle?.maxCourse) || 4;
    const courses = Array.from({ length: maxCourse }, (_, index) => index + 1).map((course) => ({
      key: courseSummaryKey(course),
      count: effectiveRequests.filter((request: any) => parseCourseNumber(request?.course) === course).length,
    }));

    return res.json({
      total: effectiveRequests.length,
      courses,
    });
  } catch (error) {
    console.error('Get request summary error:', error);
    return res.status(500).json({ error: 'Sorğu bildirişləri yüklənərkən xəta baş verdi' });
  }
}

export function listReplacementTeachers(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const currentTeacher = req.teacher?.id ? db.teachers?.[req.teacher.id] : null;

    if (!currentTeacher) {
      return res.status(404).json({ error: 'Müəllim tapılmadı' });
    }

    const currentKafedra = String(currentTeacher.kafedra || '').trim().toLowerCase();
    if (!currentKafedra) {
      return res.status(400).json({ error: 'İstifadəçinin kafedrası təyin olunmayıb' });
    }

    // The colleague has to be able to hold the lessons handed over. With ?lessonId= those are the
    // lesson's rows (every platoon of a joint lecture); without it, the requester's lessons from
    // today on, of which the colleague must be able to hold at least one.
    const lessonId = normalizeKey(req.query?.lessonId);
    let lessons: any[] = [];
    if (lessonId) {
      const lesson = (db.schedule || []).find((item: any) => String(item?.id) === lessonId);
      if (!lesson || (!currentTeacher.isAdmin && !scheduleRowBelongsToTeacher(currentTeacher, lesson))) {
        return res.status(404).json({ error: 'Əvəz ediləcək dərs tapılmadı' });
      }
      lessons = replacementLessons(db, { ...lesson, lessonId });
    }
    const today = academyDay(new Date());
    const ownLessons = lessonId
      ? []
      : (db.schedule || []).filter((item: any) => normalizeDate(item?.date) >= today && scheduleRowBelongsToTeacher(currentTeacher, item));
    const canHold = (item: any) => (lessonId
      ? canHoldLessons(item, lessons)
      : !ownLessons.length || ownLessons.some((lesson: any) => teacherCoversTeam(item, lesson.course, lesson.team)));

    // Colleagues are chosen by id: their usernames are passport numbers and stay with the admin.
    const teachers = Object.values(db.teachers || {})
      .filter((item: any) => {
        if (!item) return false;
        if (String(item.id || '') === String(currentTeacher.id || '')) return false;
        const sameKafedra = String(item.kafedra || '').trim().toLowerCase() === currentKafedra;
        if (!sameKafedra) return false;
        return !item.isInspector && !item.isAdmin && item.isActive !== false && canHold(item);
      })
      .map((item: any) => ({
        id: String(item.id || ''),
        ...(currentTeacher.isAdmin ? { username: String(item.username || '') } : {}),
        name: String(item.name || ''),
        surname: String(item.surname || ''),
        title: String(item.title || ''),
        kafedra: String(item.kafedra || ''),
        fullName: `${String(item.name || '').trim()} ${String(item.surname || '').trim()}`.trim(),
      }))
      .sort((left, right) => String(left.fullName).localeCompare(String(right.fullName)));

    return res.json(teachers);
  } catch (error) {
    console.error('List replacement teachers error:', error);
    return res.status(500).json({ error: 'Əvəzedici müəllim siyahısını yükləmək mümkün olmadı' });
  }
}

export async function createRequest(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (!viewer) {
      return res.status(403).json({ error: 'Müəllim tapılmadı' });
    }
    // Inspectors and leadership approve requests; only a lesson's teacher files them.
    if (viewer.isManager) {
      return res.status(403).json({ error: 'Sorğunu yalnız dərsin müəllimi göndərir; rəhbərlik və inspektorlar sorğuları təsdiq edir' });
    }
    // Stored in one spelling, so the panels and the reports pick requests by their type.
    const requestType = normalizeRequestType(req.body?.requestType);
    if (!(REQUEST_TYPES as readonly string[]).includes(requestType)) {
      return res.status(400).json({ error: 'Sorğunun növü düzgün deyil' });
    }
    const correction = requestType === 'grade-edit';
    const handOver = requestType === 'replacement-teacher';
    const course = parseCourseNumber(req.body?.course);
    const team = parseTeamNumber(req.body?.team);
    const date = normalizeDate(req.body?.date);
    const lessonId = normalizeKey(req.body?.lessonId);
    const studentId = req.body?.studentId === undefined ? null : Number(req.body.studentId);
    // Stored under the schedule's spelling, so an approved correction lands in the journal's cell.
    const subject = course !== null && team !== null
      ? canonicalSubject(db, viewer, course, team, req.body?.subject)
      : normalizeKey(req.body?.subject);
    let lessonKind = requestLessonKind(req.body);
    // A teacher files requests only about their own lessons, and only about cadets of that lesson.
    if (course === null || team === null || !subject) {
      return res.status(400).json({ error: 'Sorğuda kurs, taqım və fənn göstərilməlidir' });
    }
    if (correction) {
      // Free work is not locked: the teacher changes it in the journal.
      if (!ISO_DATE_PATTERN.test(date)) {
        return res.status(400).json({ error: 'Sərbəst işlər üçün düzəliş sorğusu göndərilmir; balı jurnalda dəyişin.' });
      }
      if (date > academyDay(new Date())) {
        return res.status(400).json({ error: 'Hələ keçirilməmiş dərs üçün düzəliş sorğusu göndərilmir' });
      }
      // The correction is for one kind of lesson of that day: the lecture or the graded lesson. A
      // client that names no kind means the graded lesson, or the lecture when that is all there is.
      const hasGraded = viewer.hasLessonOfKind(course, team, subject, date, 'graded');
      const hasLecture = viewer.hasLessonOfKind(course, team, subject, date, 'lecture');
      if (!lessonKind && !hasGraded && hasLecture) lessonKind = 'lecture';
      if (!(lessonKind === 'lecture' ? hasLecture : hasGraded)) {
        return res.status(403).json({ error: 'Bu dərs sizə aid deyil' });
      }
    } else {
      const ownLesson = ISO_DATE_PATTERN.test(date)
        ? viewer.hasLesson(course, team, subject, date)
        : viewer.hasSubject(course, team, subject);
      if (!ownLesson) {
        return res.status(403).json({ error: 'Bu dərs sizə aid deyil' });
      }
    }
  
    // A correction of a cadet's cell names its new value: a grade 0-10 or an attendance status. (A
    // request without a cadet asks to unlock the lesson's grades; it carries no value.)
    if (correction && studentId !== null) {
      const change = readCorrection(req.body);
      if (!change) {
        return res.status(400).json({ error: 'Yeni qiymət (0-10) və ya davamiyyət statusu göstərilməlidir' });
      }
      if (lessonKind === 'lecture' && 'grade' in change) {
        return res.status(400).json({ error: 'Mühazirədə qiymət yazılmır' });
      }
    }
    // A correction is for a saved journal. An unfilled lesson is entered through the journal itself;
    // an approved correction there would mark the whole lesson as filled with one cadet's cell.
    if (correction && course !== null && team !== null && !lessonHasRecords(db, { course, team, subject, date }, lessonKind)) {
      return res.status(400).json({ error: 'Bu dərsin jurnalı hələ doldurulmayıb; dərsi «Jurnalı aç» ilə açıb yadda saxlayın' });
    }
    let substitute: any = null;
    let handedLessons: any[] = [];
    if (handOver) {
      const requester = viewer.teacher;
      if (!ISO_DATE_PATTERN.test(date)) {
        return res.status(400).json({ error: 'Əvəzetmə yalnız konkret tarixli dərs üçün ola bilər' });
      }
      // A lesson of a past day stays with its teacher: handing it over would push an unfilled journal
      // and its warning onto a colleague. Today's lessons may still be handed over.
      if (date < academyDay(new Date())) {
        return res.status(400).json({ error: 'Keçmiş günün dərsini təhvil vermək olmaz' });
      }
      if (!lessonId) {
        return res.status(400).json({ error: 'Əvəz ediləcək dərs seçilməyib' });
      }
      handedLessons = replacementLessons(db, { ...req.body, subject });
      if (lessonId && handedLessons.length === 0) {
        return res.status(400).json({ error: 'Əvəz ediləcək dərs tapılmadı' });
      }
      // A lesson whose journal is saved stays with the teacher who recorded it.
      const saved = lessonRecordsIndex(db, { from: date, to: date, lockedOnly: true });
      if (handedLessons.some((lesson: any) => saved.hasRecords(lesson))) {
        return res.status(409).json({ error: 'Bu dərsin jurnalı artıq yadda saxlanılıb, təhvil vermək olmaz.' });
      }
      substitute = findReplacementTarget(db, requester, req.body);
      if (!substitute) {
        return res.status(400).json({ error: 'Əvəzedici müəllim yalnız öz kafedranızın müəllimi ola bilər' });
      }
      if (!canHoldLessons(substitute, handedLessons)) {
        return res.status(400).json({ error: 'Seçilən müəllim bu taqımın dərslərini apara bilməz: onun hesabı başqa kurslarla məhdudlaşdırılıb' });
      }
    }
    if (studentId !== null && course !== null && team !== null) {
      const { found, belongs } = studentBelongsToLesson(db, studentId, { course, team, subject, date });
      if (!found) return res.status(404).json({ error: 'Kursant tapılmadı' });
      if (!belongs) return res.status(403).json({ error: 'Kursant bu taqıma aid deyil' });
    } else if (studentId !== null) {
      return res.status(400).json({ error: 'Sorğuda kurs və taqım göstərilməlidir' });
    }
    const key = lessonRequestKey({ ...req.body, subject });
    const sameLesson = (db.requests || []).filter(
      (item: any) => String(item?.createdById || '') === viewer.id && lessonRequestKey(item) === key
    ).length;
    if (sameLesson >= REQUESTS_PER_LESSON_LIMIT) {
      return res.status(429).json({ error: `Bir dərs üzrə ən çox ${REQUESTS_PER_LESSON_LIMIT} sorğu göndərmək olar` });
    }
  

    const authorName = teacherFullName(viewer.teacher) || String(req.teacher?.username || 'naməlum');
    // The stored request is built from the fields the server checked or derived; nothing else of the
    // body is kept (id, status and createdAt come from the server, the substitute's name and login
    // from the account the request resolved).
    const handedKind = handedLessons.length ? normalizeLessonKind(handedLessons[0].lessonKind) : undefined;
    const storedKind = handOver ? handedKind : lessonKind;
    const payload: any = {
      teacherName: authorName,
      course: normalizeKey(req.body?.course),
      team: normalizeKey(req.body?.team),
      subject,
      date: normalizeKey(req.body?.date),
      message: normalizeKey(req.body?.message),
      requestType,
      ...(storedKind ? { lessonType: LESSON_KIND_LABELS[storedKind] } : {}),
    };
    if (correction && studentId !== null) {
      payload.studentId = studentId;
      payload.changeField = normalizeKey(req.body?.changeField);
      payload.proposedValue = normalizeKey(req.body?.proposedValue);
      // The "from" value the approver reads is the cell as the journal holds it now, not what the
      // client says; its fingerprint lets the approval notice a cell changed in the meantime.
      const cellNow = correctionCellNow(db, payload);
      payload.currentValue = cellNow ? cellNow.value : '';
      if (cellNow) payload.cellAtFiling = cellNow.fingerprint;
      // One pending correction per cell: a second one would let an approval of the older request
      // overwrite the newer decision.
      const cellKey = correctionCellKey(payload);
      const pending = (db.requests || []).some((item: any) =>
        isGradeEditRequest(item) && normalizeRequestStatus(item.status) === 'gozlemede' && correctionCellKey(item) === cellKey
      );
      if (cellKey && pending) {
        return res.status(409).json({ error: 'Bu kursantın bu dərsdəki qeydi üçün artıq gözləmədə olan düzəliş sorğusu var; əvvəlcə ona cavab verilməlidir.' });
      }
    }
    if (handOver && substitute) {
      if (lessonId) payload.lessonId = lessonId;
      const startTime = normalizeKey(handedLessons[0]?.startTime);
      if (startTime) payload.startTime = startTime;
      // The substitute is kept by id; the username stays for older clients and the managers' lists.
      payload.targetTeacherId = String(substitute.id);
      payload.targetTeacherUsername = String(substitute.username || '');
      payload.targetTeacherName = teacherFullName(substitute) || String(substitute.username || '');
    }
    Object.assign(payload, {
      createdById: req.teacher?.id || null,
      createdByUsername: req.teacher?.username || null,
      status: 'Gozlemede',
      createdAt: new Date().toISOString(),
    });

    await updateDatabase((state) => {
      state.requests = Array.isArray(state.requests) ? state.requests : [];
      payload.id = nextRequestId(state.requests);
      state.requests.unshift(payload);
      if (handOver) {
        // The substitute takes the lesson at once: the lesson must not wait for the inspector.
        const reassigned = reassignLessonsForRequest(state, payload);
        payload.pendingApplied = Boolean(reassigned);
        payload.reassignedLessonCount = reassigned;
        if (reassigned) {
          // The substitute learns of the lesson now; the inspector of the course sees the notice
          // too and approves the request whenever they like.
          addNotification(state, {
            id: `replacement-filed-${payload.id}`,
            recipients: [String(substitute.id)],
            course,
            team,
            kind: 'info',
            title: 'Dərs əvəzedici müəllimə verildi',
            message: `${requestLessonLabel(payload)}${payload.startTime ? ` ${payload.startTime}` : ''}: ${payload.teacherName} dərsi ${payload.targetTeacherName} müəllimə təhvil verdi. Sorğu inspektorun təsdiqini gözləyir.`,
          });
        }
      }
    });

    res.status(201).json(viewer.isTeacher ? withoutLoginIds(payload) : payload);
  } catch (error) {
    console.error('Create request error:', error);
    res.status(500).json({ error: 'Sorğu yaradılarkən xəta baş verdi' });
  }
}

// The lessons a hand-over still gives away cannot be given back once the substitute wrote their
// journal: the lesson was held. (Approving is still possible.)
const HELD_BY_SUBSTITUTE = 'Əvəzedici müəllim bu dərsin jurnalına artıq qeyd yazıb: dərs keçirilib, onu geri qaytarmaq olmaz.';

export async function updateRequest(req: Request, res: Response) {
  try {
    const requestId = String(req.params.id || '');
    const nextStatus = String(req.body?.status || '').trim();
    // The decider's note to the teacher (why a request was rejected, say).
    const note = normalizeKey(req.body?.note);
    if (!requestId) {
      return res.status(400).json({ error: 'Sorğu ID-si tələb olunur' });
    }

    const db = getDatabase();
    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (!viewer?.isManager) {
      return res.status(403).json({ error: 'Sorğunun statusunu dəyişmək üçün admin və ya inspektor icazəsi tələb olunur' });
    }

    const target = (db.requests || []).find((item: any) => String(item?.id) === requestId);
    if (!target) {
      return res.status(404).json({ error: 'Sorğu tapılmadı' });
    }
    if (!managesRequest(viewer, target)) {
      return res.status(403).json({ error: 'Bu sorğu sizin kursunuza aid deyil' });
    }
    if (nextStatus !== 'Tesdiqlendi' && nextStatus !== 'Reddedildi') {
      return res.status(400).json({ error: 'Sorğu yalnız təsdiqlənə və ya rədd edilə bilər' });
    }
    // A request is answered once: approving it again would re-apply an old correction over newer ones.
    if (normalizeRequestStatus(target.status) !== 'gozlemede') {
      return res.status(409).json({ error: 'Bu sorğu artıq cavablandırılıb' });
    }
    // Requests filed before the lesson check existed: the cadet must still belong to the lesson.
    if (target.studentId !== undefined && target.studentId !== null) {
      const { course, team } = requestTeam(target);
      const check = course !== null && team !== null
        ? studentBelongsToLesson(db, Number(target.studentId), { course, team, subject: target.subject, date: target.date })
        : { found: false, belongs: false };
      if (!check.belongs) {
        return res.status(403).json({ error: 'Sorğudakı kursant bu taqıma aid deyil' });
      }
    }
    // A correction is approved against the cell it was filed for: if the cell changed since (another
    // correction was approved, say), approving this one would overwrite that newer decision.
    if (nextStatus === 'Tesdiqlendi' && isGradeEditRequest(target) && typeof target.cellAtFiling === 'string') {
      const cellNow = correctionCellNow(db, target);
      if (cellNow && cellNow.fingerprint !== target.cellAtFiling) {
        return res.status(409).json({ error: `Bu xanadakı qeyd sorğu göndəriləndən sonra dəyişib (indi: ${cellNow.value || 'boş'}). Sorğu köhnəlib: rədd edin, müəllim lazım olsa yeni sorğu göndərsin.` });
      }
    }
    if (nextStatus === 'Reddedildi' && isReplacementRequest(target) && substituteRecordedLessons(db, target, handedOverLessons(db, target))) {
      return res.status(409).json({ error: HELD_BY_SUBSTITUTE });
    }

    let updatedRequest: any = null;
    let unlockedCount = 0;
    let reassignedCount = 0;
    let alreadyAnswered = false;
    let notApplicable = false;
    await updateDatabase((state) => {
      state.requests = Array.isArray(state.requests) ? state.requests : [];
      const item = state.requests.find((request: any) => String(request?.id) === requestId);
      if (!item) return;
      if (normalizeRequestStatus(item.status) !== 'gozlemede') {
        alreadyAnswered = true;
        return;
      }

      if (nextStatus === 'Tesdiqlendi' && isGradeEditRequest(item)) {
        if (item.studentId !== undefined && item.studentId !== null) {
          // A correction that cannot be applied is not approved: "Təsdiqləndi" has to mean the cell changed.
          if (!applyGradeEditRequest(state, item)) {
            notApplicable = true;
            return;
          }
          unlockedCount = 1;
        } else {
          unlockedCount = unlockGradesForRequest(state, item);
        }
      }
      if (nextStatus === 'Tesdiqlendi' && isReplacementRequest(item) && !item.pendingApplied) {
        reassignedCount = reassignLessonsForRequest(state, item);
      }
      const substitute = isReplacementRequest(item) ? resolveTargetTeacher(state, item) : null;
      const substituteName = substitute ? teacherFullName(substitute) : normalizeKey(item.targetTeacherName);
      const noteText = note ? ` Qeyd: ${note}` : '';
      if (nextStatus === 'Reddedildi' && isReplacementRequest(item)) {
        const restored = restoreRejectedReplacement(state, item);
        if (restored.length) {
          // Only those concerned hear of it: the requester, the substitute and the managers of the course.
          const teams = [...new Set(restored.map((lesson: any) => Number(lesson.team)).filter(Number.isFinite))].sort((a, b) => a - b);
          const teamLabel = `Taqım ${teams.length ? teams.join(', ') : parseTeamNumber(item.team) ?? ''}`.trim();
          addNotification(state, {
            id: `replacement-rejected-${item.id}`,
            recipients: [item.createdById, substitute?.id].filter(Boolean).map(String),
            course: parseCourseNumber(item.course),
            team: parseTeamNumber(item.team),
            kind: 'urgent',
            title: 'Əvəzedici müəllim sorğusu rədd edildi',
            message: `${item.subject} — ${item.course}, ${teamLabel}, ${formatDate(item.date)}: əvəzedici müəllim sorğusu rədd edildi, dərs yenidən ${item.teacherName} müəllimindir.${noteText}`,
          });
        } else if (item.createdById) {
          addNotification(state, {
            id: `replacement-rejected-${item.id}`,
            recipients: [String(item.createdById)],
            kind: 'info',
            title: 'Əvəzedici müəllim sorğusu rədd edildi',
            message: `${requestLessonLabel(item)}: əvəzedici müəllim sorğusu rədd edildi.${noteText}`,
          });
        }
      } else if (isReplacementRequest(item)) {
        // An approved hand-over is announced to the requester and the substitute.
        addNotification(state, {
          id: `replacement-approved-${item.id}`,
          recipients: [item.createdById, substitute?.id].filter(Boolean).map(String),
          kind: 'info',
          title: 'Əvəzedici müəllim sorğusu təsdiqləndi',
          message: `${requestLessonLabel(item)}: dərsi ${substituteName} keçirir.${noteText}`,
        });
      } else if (item.createdById) {
        // The teacher hears how their correction was answered.
        const student = (state.students || []).find((entry: any) => Number(entry?.id) === Number(item.studentId));
        const studentName = student ? `${normalizeKey(student.surname)} ${normalizeKey(student.name)}`.trim() : '';
        const change = item.studentId !== undefined && item.studentId !== null
          ? ` ${studentName ? `${studentName}: ` : ''}${normalizeKey(item.currentValue) || 'boş'} → ${normalizeKey(item.proposedValue)}.`
          : '';
        const approved = nextStatus === 'Tesdiqlendi';
        addNotification(state, {
          id: `correction-${approved ? 'approved' : 'rejected'}-${item.id}`,
          recipients: [String(item.createdById)],
          kind: approved ? 'info' : 'urgent',
          title: approved ? 'Düzəliş sorğusu təsdiqləndi' : 'Düzəliş sorğusu rədd edildi',
          message: `${requestLessonLabel(item)}:${change}${noteText}`,
        });
      }

      item.status = nextStatus;
      item.resolvedAt = new Date().toISOString();
      item.resolvedById = req.teacher?.id || null;
      item.resolvedByUsername = req.teacher?.username || null;
      if (note) item.resolutionNote = note;
      item.unlockedGradeCount = unlockedCount;
      if (isReplacementRequest(item)) {
        item.reassignedLessonCount = Number(item.reassignedLessonCount || 0) + reassignedCount;
      }
      updatedRequest = { ...item };
    });

    if (alreadyAnswered) {
      return res.status(409).json({ error: 'Bu sorğu artıq cavablandırılıb' });
    }
    if (notApplicable) {
      return res.status(400).json({ error: 'Sorğudakı düzəliş tətbiq edilə bilmədi: qiymət və ya status düzgün deyil' });
    }
    if (!updatedRequest) {
      return res.status(404).json({ error: 'Sorğu tapılmadı' });
    }

    return res.json(withResolver(getDatabase(), updatedRequest));
  } catch (error) {
    console.error('Update request error:', error);
    return res.status(500).json({ error: 'Sorğunun statusu yenilənərkən xəta baş verdi' });
  }
}

export async function deleteRequest(req: Request, res: Response) {
  try {
    const requestId = String(req.params.id || '');
    if (!requestId) {
      return res.status(400).json({ error: 'Sorğu ID-si tələb olunur' });
    }

    const db = getDatabase();
    const target = (db.requests || []).find((item: any) => String(item?.id) === requestId);
    if (!target) {
      return res.status(404).json({ error: 'Sorğu tapılmadı' });
    }

    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (!viewer) {
      return res.status(403).json({ error: 'Bu sorğunu silmək üçün icazəniz yoxdur' });
    }

    if (viewer.isManager) {
      if (!managesRequest(viewer, target)) {
        return res.status(403).json({ error: 'Bu sorğunu silmək üçün icazəniz yoxdur' });
      }
    } else {
      // Teachers may withdraw only their own requests while they are still pending.
      if (!matchesOwner(target, req.teacher?.id, req.teacher?.username)) {
        return res.status(403).json({ error: 'Bu sorğunu silmək üçün icazəniz yoxdur' });
      }
      if (normalizeRequestStatus(target.status) !== 'gozlemede') {
        return res.status(403).json({ error: 'Cavablandırılmış sorğunu silmək olmaz' });
      }
    }
    // Withdrawing a pending hand-over gives the lesson back, which is too late once the substitute
    // recorded it.
    if (isReplacementRequest(target) && normalizeRequestStatus(target.status) === 'gozlemede' &&
      substituteRecordedLessons(db, target, handedOverLessons(db, target))) {
      return res.status(409).json({ error: HELD_BY_SUBSTITUTE });
    }

    let wasRemoved = false;
    await updateDatabase((state) => {
      state.requests = Array.isArray(state.requests) ? state.requests : [];
      const item = state.requests.find((request: any) => String(request?.id) === requestId);
      if (!item) return;
      // A withdrawn hand-over gives the lesson back; an approved one has already taken place.
      if (isReplacementRequest(item) && normalizeRequestStatus(item.status) === 'gozlemede') {
        restoreRejectedReplacement(state, item);
      }
      state.requests = state.requests.filter((request: any) => String(request?.id) !== requestId);
      wasRemoved = true;
    });

    if (!wasRemoved) {
      return res.status(404).json({ error: 'Sorğu tapılmadı' });
    }

    return res.status(204).send();
  } catch (error) {
    console.error('Delete request error:', error);
    return res.status(500).json({ error: 'Sorğu silinərkən xəta baş verdi' });
  }
}
