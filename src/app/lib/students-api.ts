import type { SemesterRange } from '@/app/lib/academy-time';
import type { Family } from '@backend/services/family';
import { apiJson, apiRequest } from '@/app/lib/api';
import type { ExamScheme, ExamType, ScoreBreakdown } from '@backend/services/examScoring';

export interface StudentRow {
  id: number;
  name: string;
  surname: string;
  course: number;
  team: number;
  kafedra: string;
  studentNumber: string;
  phone?: string;
  email?: string;
  // Leadership and inspectors only (see backend/src/services/family.ts).
  family?: Family;
  createdAt: string;
  updatedAt: string;
}

export interface StudentSearchRow extends StudentRow {
  status: 'active' | 'archived';
  archiveId?: string;
  graduationYear?: number;
  archivedAt?: string;
  archiveReason?: string;
  gradeCount: number;
  attendanceCount: number;
  averageGrade: number | null;
  // Active cadets: this semester's 100-point average, attendance rate and risk reasons.
  averageScore?: number | null;
  attendanceRate?: number | null;
  riskReasons?: string[];
  riskLevel?: 'high' | 'medium' | null;
}

export type StudentSearchParams = {
  q?: string;
  name?: string;
  surname?: string;
  studentNumber?: string;
  kafedra?: string;
  course?: number | string;
  team?: number | string;
  graduationYear?: number | string;
  archiveReason?: string;
  archivedFrom?: string;
  archivedTo?: string;
};

export type StudentPayload = {
  name: string;
  surname: string;
  course: number;
  team: number;
  studentNumber: string;
  phone?: string;
};

export interface StudentProfile {
  student: StudentSearchRow;
  grades: Array<Record<string, any>>;
  attendance: Array<Record<string, any>>;
  notes: StudentNote[];
  // One row per course and subject: earlier courses stay part of the cadet's record.
  gradeTable: Array<{
    subject: string;
    course?: number | null;
    count: number;
    averageGrade: number | null;
    grades: Array<Record<string, any>>;
  }>;
  courseSummary?: Array<{ course: number; gradeCount: number; averageGrade: number }>;
  exams?: StudentExams;
}

export interface StudentExams {
  range: { startDate: string; endDate: string };
  semester?: SemesterRange;
  // This semester's 100-point breakdown per subject of the cadet's platoon.
  current: Array<ScoreBreakdown & { subject: string; scheme: ExamScheme }>;
  // Every saved exam result, newest first.
  history: Array<{
    semester: string;
    subject: string;
    type: ExamType;
    sequence: number;
    score: number;
    maxScore: number;
    date: string;
    course: number | null;
  }>;
}

export interface StudentNote {
  id: string;
  studentId: number;
  note: string;
  createdById?: string;
  createdByUsername?: string;
  createdAt: string;
  updatedAt: string;
}

export type ArchivedStudentProfile = StudentProfile;

export interface StudentsMetaResponse {
  lifecycle: {
    maxCourse: number;
    promotionMonth: number;
    promotionDay: number;
    lastPromotionYear: number | null;
    firstCourseQuotaOpen: boolean;
    promotionDue?: boolean;
    currentYearPromotionDate: string;
  };
  activeCountsByCourse: Array<{ course: number; count: number }>;
  // Cadets per platoon (a platoon holds at most 25).
  activeCountsByTeam?: Array<{ course: number; team: number; count: number }>;
  totalActiveStudents: number;
  totalArchivedStudents: number;
  availableCourses: number[];
  teamsByCourse: Array<{ course: number; teams: number[] }>;
  teamOptions: number[];
}

export function fetchStudentsMeta() {
  return apiJson<StudentsMetaResponse>('/students/meta');
}

export function fetchStudents(params?: { course?: number; team?: number }) {
  return apiJson<StudentRow[]>('/students', {
    query: { course: params?.course || undefined, team: params?.team || undefined },
  });
}

export function createStudent(payload: StudentPayload) {
  return apiJson<StudentRow>('/students', { method: 'POST', json: payload });
}

