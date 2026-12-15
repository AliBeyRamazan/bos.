// Types, constants and pure helpers of the electronic journal screen.
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { normalizeLessonKind, type LessonKind } from '@backend/services/lessonKinds';

export type CourseAssignment = { course: number; team: number };


export type GradeRecord = {
  id: string;
  studentId: number;
  grade: number;
  subject: string;
  date: string;
  courseId?: string;
  teamId?: string;
  submittedAt?: string;
  lockedAt?: string;
  createdById?: string;
  note?: {
    entryType?: string;
    answers?: Array<number | string>;
    totalScore?: number;
    submittedAt?: string;
    lockedAt?: string;
    lessonType?: string;
  };
};

export type AttendanceStatus = 'iştirak edir' | 'qayıb' | 'xəstə' | 'ezamiyyət' | 'məzuniyyət' | 'xidmət';

export type AttendanceRecord = {
  id: string;
  studentId: number;
  status: AttendanceStatus;
  subject: string;
  date: string;
  lessonType?: string;
  submittedAt?: string;
  lockedAt?: string;
  createdById?: string;
};

export const FREE_WORK_VALUE = '__free_work__';
export const FREE_WORK_QUESTION_COUNT = 10;
export const JOURNAL_DATE_PAGE_SIZE = 15;
export const GRADE_MIN = 0;
export const GRADE_MAX = 10;
export const attendanceOptions: Array<{ value: AttendanceStatus; label: string }> = [
  { value: 'iştirak edir', label: 'İştirak edir' },
  { value: 'qayıb', label: 'Qayıb' },
  { value: 'ezamiyyət', label: 'Ezamiyyət' },
  { value: 'məzuniyyət', label: 'Məzuniyyət' },
  { value: 'xəstə', label: 'Xəstə' },
  { value: 'xidmət', label: 'Xidmət' },
];

export function shortAttendance(status: string) {
  return ({ 'iştirak edir': 'İE', qayıb: 'QB', ezamiyyət: 'Ezam.', məzuniyyət: 'Məzt.', xəstə: 'Xəs.', xidmət: 'Xid.' } as Record<string, string>)[status] || status;
}

export function formatCourseLabel(course: string | number | undefined) {
  const value = String(course || '').trim();
  return value ? `${ordinal(value)} kurs` : 'Kurs seçilməyib';
}

// Inspector assignments use team 0 for "the whole course".
export function isInInspectorScope(assignments: CourseAssignment[], course: unknown, team: unknown) {
  const courseNo = Number(course);
  const teamNo = Number(team);
  return assignments.some(
    (item) => Number(item.course) === courseNo && (Number(item.team) === 0 || Number(item.team) === teamNo)
  );
}

export function formatDisplayDate(value: string) {
  return formatDate(value, value);
}

export function dateSortAscending(left: string, right: string) {
  return new Date(left).getTime() - new Date(right).getTime();
}

// Regular lesson grade only: free-work (sərbəst işlər) results are stored on a lesson date too.
export function getGradeForDate(grades: GradeRecord[], studentId: number, date: string) {
  return (
    grades.find(
      (item) =>
        Number(item.studentId) === Number(studentId) &&
        item.date === date &&
        String(item.note?.entryType || '') !== 'free-work'
    ) || null
  );
}

/** The day of a record ("2026-10-22"), whatever time part it was stored with. */
export function recordDay(value: unknown) {
  return String(value ?? '').slice(0, 10);
}

export function isFreeWorkGrade(record: Pick<GradeRecord, 'note'>) {
  return String(record.note?.entryType || '') === 'free-work';
}

// Every graded record names its kind of lesson, so a lecture, a seminar and a kollokvium of one day
// are separate journal cells. Attendance names it in lessonType ("Adi dərs", and records without
// one, are a seminar); a grade in note.lessonType.
export function attendanceKind(record: Pick<AttendanceRecord, 'lessonType'>): LessonKind {
  return normalizeLessonKind(record.lessonType) || 'seminar';
}

/** A grade's kind; null for an older grade without one, which belongs to any graded lesson of its day. */
export function gradeKind(record: Pick<GradeRecord, 'note'>): LessonKind | null {
  const kind = normalizeLessonKind(record.note?.lessonType);
  return kind && kind !== 'lecture' ? kind : null;
}

export function gradeFitsKind(record: GradeRecord, kind: LessonKind) {
  if (kind === 'lecture' || isFreeWorkGrade(record)) return false;
  const own = gradeKind(record);
  return own === null || own === kind;
}

export function attendanceFitsKind(record: AttendanceRecord, kind: LessonKind) {
  return attendanceKind(record) === kind;
}

export type JournalCell = { grade: GradeRecord | null; attendance: AttendanceRecord | null };

/** Every cadet's cell of one lesson: the day and the kind. A grade that names the kind wins over an
 *  older one without it. */
export function lessonCells(grades: GradeRecord[], attendance: AttendanceRecord[], date: string, kind: LessonKind) {
  const cells = new Map<number, JournalCell>();
  const cellOf = (studentId: number) => {
    const cell = cells.get(studentId) || { grade: null, attendance: null };
    cells.set(studentId, cell);
    return cell;
  };
  for (const record of grades) {
    if (recordDay(record.date) !== date || !gradeFitsKind(record, kind)) continue;
    const cell = cellOf(Number(record.studentId));
    if (!cell.grade || (gradeKind(cell.grade) === null && gradeKind(record) !== null)) cell.grade = record;
  }
  for (const record of attendance) {
    if (recordDay(record.date) !== date || !attendanceFitsKind(record, kind)) continue;
    const cell = cellOf(Number(record.studentId));
    if (!cell.attendance) cell.attendance = record;
  }
  return cells;
}

