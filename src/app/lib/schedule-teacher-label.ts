import { normalizeReplacementText } from '@backend/services/teacherNames';

// The teacher of a lesson as shown in the journal. A handed-over lesson reads
// "Substitute (Teacher əvəzinə)"; older records ("Teacher (Əvəz edir Substitute)") are shown the
// same way.
export function formatScheduleTeacherLabel(teacherValue: unknown, _replacedTeacherValue?: unknown) {
  return normalizeReplacementText(String(teacherValue || '').trim());
}
