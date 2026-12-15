// Kinds of lessons in the timetable. A lecture (mühazirə) is read to a group of platoons together
// and its journal keeps attendance only; seminars and practical classes (təcrübə, məşğələ) are
// held per platoon and carry grades; a kollokvium is a graded seminar.
// Pure functions without imports: the web client uses the same rules.

export type LessonKind = 'lecture' | 'seminar' | 'practice' | 'kollokvium';

export const LESSON_KINDS: LessonKind[] = ['lecture', 'seminar', 'practice', 'kollokvium'];

export const LESSON_KIND_LABELS: Record<LessonKind, string> = {
  lecture: 'Mühazirə',
  seminar: 'Seminar',
  practice: 'Təcrübə',
  kollokvium: 'Kollokvium',
};

// The value saved on attendance records ("Adi dərs" is how older records name a seminar).
export const ATTENDANCE_LESSON_TYPES = ['Adi dərs', 'Mühazirə', 'Seminar', 'Təcrübə', 'Kollokvium'];

const ALIASES: Array<[RegExp, LessonKind]> = [
  [/^(lecture|m|mühazirə|muhazire|mühazire|лекция)$/iu, 'lecture'],
  [/^(seminar|s|семинар)$/iu, 'seminar'],
  [/^(practice|p|təcrübə|tecrube|məşğələ|meshgele|mesgele|praktika|практика)$/iu, 'practice'],
  [/^(kollokvium|colloquium|k|коллоквиум)$/iu, 'kollokvium'],
];

// Called for every journal record of a report: each distinct text is read once.
const kindCache = new Map<string, LessonKind | undefined>();

export function normalizeLessonKind(value: unknown): LessonKind | undefined {
  const raw = typeof value === 'string' ? value : String(value ?? '');
  if (kindCache.has(raw)) return kindCache.get(raw);
  const text = raw.normalize('NFC').trim().toLocaleLowerCase('az');
  const kind = text ? ALIASES.find(([pattern]) => pattern.test(text))?.[1] : undefined;
  if (kindCache.size > 10_000) kindCache.clear();
  kindCache.set(raw, kind);
  return kind;
}

// A DOCX timetable cell may name the kind in brackets, e.g. "Cinayət hüququ (mühazirə)".
export function lessonKindFromText(text: unknown): LessonKind | undefined {
  const match = String(text ?? '').normalize('NFC').match(/\((mühazirə|muhazire|seminar|təcrübə|məşğələ|kollokvium)\)/iu);
  return match ? normalizeLessonKind(match[1]) : undefined;
}

// A lecture's attendance is a record of its own: a seminar of the same subject on the same day keeps
// a separate one.
export function isLectureAttendance(lessonType: unknown) {
  return String(lessonType ?? '').trim() === 'Mühazirə';
}

// The kind a journal record names: attendance in lessonType, a grade in note.lessonType. Blank means
// the record is older than lesson kinds.
const recordKindCache = new Map<string, LessonKind | undefined>();

export function recordLessonKind(lessonType: unknown): LessonKind | undefined {
  const raw = typeof lessonType === 'string' ? lessonType : String(lessonType ?? '');
  if (recordKindCache.has(raw)) return recordKindCache.get(raw);
  const text = raw.normalize('NFC').trim();
  const kind = !text ? undefined : text.toLocaleLowerCase('az') === 'adi dərs' ? 'seminar' : normalizeLessonKind(text);
  if (recordKindCache.size > 10_000) recordKindCache.clear();
  recordKindCache.set(raw, kind);
  return kind;
}

// Attendance always belongs to one kind: older rows without one ("Adi dərs") were seminars.
export function attendanceLessonKind(lessonType: unknown): LessonKind {
  return recordLessonKind(lessonType) ?? 'seminar';
}

// A grade's kind; undefined for a grade older than lesson kinds, which stands for any graded kind.
export function gradeLessonKind(grade: { note?: unknown } | null | undefined): LessonKind | undefined {
  const note = grade?.note && typeof grade.note === 'object' ? (grade.note as { lessonType?: unknown }) : undefined;
  return recordLessonKind(note?.lessonType);
}

// Graded records of a cadet's lesson day share a journal cell when their kinds agree; a grade
// without a kind shares the cell of every graded kind of that day.
export function gradedKindsMatch(left: LessonKind | undefined, right: LessonKind | undefined) {
  return !left || !right || left === right;
}
