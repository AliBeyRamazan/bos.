// Canonical immutable Role Token IDs and base role/sysadmin identity predicates for Elektron Jurnal.
// Pure leaf module (no Node-only APIs, no service/middleware imports) so real backend,
// demo-backend, dataClassification, and tokenEngine share exact role identities without cycles.
import type { Database } from '../database/state.js';

export type UserRole = 'admin' | 'teacher' | 'inspector';

export type RoleTokenId =
  | 'RT_SYSADMIN'
  | 'RT_ADMIN'
  | 'RT_INSPECTOR'
  | 'RT_SENIOR_TEACHER'
  | 'RT_TEACHER';

export type CanonicalAuditRole = 'director' | 'inspector' | 'senior_teacher' | 'teacher';

export function getUserRole(teacher: any): UserRole {
  if (teacher?.isAdmin) return 'admin';
  if (teacher?.isInspector) return 'inspector';
  return 'teacher';
}

const isActiveAdminAccount = (teacher: Record<string, any> | null | undefined): boolean =>
  Boolean(teacher) && getUserRole(teacher) === 'admin' && teacher!.isActive !== false;

// While no active admin is marked as technical administrator (a fresh installation),
// every active admin counts as one so the first can mark themselves.
export function anySystemAdmin(db: Database): boolean {
  return Object.values(db.teachers || {}).some(
    (teacher: Record<string, any>) => isActiveAdminAccount(teacher) && teacher.systemAdmin === true
  );
}

export function isSystemAdmin(
  db: Database,
  teacher: Record<string, any> | null | undefined
): boolean {
  if (!isActiveAdminAccount(teacher)) return false;
  return teacher!.systemAdmin === true || !anySystemAdmin(db);
}

export interface RoleTokenDefinition {
  readonly id: RoleTokenId;
  readonly role: UserRole;
  readonly canonicalRole: CanonicalAuditRole;
  readonly technicalAdmin: boolean;
  readonly hierarchyLevel: number;
  readonly label: string;
  readonly description: string;
}

export const ROLE_TOKEN_DEFINITIONS: Readonly<Record<RoleTokenId, RoleTokenDefinition>> = Object.freeze({
  RT_SYSADMIN: {
    id: 'RT_SYSADMIN',
    role: 'admin',
    canonicalRole: 'director',
    technicalAdmin: true,
    hierarchyLevel: 100,
    label: 'Texniki administrator',
    description: 'Full academy and technical panel authority (system configuration, backups, sessions, admin governance).',
  },
  RT_ADMIN: {
    id: 'RT_ADMIN',
    role: 'admin',
    canonicalRole: 'director',
    technicalAdmin: false,
    hierarchyLevel: 80,
    label: 'Rəhbərlik (Director / Admin)',
    description: 'Academy-wide management of accounts, cadets, catalog, schedule, exams, clubs, audit, and reports.',
  },
  RT_INSPECTOR: {
    id: 'RT_INSPECTOR',
    role: 'inspector',
    canonicalRole: 'inspector',
    technicalAdmin: false,
    hierarchyLevel: 50,
    label: 'İnspektor',
    description: 'Course/platoon-scoped operational oversight of cadets, journals, grades, attendance, exams, requests, and reports.',
  },
  RT_SENIOR_TEACHER: {
    id: 'RT_SENIOR_TEACHER',
    role: 'teacher',
    canonicalRole: 'senior_teacher',
    technicalAdmin: false,
    hierarchyLevel: 40,
    label: 'Baş müəllim (Kafedra nəzarəti)',
    description: 'Department (kafedra)-scoped journal oversight, review, and lesson approval plus own teaching access.',
  },
  RT_TEACHER: {
    id: 'RT_TEACHER',
    role: 'teacher',
    canonicalRole: 'teacher',
    technicalAdmin: false,
    hierarchyLevel: 20,
    label: 'Müəllim',
    description: 'Lesson-scoped access to assigned timetable lessons, grades, attendance, journal saves, and correction/handover requests.',
  },
});

