import { apiJson } from '@/app/lib/api';

export interface AIStudentOption {
  id: number;
  name: string;
  surname: string;
  fullName: string;
  course: number;
  team: number;
  studentNumber: string;
  kafedra: string;
}

export interface AIStudentOptionsResponse {
  courses: number[];
  teamsByCourse: Array<{ course: number; teams: number[] }>;
  students: AIStudentOption[];
}

export type AIRequestedMetric =
  | 'attendance_daily'
  | 'attendance_rate'
  | 'daily_lesson_average'
  | 'overall_lesson_average'
  | 'subject_breakdown';

export interface AIStudentReportResponse {
  snapshotId?: string;
  generatedAt: string;
  source: string;
  filters: {
    course: number;
    team: number;
    studentId: number;
    requestedMetrics: AIRequestedMetric[];
    dateFrom?: string | null;
    dateTo?: string | null;
  };
  student: AIStudentOption;
  summary: Record<string, unknown>;
  metricData: Record<string, unknown>;
  recommendations: string[];
  reportText: string;
}

export function fetchAIStudentOptions() {
  return apiJson<AIStudentOptionsResponse>('/ai/student-options', {
    fallback: 'Kursant siyahısı yüklənmədi',
  });
}

export function generateAIStudentReport(payload: {
  course: number;
  team: number;
  studentId: number;
  requestedMetrics: AIRequestedMetric[];
  dateFrom?: string | null;
  dateTo?: string | null;
}) {
  return apiJson<AIStudentReportResponse>('/ai/student-report', {
    method: 'POST',
    json: payload,
    fallback: 'Kursant hesabatı hazırlanmadı',
  });
}
