import type { SemesterRange } from '@/app/lib/academy-time';
import { apiJson } from '@/app/lib/api';
import type { LessonKind } from '@backend/services/lessonKinds';

export interface UnfilledLesson {
  id: string;
  date: string;
  startTime: string;
  course: number;
  team: number;
  subject: string;
  teacher: string;
  lessonKind?: LessonKind | null;
}

export interface RiskCadet {
  studentId: number;
  studentName: string;
  studentNumber: string;
  course: number;
  team: number;
  absences: number;
  // high: the admission is out of reach in a subject; medium: at the cadet's pace it is not met.
  level?: 'high' | 'medium';
  reasons: string[];
}

export interface AlertsResponse {
  importantNotifications?: Array<{ id: string; createdAt: string; title: string; message: string; kind?: string }>;
  unfilled: {
    range: { startDate: string; endDate: string };
    semester?: SemesterRange;
    total: number;
    lessons: UnfilledLesson[];
    byTeacher: Array<{ teacher: string; count: number }>;
  };
  risk: {
    range: { startDate: string; endDate: string };
    semester?: SemesterRange;
    // The risk group is about the semester exam's admission (17 pre-exam points, 3 grades).
    rules: { admissionMinScore: number; admissionMinGrades: number };
    total: number;
    highTotal?: number;
    cadets: RiskCadet[];
  };
}

export function fetchAlerts() {
  return apiJson<AlertsResponse>('/alerts', { fallback: 'Bildirişlər yüklənmədi' });
}

// Leadership or the course's inspector reminds the teachers of these past lessons' unwritten journals.
export function remindTeachers(lessonIds: string[]) {
  return apiJson<{ teachers: number; lessons: number; alreadySent: number }>('/alerts/remind', {
    method: 'POST',
    json: { lessonIds },
    fallback: 'Xatırlatma göndərilmədi',
  });
}
