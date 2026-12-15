import type { RoleTokenId } from '../security/roleTokens.js';

export interface Teacher {
  id: string;
  username: string;
  password: string;
  name: string;
  surname: string;
  title: string;
  kafedra: string;
  isAdmin?: boolean;
  isInspector?: boolean;
  role?: 'admin' | 'teacher' | 'inspector';
  assignedCourses?: Array<{ course: number; team: number }>;
  email?: string;
  phone?: string;
  failedLoginAttempts?: number;
  lockedUntil?: string | null;
  authVersion?: number;
  passwordResetToken?: string | null;
  passwordResetExpiry?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: number;
  name: string;
  surname: string;
  course: number;
  team: number;
  kafedra: string;
  studentNumber: string;
  email?: string;
  phone?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Subject {
  id: string;
  name: string;
  kafedra: string;
  code: string;
  createdAt: string;
}

export interface Attendance {
  id: string;
  studentId: number;
  date: string;
  status: 'iştirak edir' | 'qayıb' | 'xəstə' | 'ezamiyyət' | 'məzuniyyət' | 'xidmət';
  subject: string;
  teacher: string;
  teacherName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Grade {
  id: string;
  studentId: number;
  date: string;
  grade: number;
  subject: string;
  teacher: string;
  teacherName?: string;
  note?: Record<string, unknown>;
  courseId: string;
  teamId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleEntry {
  id: string;
  course: number;
  team: number;
  date: string;
  startTime: string;
  endTime: string;
  teacher: string;
  teacherIds?: string[];
  unresolvedTeacherNames?: string[];
  replacedTeacherIds?: string[];
  subject: string;
  room?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherRequest {
  id: number;
  teacherName: string;
  course: string;
  team: string;
  subject: string;
  date: string;
  message: string;
  createdAt: string;
  status: string;
  requestType?: string;
}

export interface AIReportSnapshot {
  id: string;
  source: string;
  createdAt: string;
  updatedAt: string;
  report: Record<string, unknown>;
  normalizedReport: Record<string, unknown>;
}

export interface LoginRequest {
  userNumber: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  teacher: Omit<Teacher, 'password'> & { roleTokenId?: RoleTokenId };
  // How long this user may be idle, and when the session ends whatever they do.
  session?: {
    idleLimitSeconds: number;
    expiresAt: string | null;
    roleTokenId?: RoleTokenId;
    tokenId?: string | null;
  };
}

export interface JWTPayload {
  id: string;
  username: string;
  roleTokenId?: RoleTokenId;
  departmentId?: string | null;
  scope?: string;
  authVersion?: number;
  tokenId?: string;
  algorithmVersion?: string;
  iat?: number;
  exp?: number;
}