export const ALL_ROLE_TOKEN_IDS: readonly RoleTokenId[] = Object.freeze([
  'RT_SYSADMIN',
  'RT_ADMIN',
  'RT_INSPECTOR',
  'RT_SENIOR_TEACHER',
  'RT_TEACHER',
]);

export const MANAGER_ROLE_TOKEN_IDS: readonly RoleTokenId[] = Object.freeze([
  'RT_SYSADMIN',
  'RT_ADMIN',
  'RT_INSPECTOR',
]);

export const DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS: readonly RoleTokenId[] = Object.freeze([
  'RT_SYSADMIN',
  'RT_ADMIN',
  'RT_SENIOR_TEACHER',
]);

export const ADMIN_ROLE_TOKEN_IDS: readonly RoleTokenId[] = Object.freeze([
  'RT_SYSADMIN',
  'RT_ADMIN',
]);

export const SYSADMIN_ROLE_TOKEN_IDS: readonly RoleTokenId[] = Object.freeze([
  'RT_SYSADMIN',
]);

const ROLE_TOKEN_SET: ReadonlySet<string> = new Set(ALL_ROLE_TOKEN_IDS);

export function isRoleTokenId(value: unknown): value is RoleTokenId {
  return typeof value === 'string' && ROLE_TOKEN_SET.has(value);
}

export function isSeniorTeacherAccount(teacher: Record<string, unknown> | null | undefined): boolean {
  if (!teacher || typeof teacher !== 'object') return false;
  if (teacher.isAdmin || teacher.isInspector) return false;
  return teacher.isSeniorTeacher === true || teacher.role === 'senior_teacher';
}

export function resolveRoleTokenId(
  db: Database,
  teacher: Record<string, unknown> | null | undefined
): RoleTokenId | null {
  if (!teacher || typeof teacher !== 'object') return null;
  const role = getUserRole(teacher);
  if (role === 'admin') {
    return isSystemAdmin(db, teacher) ? 'RT_SYSADMIN' : 'RT_ADMIN';
  }
  if (role === 'inspector') {
    return 'RT_INSPECTOR';
  }
  if (isSeniorTeacherAccount(teacher)) {
    return 'RT_SENIOR_TEACHER';
  }
  return 'RT_TEACHER';
}

export function resolveCanonicalRole(
  db: Database,
  teacher: Record<string, unknown> | null | undefined
): CanonicalAuditRole | null {
  const tokenId = resolveRoleTokenId(db, teacher);
  return tokenId ? ROLE_TOKEN_DEFINITIONS[tokenId].canonicalRole : null;
}

export function resolveDepartmentScope(
  db: Database,
  teacher: Record<string, unknown> | null | undefined
): { departmentId: string | null; scope: string } {
  const tokenId = resolveRoleTokenId(db, teacher);
  if (!tokenId || !teacher) return { departmentId: null, scope: 'none' };
  const kafedra = String(teacher.kafedra || '').trim() || null;
  if (tokenId === 'RT_SYSADMIN' || tokenId === 'RT_ADMIN') {
    return { departmentId: kafedra, scope: 'academy:all' };
  }
  if (tokenId === 'RT_INSPECTOR') {
    const courses = Array.isArray(teacher.assignedCourses)
      ? teacher.assignedCourses
          .map((item) => {
            const rec = item as { course?: unknown; team?: unknown };
            return `${Number(rec.course)}:${Number(rec.team ?? 0)}`;
          })
          .join(',')
      : '';
    return { departmentId: kafedra, scope: courses ? `courses:${courses}` : 'courses:none' };
  }
  if (tokenId === 'RT_SENIOR_TEACHER') {
    return { departmentId: kafedra, scope: kafedra ? `department:${kafedra}` : 'department:none' };
  }
  return { departmentId: kafedra, scope: 'lessons:own' };
}

export function matchesLiveRoleTokenId(
  db: Database,
  teacher: Record<string, unknown> | null | undefined,
  claimedRoleTokenId: unknown
): boolean {
  if (!isRoleTokenId(claimedRoleTokenId)) return false;
  const liveRoleTokenId = resolveRoleTokenId(db, teacher);
  return liveRoleTokenId !== null && liveRoleTokenId === claimedRoleTokenId;
}
