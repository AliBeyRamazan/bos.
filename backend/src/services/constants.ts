export const ATTENDANCE_STATUSES = [
  'iştirak edir',
  'qayıb',
  'xəstə',
  'ezamiyyət',
  'məzuniyyət',
  'xidmət',
] as const;

export const GRADE_MIN = 0;
export const GRADE_MAX = 10;
// A free work has ten questions, each answered right (1) or wrong (0).
export const FREE_WORK_QUESTION_COUNT = 10;

// The one status of a cadet who was at the lesson; only such a cadet has a grade.
export const PRESENT_STATUS = 'iştirak edir';
// Inspectors and leadership read the journal; only the lesson's teacher writes it (a correction
// reaches it through an approved request).
export const JOURNAL_READ_ONLY = 'Jurnala yalnız dərsin müəllimi yazır. Düzəliş sorğularını «Sorğular» bölməsində təsdiq edə bilərsiniz.';

export const SCHEDULE_REQUIRED_FIELDS = [
  'course',
  'team',
  'date',
  'startTime',
  'endTime',
  'teacher',
  'subject',
] as const;
