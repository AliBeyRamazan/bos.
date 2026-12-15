import { ApiError, apiJson } from '@/app/lib/api';
import { invalidateExamOptions, loadExamOptions, useExamOptions } from '@/app/lib/session-store';
import type { SemesterRange } from '@/app/lib/academy-time';
import type { ExamScheme, ExamType } from '@backend/services/examScoring';

export type { ExamScheme, ExamType, SemesterRange };

export interface ExamOptionsResponse {
  courses: number[];
  teamsByCourse: Record<string, number[]>;
  subjectsByTeam: Record<string, string[]>;
  students: Array<{ id: number; fullName: string; studentNumber: string; course: number; team: number }>;
  /** The semester from the first to the last lesson of the uploaded schedule (fromSchedule), or
   *  the calendar half-year while there is no schedule. */
  semester: SemesterRange;
  semesterByCourse?: Record<string, SemesterRange>;
}

export interface ExamConfig {
  subjectId: string;
  subject: string;
  code: string;
  kafedra: string;
  scheme: ExamScheme;
  configured: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface ExamConfigsResponse {
  configs: ExamConfig[];
  presets: Array<{ key: string; label: string; midterms: number[] }>;
  rules: {
    preExamMax: number;
    semesterExamMax: number;
    freeWorkMax: number;
    midtermTotalMax: number;
    maxMidterms: number;
    admissionMinScore: number;
    admissionMinGrades: number;
  };
  canEdit: boolean;
}

export interface ExamResultRecord {
  id: string;
  score: number;
  maxScore: number;
  date: string;
  source: 'manual' | 'import' | 'auto';
  updatedAt: string;
  updatedByName: string | null;
}

export interface ScoreboardRow {
  studentId: number;
  studentName: string;
  studentNumber: string;
  gradeCount: number;
  average: number | null;
  activityScore: number;
  activityMax: number;
  freeWorkScore: number;
  freeWorkCount: number;
  midtermScores: Array<number | null>;
  midtermTotal: number;
  preExamTotal: number;
  preExamMax: number;
  admitted: boolean;
  admissionIssues: string[];
  semesterExam: number | null;
  total: number | null;
  letter: string | null;
  letterLabel: string | null;
  status: 'not-admitted' | 'awaiting-exam' | 'passed' | 'failed';
  results: Record<string, ExamResultRecord | null>;
}

export interface ScoreboardResponse {
  filters: { course: number; team: number; subject: string; studentId?: number };
  range: { startDate: string; endDate: string };
  semester?: SemesterRange;
  scheme: ExamScheme;
  rules: { admissionMinScore: number; admissionMinGrades: number; preExamMax: number };
  summary: {
    studentCount: number;
    admittedCount: number;
    notAdmittedCount: number;
    averagePreExam: number | null;
    averageTotal: number | null;
    examEnteredCount: number;
    passedCount: number;
    failedCount: number;
    midtermEntered: number[];
    letters: Record<string, number>;
  };
  rows: ScoreboardRow[];
}

export interface AdmissionAlert {
  studentId: number;
  studentName: string;
  studentNumber: string;
  course: number;
  team: number;
  subject: string;
  gradeCount: number;
  average: number | null;
  preExamTotal: number;
  missingPoints: number;
  missingGrades: number;
  // Graded lessons of the subject still ahead in the timetable; reachable while they cover the
  // missing grades.
  remainingLessons: number;
  reachable: boolean;
  issues: string[];
}

export interface AdmissionAlertsResponse {
  range: { startDate: string; endDate: string };
  semester?: SemesterRange;
  rules: { admissionMinScore: number; admissionMinGrades: number };
  checkedCount: number;
  alertCount: number;
  unreachableCount: number;
  alerts: AdmissionAlert[];
}

export { ApiError as ExamApiError };

export const fetchExamOptions = (options?: { force?: boolean }) => loadExamOptions(options);
export { invalidateExamOptions, loadExamOptions, useExamOptions };

export interface ExamOverviewResponse {
  course: number;
  range: { startDate: string; endDate: string };
  semester?: SemesterRange;
  rules: { admissionMinScore: number; admissionMinGrades: number; preExamMax: number };
  subjects: string[];
  teams: number[];
  // [platoon, subject index, cadets, admitted, pre-exam sum, midterms entered, midterms in the scheme,
  //  exams entered, total sum, passed, failed]
  cells: Array<[number, number, number, number, number, number, number, number, number, number, number]>;
  letters: Record<string, number>;
  notAdmittedCount: number;
  // Not admitted with fewer graded lessons ahead than grades missing.
  unreachableCount?: number;
  notAdmitted: Array<{ studentId: number; studentName: string; studentNumber: string; team: number; subject: string; preExamTotal: number; gradeCount: number; issues: string[] }>;
}

/** A course's exams at a glance: admission, midterm results and semester exams by platoon and subject. */
export const fetchExamOverview = (course: number) => apiJson<ExamOverviewResponse>('/exams/overview', { query: { course } });
export const fetchExamConfigs = () => apiJson<ExamConfigsResponse>('/exams/configs');

export const updateExamConfig = (
  subjectId: string,
  body: { midterms: number[]; coefficient: number; dropOrphanedResults?: boolean }
) =>
  apiJson<{ subjectId: string; subject: string; scheme: ExamScheme; removedResults: number }>(
    `/exams/configs/${encodeURIComponent(subjectId)}`,
    { method: 'PUT', json: body }
  );

export const fetchScoreboard = (params: {
  course: number;
  team: number;
  subject: string;
  student?: number;
  dateFrom?: string;
  dateTo?: string;
}) => apiJson<ScoreboardResponse>('/exams/scoreboard', { query: params });

// records: 0 leaves the list out and gives the counts only.
export const fetchAdmissionAlerts = (params: { course?: number; team?: number; subject?: string; records?: 0 } = {}) =>
  apiJson<AdmissionAlertsResponse>('/exams/admission-alerts', { query: params });

/** Saves one exam's scores; `score: null` clears a result, `absent: true` notes a missed exam. `source` marks imported or auto-graded results. */
export const saveExamResults = (body: {
  type: ExamType;
  course: number;
  team: number;
  subject: string;
  sequence?: number;
  date?: string;
  source?: 'manual' | 'import' | 'auto';
  // absent: the cadet did not sit the exam ("gəlmədi"), noted apart from the scores.
  entries: Array<{ studentId?: number; studentNumber?: string; score?: number | null; absent?: boolean }>;
}) =>
  apiJson<{ saved: number; cleared: number; absent?: number; semester: string }>('/exams/results', {
    method: 'PUT',
    json: body,
  });

// Who signs a subject's exam record sheets, kept on the server for every computer.
export type StoredCommission = { chair: string; members: string[]; head: string };

export async function fetchExamCommission(subject: string) {
  return (await apiJson<{ commission: StoredCommission | null }>('/exams/commission', { query: { subject } })).commission;
}

export async function saveExamCommission(subject: string, commission: StoredCommission) {
  return (await apiJson<{ commission: StoredCommission }>('/exams/commission', { method: 'PUT', json: { subject, ...commission } })).commission;
}