/** What a cell shows: the grade, else the attendance status, else nothing. */
export function cellValue(cell: JournalCell | undefined | null) {
  if (!cell) return '';
  return cell.grade ? String(cell.grade.grade) : cell.attendance?.status || '';
}

/** The graded kind (seminar, practice, kollokvium) of a day's lesson: the kind its saved records
 *  carry, else the timetable's (a kollokvium, a practice without a seminar, otherwise a seminar).
 *  null: the day has only a lecture of the subject. */
export function gradedKindOfDay(scheduledKinds: Array<string | undefined>, savedKinds: LessonKind[]): LessonKind | null {
  const scheduled = new Set(scheduledKinds.map((kind) => kind || 'seminar'));
  let timetable: LessonKind | null = 'seminar';
  if (scheduled.has('kollokvium')) timetable = 'kollokvium';
  else if (scheduled.has('practice') && !scheduled.has('seminar')) timetable = 'practice';
  else if (scheduled.size && [...scheduled].every((kind) => kind === 'lecture')) timetable = null;
  const saved = new Set<LessonKind>(savedKinds.filter((kind) => kind !== 'lecture'));
  if (!saved.size || (timetable && saved.has(timetable))) return timetable;
  return (['kollokvium', 'practice', 'seminar'] as LessonKind[]).find((kind) => saved.has(kind)) || timetable;
}

export function isGradeLocked(record: GradeRecord | null) {
  return Boolean(record?.lockedAt || record?.note?.lockedAt);
}

export function getGradeSubmittedAt(record: GradeRecord | null) {
  return record?.submittedAt || record?.lockedAt || record?.note?.submittedAt || record?.note?.lockedAt || '';
}

export function createEmptyFreeWorkAnswers() {
  return Array.from({ length: FREE_WORK_QUESTION_COUNT }, () => '');
}

/** The 10 answers for a total typed in "Ümumi bal": the first `total` right. Blank → null (nothing
 *  typed); anything but a whole number 0–10 → 'invalid'. */
export function answersFromTotal(raw: string | undefined): string[] | null | 'invalid' {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const total = Number(text);
  if (!Number.isInteger(total) || total < 0 || total > FREE_WORK_QUESTION_COUNT) return 'invalid';
  return Array.from({ length: FREE_WORK_QUESTION_COUNT }, (_, index) => (index < total ? '1' : '0'));
}

export const isBlankFreeWork = (answers: string[]) => answers.every((answer) => String(answer ?? '').trim() === '');
/** The "Ümumi bal" field: empty while nothing was entered, not a misleading 0. */
export const freeWorkQuickValue = (answers: string[]) => (isBlankFreeWork(answers) ? '' : String(getFreeWorkTotal(answers)));

export function getFreeWorkTotal(answers: string[]) {
  return answers.reduce((total, answer) => {
    const value = Number(answer);
    if (!Number.isFinite(value)) return total;
    return total + Math.max(0, Math.min(1, value));
  }, 0);
}

/** The ten answers as a record stores them: 0 or 1 each (a blank box is 0 within a handed-in work). */
export function normalizeFreeWorkAnswers(answers: string[]) {
  return answers.map((answer) => {
    const value = Number(answer);
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  });
}

/** A cadet's free work as it is saved: the ten answers with their sum, or only a total typed in
 *  "Ümumi bal" (no answers are made up for it). */
export type FreeWorkEntry = { answers: number[] | null; total: number };

/** The row as the teacher left it: the answers, unless a different total was typed (that total
 *  stands alone); null for an empty row; 'invalid' for a total that is not a whole number 0–10. */
export function resolveFreeWork(answers: string[], typed: string | undefined): FreeWorkEntry | null | 'invalid' {
  const text = String(typed ?? '').trim();
  if (text === '' || text === freeWorkQuickValue(answers)) {
    if (isBlankFreeWork(answers)) return null;
    const normalized = normalizeFreeWorkAnswers(answers);
    return { answers: normalized, total: normalized.reduce((sum, value) => sum + value, 0) };
  }
  const total = Number(text);
  if (!Number.isInteger(total) || total < 0 || total > FREE_WORK_QUESTION_COUNT) return 'invalid';
  return { answers: null, total };
}

/** Whether a saved free-work record already holds this: nothing to send or announce then. */
export function freeWorkUnchanged(existing: GradeRecord | null | undefined, entry: FreeWorkEntry) {
  if (!existing) return false;
  const saved = existing.note?.answers;
  if (!entry.answers) return !Array.isArray(saved) && Number(existing.note?.totalScore ?? existing.grade) === entry.total;
  if (!Array.isArray(saved) || saved.length !== FREE_WORK_QUESTION_COUNT) return false;
  return saved.every((answer, index) => Number(answer) === entry.answers![index]);
}

export function normalizeGradeDraftInput(value: string) {
  if (value.trim() === '') return '';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '';
  return String(Math.max(GRADE_MIN, Math.min(GRADE_MAX, numeric)));
}

export function getFreeWorkGradeForStudent(
  grades: GradeRecord[],
  studentId: number,
  filters: { subject: string; courseId: string; teamId: string; date: string }
) {
  return (
    grades
      .filter(
        (item) =>
          Number(item.studentId) === Number(studentId) &&
          String(item.note?.entryType || '') === 'free-work' &&
          String(item.subject || '') === filters.subject &&
          String(item.courseId || '') === filters.courseId &&
          String(item.teamId || '') === filters.teamId &&
          String(item.date || '') === filters.date
      )
      .sort((left, right) => String(right.date || '').localeCompare(String(left.date || '')))[0] || null
  );
}
