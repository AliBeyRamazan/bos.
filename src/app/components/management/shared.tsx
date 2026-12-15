// Helpers and props shared by the sections of the management screen (kafedra-management.tsx).
import type { Dispatch, SetStateAction } from 'react';
import type { AdminTeacher } from '@/app/lib/admin-api';
import type { StudentsMetaResponse } from '@/app/lib/students-api';
import type { ConfirmDialogState } from '@/app/components/confirm-dialog';
import { allCourses } from '@/app/lib/academy-settings';

// Opens (request) or closes (null) the screen's single confirmation dialog, owned by the shell.
export type RequestConfirm = (request: ConfirmDialogState | null) => void;

// Account list state owned by the shell: the login section shows and edits it, the catalogue
// section reloads it after its changes and shows the same error / success messages.
export type AdminTeachersState = {
  adminTeachers: AdminTeacher[];
  adminTeachersLoading: boolean;
  adminTeachersError: string;
  adminTeachersMessage: string;
  setAdminTeachersError: Dispatch<SetStateAction<string>>;
  setAdminTeachersMessage: Dispatch<SetStateAction<string>>;
  loadAdminTeachers: () => Promise<void>;
};

// Colours of the text fields of the management sections (palette: form controls).
export const fieldColors =
  'border-input bg-white text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring';

// Courses offered in the course pickers; falls back to all the academy's courses until the meta is loaded.
export function getCourseOptions(studentsMeta: StudentsMetaResponse | null) {
  if (studentsMeta?.availableCourses?.length) return studentsMeta.availableCourses;
  return allCourses();
}

const ROLE_LABELS: Record<string, string> = { admin: 'Rəhbərlik', teacher: 'Müəllim', inspector: 'İnspektor' };

// Display name of an account's role (the role codes themselves stay as they are).
export function roleLabel(teacher: AdminTeacher) {
  const role = teacher.role || (teacher.isAdmin ? 'admin' : teacher.isInspector ? 'inspector' : 'teacher');
  return ROLE_LABELS[role] || 'İstifadəçi';
}
