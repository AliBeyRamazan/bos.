import { formatDate } from '@backend/services/dates';
import type { SemesterRange } from '@/app/lib/exams-api';

export type { SemesterRange };

// The semester the screens name: the teaching weeks of the timetable (its first and last lesson in
// the current half-year), or the calendar half-year while no timetable is loaded. The figures still
// count the whole half-year, but journal records only exist on lesson days.
export const semesterName = (semester: SemesterRange) => (Number(semester.startDate.slice(5, 7)) >= 7 ? 'Payız semestri' : 'Yaz semestri');

// "Payız semestri: 15.09.2026 — 29.12.2026"; `until` ends the range earlier, e.g. "today".
export function semesterText(semester: SemesterRange | null | undefined, until?: string) {
  if (!semester) return '';
  const end = until && until < semester.endDate ? until : semester.endDate;
  return `${semesterName(semester)}: ${formatDate(semester.startDate)} — ${formatDate(end)}${until && until < semester.endDate ? ' (bu günədək)' : ''}`;
}