export function updateStudent(id: number, payload: Partial<StudentPayload>) {
  return apiJson<StudentRow>(`/students/${id}`, { method: 'PUT', json: payload });
}

export async function updateStudentFamily(id: number, payload: { familyStatus: string; guardian: string; familyNote: string }) {
  return (await apiJson<{ family: Family | null }>(`/students/${id}/family`, { method: 'PUT', json: payload })).family;
}

export async function deleteStudent(id: number) {
  await apiRequest(`/students/${id}`, { method: 'DELETE' });
}

export function bulkDeleteStudents(ids: number[]) {
  return apiJson<{ success: boolean; deletedCount: number; requestedCount: number }>('/students/bulk-delete', {
    method: 'POST',
    json: { ids },
  });
}

// Cadets to another platoon at once; their grades stay with the platoon they were given in.
export function moveStudents(ids: number[], course: number, team: number) {
  return apiJson<{ moved: number; platoonSize: number }>('/students/move', {
    method: 'POST',
    json: { ids, course, team },
  });
}

export function searchStudents(params?: StudentSearchParams) {
  return apiJson<{ total: number; students: StudentSearchRow[] }>('/students/search', { query: params });
}

export function fetchArchivedStudents(params?: StudentSearchParams) {
  return apiJson<{ total: number; years: number[]; students: StudentSearchRow[] }>('/students/archive', { query: params });
}

export function fetchArchivedStudentProfile(id: number | string) {
  return apiJson<ArchivedStudentProfile>(`/students/archive/${id}`);
}

export function restoreArchivedStudent(id: number | string) {
  return apiJson<{ success: boolean; student: StudentRow }>(`/students/archive/${id}/restore`, { method: 'POST' });
}

export function fetchStudentProfile(id: number) {
  return apiJson<StudentProfile>(`/students/${id}/profile`);
}

export function fetchStudentNotes(id: number) {
  return apiJson<StudentNote[]>(`/students/${id}/notes`);
}

export function createStudentNote(id: number, note: string) {
  return apiJson<StudentNote>(`/students/${id}/notes`, { method: 'POST', json: { note } });
}

export type InspectorMove = 'follow' | 'stay' | 'release';
export type PromotionPreview = {
  year: number;
  due: boolean;
  promotionDate: string;
  lastPromotionYear: number | null;
  maxCourse: number;
  courses: Array<{ course: number; students: number; platoons: number[]; becomes: number | null }>;
  graduates: number;
  inspectors: Array<{ id: string; name: string; username: string; assigned: Array<{ course: number; team: number }> }>;
  clubMembersGraduating: number;
  limitedTeachers: number;
};
export type PromotionResult = {
  graduated: number;
  promoted: number;
  inspectors: Array<{ name: string; move: InspectorMove; before: string; after: string }>;
  clubMembersRemoved: number;
  backup: { ok: boolean; file?: string; error?: string } | null;
};

// "Yeni tədris ili": what moving every course up would do, and the move itself.
export function fetchPromotionPreview() {
  return apiJson<PromotionPreview>('/students/promotion/preview');
}

export function promoteCourses(payload: { year: number; inspectors: Record<string, InspectorMove> }) {
  return apiJson<PromotionResult>('/students/promote', { method: 'POST', json: payload });
}

export function addTeamToCourse(payload: { course: number; team: number }) {
  return apiJson<StudentsMetaResponse>('/students/teams', { method: 'POST', json: payload });
}

export function removeTeamFromCourse(course: number, team: number) {
  return apiJson<StudentsMetaResponse>(`/students/teams/${course}/${team}`, { method: 'DELETE' });
}

export function importStudents(payload: {
  course: number;
  team: number;
  students: Array<{
    name: string;
    surname: string;
    studentNumber: string;
    phone?: string;
  }>;
}) {
  return apiJson<{
    success: boolean;
    createdCount: number;
    skippedCount: number;
    skipped: Array<{ studentNumber: string; reason: string }>;
  }>('/students/import', { method: 'POST', json: payload });
}
