// Role identity, sysadmin rules, section rights, data-category policies, account-grant governance,
// and course/platoon/lesson/kafedra scope evaluation over a pre-resolved Principal.
import type { Database } from '../database/state.js';
import { structureRevision } from '../database/revision.js';
import {
  getDataCategoryPolicy,
  type DataCategoryId,
  type DataSensitivity,
} from './dataClassification.js';
import {
  ADMIN_ROLE_TOKEN_IDS,
  ALL_ROLE_TOKEN_IDS,
  DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS,
  MANAGER_ROLE_TOKEN_IDS,
  ROLE_TOKEN_DEFINITIONS,
  SYSADMIN_ROLE_TOKEN_IDS,
  anySystemAdmin,
  getUserRole,
  isRoleTokenId,
  isSeniorTeacherAccount,
  isSystemAdmin,
  matchesLiveRoleTokenId,
  resolveCanonicalRole,
  resolveDepartmentScope,
  resolveRoleTokenId,
  type CanonicalAuditRole,
  type RoleTokenDefinition,
  type RoleTokenId,
  type UserRole,
} from './roleTokens.js';
import {
  LEVEL_LABELS,
  LEVEL_ORDER,
  MANAGEMENT_RIGHTS,
  RIGHTS,
  describeRights,
  effectiveRights,
  hasRight,
  normalizeRights,
  rightOf,
  rightsWithin,
  roleRights,
  type Level,
  type Right,
  type RightGroup,
  type RightsMap,
} from '../services/accessRights.js';
import { normalizePersonnel, positionOf, type Personnel } from '../services/personnel.js';
import { normalizeLessonKind, type LessonKind } from '../services/lessonKinds.js';
import { scheduleRowNamesTeacher, teachersNamedIn } from '../services/scheduleTeachers.js';
import { subjectKey } from '../utils/subjectKey.js';

export {
  ADMIN_ROLE_TOKEN_IDS,
  ALL_ROLE_TOKEN_IDS,
  DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS,
  LEVEL_LABELS,
  LEVEL_ORDER,
  MANAGEMENT_RIGHTS,
  MANAGER_ROLE_TOKEN_IDS,
  RIGHTS,
  ROLE_TOKEN_DEFINITIONS,
  SYSADMIN_ROLE_TOKEN_IDS,
  anySystemAdmin,
  describeRights,
  effectiveRights,
  getUserRole,
  hasRight,
  isRoleTokenId,
  isSeniorTeacherAccount,
  isSystemAdmin,
  matchesLiveRoleTokenId,
  normalizeRights,
  resolveCanonicalRole,
  resolveDepartmentScope,
  resolveRoleTokenId,
  rightOf,
  rightsWithin,
  roleRights,
  type CanonicalAuditRole,
  type DataCategoryId,
  type DataSensitivity,
  type Level,
  type Right,
  type RightGroup,
  type RightsMap,
  type RoleTokenDefinition,
  type RoleTokenId,
  type UserRole,
};

type AnyRecord = Record<string, any>;

export type LessonKindGroup = 'lecture' | 'graded';
export type DeleteAccess = 'full' | 'own' | 'none';
export type RoleRequirement = 'admin' | 'manager' | 'sysadmin';

export type AuthDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 401 | 403; readonly error: string };

export type DataCategoryDecision =
  | {
      readonly ok: true;
      readonly categoryId: DataCategoryId;
      readonly sensitivity: DataSensitivity;
    }
  | {
      readonly ok: false;
      readonly status: 401 | 403;
      readonly error: string;
      readonly categoryId: DataCategoryId;
      readonly sensitivity: DataSensitivity;
    };

export type StudentAccessDecision<TStudent = any> =
  | { readonly ok: true; readonly student: TStudent }
  | { readonly ok: false; readonly status: 403 | 404; readonly error: string };

export type DepartmentScopeDecision =
  | {
      readonly ok: true;
      readonly department: string | null;
      readonly isDirector: boolean;
      readonly roleTokenId: RoleTokenId;
    }
  | { readonly ok: false; readonly status: 403; readonly error: string };

export interface DataCategoryCheckOptions {
  readonly allowedRoles?: readonly RoleTokenId[];
  readonly allowAnonymous?: boolean;
  readonly authenticated?: boolean;
}

export interface RoleCheckOptions {
  readonly authenticated?: boolean;
  readonly message?: string;
}

export type Principal = {
  readonly id: string;
  readonly username: string;
  readonly teacher: any;
  readonly isActive: boolean;
  readonly role: UserRole;
  readonly roleTokenId: RoleTokenId;
  readonly canonicalRole: CanonicalAuditRole;
  readonly isAdmin: boolean;
  readonly isSystemAdmin: boolean;
  readonly isInspector: boolean;
  readonly isSeniorTeacher: boolean;
  readonly isTeacher: boolean;
  // Admin or inspector: the "manager" roles that may change records of the cadets they cover.
  readonly isManager: boolean;
  // Department (kafedra) identity and assigned subject keys.
  readonly kafedra: string | null;
  readonly departmentId: string | null;
  readonly scope: string;
  readonly allowedSubjects: Set<string>;
  // Section rights narrowed from the role's defaults by account own rights or position template.
  readonly rightsTemplate: RightsMap | null;
  readonly rights: RightsMap;
  readonly hasRight: (keys: string | string[], level?: Exclude<Level, 'none'>) => boolean;
  readonly hasAnyRight: (pairs: Array<[string, Exclude<Level, 'none'>]>) => boolean;
  // Course/team the principal covers: all for admins, the assignment for inspectors, the teams of
  // their lessons for teachers.
  readonly coversTeam: (course: unknown, team: unknown) => boolean;
  // Admin, or an inspector whose assignment covers this course/team.
  readonly managesTeam: (course: unknown, team: unknown) => boolean;
  // Admin, or an inspector assigned the whole course.
  readonly managesWholeCourse: (course: unknown) => boolean;
  // Courses an inspector manages (empty for admins, who manage all).
  readonly managedCourses: Set<number>;
  // Teacher lessons (always false for admins and inspectors).
  readonly hasLesson: (course: unknown, team: unknown, subject: unknown, date?: unknown) => boolean;
  readonly hasLessonOfKind: (course: unknown, team: unknown, subject: unknown, date: unknown, kind: LessonKindGroup) => boolean;
  // A graded lesson of exactly this kind that day (seminar, practice or kollokvium).
  readonly hasGradedKind: (course: unknown, team: unknown, subject: unknown, date: unknown, kind: LessonKind) => boolean;
  // The one graded kind of the teacher's lesson that day; undefined when there is none or more than one.
  readonly scheduledGradedKind: (course: unknown, team: unknown, subject: unknown, date: unknown) => LessonKind | undefined;
  readonly hasSubject: (course: unknown, team: unknown, subject: unknown) => boolean;
  // The schedule's spelling of a subject of the teacher's lessons in that team (teachers only).
  readonly scheduledSubject: (course: unknown, team: unknown, subject: unknown) => string | undefined;
  // "course:team" keys for teachers and inspectors (empty for admins).
  readonly teamKeys: Set<string>;
  // A teacher's own timetable rows (empty for admins and inspectors).
  readonly ownLessons: any[];
};

export type ViewerAccess = Principal;

let cachedPersonnelSource: unknown = Symbol('none');
let cachedPersonnel: Personnel = normalizePersonnel(undefined);

/** The positions and ranks as stored (recomputed only when db.personnel changes reference). */
export function personnelOf(db: Database): Personnel {
  if (db.personnel !== cachedPersonnelSource) {
    cachedPersonnelSource = db.personnel;
    cachedPersonnel = normalizePersonnel(db.personnel);
  }
  return cachedPersonnel;
}

/** What narrows the account's role: its own rights, else its position's template; null for none. */
export function rightsTemplateOf(db: Database, teacher: AnyRecord | undefined | null): RightsMap | null {
  if (!teacher) return null;
  const role = getUserRole(teacher);
  return normalizeRights(teacher.rights, role) ?? positionOf(personnelOf(db), teacher.title, role)?.rights ?? null;
}

export function accountRights(db: Database, teacher: AnyRecord | undefined | null): RightsMap {
  return effectiveRights(getUserRole(teacher), rightsTemplateOf(db, teacher));
}

export function isAdminUser(db: Database, teacherId?: string): boolean {
  if (!teacherId) return false;
  return Boolean(db.teachers?.[teacherId]?.isAdmin);
}

export function isInspectorUser(db: Database, teacherId?: string): boolean {
  if (!teacherId) return false;
  return getUserRole(db.teachers?.[teacherId]) === 'inspector';
}

/** The maintenance message while maintenance mode is on and the account is not a technical administrator; '' otherwise. */
export function maintenanceNoticeFor(
  db: Database,
  teacherOrId: AnyRecord | string | undefined | null,
  notice: { maintenance?: boolean; maintenanceText?: string } | undefined | null
): string {
  if (!notice?.maintenance) return '';
  const teacher =
    typeof teacherOrId === 'string'
      ? db.teachers?.[teacherOrId]
      : teacherOrId || undefined;
  return isSystemAdmin(db, teacher) ? '' : String(notice.maintenanceText || '');
}

// An inspector assignment with team 0 covers the whole course, including teams added later.
export const WHOLE_COURSE_TEAM = 0;

export function normalizeAssignedCourses(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => ({
      course: Number(item?.course),
      team: Number(item?.team ?? WHOLE_COURSE_TEAM),
    }))
    .filter((item) => Number.isFinite(item.course) && Number.isFinite(item.team) && item.course > 0 && item.team >= 0);
}

// Every team that exists in a course: from students, schedule rows and the configured team list.
function collectTeamsByCourse(db: Database) {
  const teamsByCourse = new Map<number, Set<number>>();
  const add = (courseValue: unknown, teamValue: unknown) => {
    const course = Number(courseValue);
    const team = Number(teamValue);
    if (!Number.isFinite(course) || !Number.isFinite(team) || course < 1 || team < 1) return;
    if (!teamsByCourse.has(course)) teamsByCourse.set(course, new Set<number>());
    teamsByCourse.get(course)?.add(team);
  };
  for (const student of db.students || []) add(student?.course, student?.team);
  for (const item of db.schedule || []) add(item?.course, item?.team);
  const configured = db.courseLifecycle?.teamsByCourse;
  if (configured && typeof configured === 'object' && !Array.isArray(configured)) {
    for (const [course, teams] of Object.entries(configured)) {
      if (Array.isArray(teams)) teams.forEach((team) => add(course, team));
    }
  }
  return teamsByCourse;
}

export function teamKey(course: unknown, team: unknown) {
  return `${Number(course)}:${Number(team)}`;
}

// Teacher accounts (not admins or inspectors) named in a schedule cell.
export function findTeachersNamedIn(db: Database, value: unknown) {
  return teachersNamedIn(db, value);
}

// An admin may limit a teacher account to some courses or platoons: lessons elsewhere are not theirs.
function withinAssignments(assignments: Array<{ course: number; team: number }>, course: number, team: number) {
  return !assignments.length || assignments.some((assignment) => assignment.course === course && (assignment.team === WHOLE_COURSE_TEAM || assignment.team === team));
}

// Whether a teacher account may hold a lesson of this course/team (it is not limited to other courses).
export function teacherCoversTeam(teacher: any, course: unknown, team: unknown) {
  return withinAssignments(normalizeAssignedCourses(teacher?.assignedCourses), Number(course), Number(team));
}

// A schedule row belongs to its stored account IDs, within that account's course/team limits.
export function scheduleRowBelongsToTeacher(teacher: any, item: any) {
  if (!teacher || getUserRole(teacher) !== 'teacher') return false;
  if (!scheduleRowNamesTeacher(item, teacher)) return false;
  return teacherCoversTeam(teacher, item?.course, item?.team);
}

export function isScheduleItemAssignedToTeacher(db: Database, item: any, teacherId?: string) {
  return scheduleRowBelongsToTeacher(teacherId ? db.teachers?.[teacherId] : null, item);
}

function lessonKey(course: unknown, team: unknown, subject: unknown, date?: unknown) {
  const base = `${Number(course)}:${Number(team)}:${subjectKey(subject)}`;
  return date === undefined ? base : `${base}:${String(date || '').slice(0, 10)}`;
}

function buildLessonIndexForTeacher(db: Database, teacher: AnyRecord | null | undefined) {
  const teams = new Set<string>();
  const subjects = new Set<string>();
  const lessonsOnDate = new Set<string>();
  // A lecture's journal and a graded lesson's (seminar, practice, kollokvium) are kept apart; a
  // lesson whose kind the schedule does not name counts as both.
  const lecturesOnDate = new Set<string>();
  const gradedOnDate = new Set<string>();
  // The kinds of the teacher's graded lessons on a day ('unknown' for a lesson without a kind): a
  // record saved by a client older than lesson kinds goes to the day's one graded lesson.
  const gradedKindsOnDate = new Map<string, Set<LessonKind | 'unknown'>>();
  // Every spelling of a subject in the teacher's lessons, by course/team and normalized subject.
  const spellings = new Map<string, string[]>();
  // The teacher's own timetable rows: their warnings look only at these.
  const rows: any[] = [];
  if (teacher && getUserRole(teacher) === 'teacher') {
    for (const item of db.schedule || []) {
      const course = Number(item?.course);
      const team = Number(item?.team);
      if (!Number.isFinite(course) || !Number.isFinite(team)) continue;
      // Only lessons linked to this account: the rest belongs to colleagues.
      if (!scheduleRowBelongsToTeacher(teacher, item)) continue;
      rows.push(item);
      teams.add(teamKey(course, team));
      const subjectOfTeam = lessonKey(course, team, item?.subject);
      subjects.add(subjectOfTeam);
      const onDate = lessonKey(course, team, item?.subject, item?.date);
      lessonsOnDate.add(onDate);
      const kind = normalizeLessonKind(item?.lessonKind);
      if (kind !== 'lecture') {
        gradedOnDate.add(onDate);
        gradedKindsOnDate.set(onDate, (gradedKindsOnDate.get(onDate) || new Set<LessonKind | 'unknown'>()).add(kind || 'unknown'));
      }
      if (!kind || kind === 'lecture') lecturesOnDate.add(onDate);
      const spelling = String(item?.subject || '').trim();
      const known = spellings.get(subjectOfTeam) || [];
      if (spelling && !known.includes(spelling)) spellings.set(subjectOfTeam, [...known, spelling]);
    }
  }
  return {
    teams,
    rows,
    hasSubject: (course: unknown, team: unknown, subject: unknown) => subjects.has(lessonKey(course, team, subject)),
    hasLesson: (course: unknown, team: unknown, subject: unknown, date?: unknown) =>
      String(date || '').trim()
        ? lessonsOnDate.has(lessonKey(course, team, subject, date))
        : subjects.has(lessonKey(course, team, subject)),
    hasLessonOfKind: (course: unknown, team: unknown, subject: unknown, date: unknown, kind: LessonKindGroup) =>
      (kind === 'lecture' ? lecturesOnDate : gradedOnDate).has(lessonKey(course, team, subject, date)),
    hasGradedKind: (course: unknown, team: unknown, subject: unknown, date: unknown, kind: LessonKind) => {
      const kinds = gradedKindsOnDate.get(lessonKey(course, team, subject, date));
      return Boolean(kinds && (kinds.has(kind) || kinds.has('unknown')));
    },
    scheduledGradedKind: (course: unknown, team: unknown, subject: unknown, date: unknown): LessonKind | undefined => {
      const kinds = gradedKindsOnDate.get(lessonKey(course, team, subject, date));
      if (!kinds || kinds.size !== 1) return undefined;
      const [kind] = kinds;
      return kind === 'unknown' ? undefined : kind;
    },
    scheduledSubject: (course: unknown, team: unknown, subject: unknown) => {
      const known = spellings.get(lessonKey(course, team, subject)) || [];
      const text = String(subject || '').trim();
      return known.includes(text) ? text : known[0];
    },
  };
}

// The lessons the schedule gives a teacher, indexed for O(1) checks.
export function buildTeacherLessonIndex(db: Database, teacherId?: string) {
  const teacher = teacherId ? db.teachers?.[teacherId] : null;
  return buildLessonIndexForTeacher(db, teacher);
}

// A teacher's lessons are worked out again only when the timetable or the accounts change, not on
// every request (a full pass over the timetable takes tens of milliseconds). The unit tests change
// the state behind the database's back, so they work them out each time when REPORT_CACHE=off.
const lessonIndexCache = new Map<string, { revision: number; teacher: unknown; db: Database; index: ReturnType<typeof buildLessonIndexForTeacher> }>();
const indexCacheDisabled = typeof process !== 'undefined' && process.env?.REPORT_CACHE === 'off';

function teacherLessonIndex(db: Database, teacherId: string, teacher: AnyRecord) {
  if (indexCacheDisabled || db.teachers?.[teacherId] !== teacher) {
    return buildLessonIndexForTeacher(db, teacher);
  }
  const revision = structureRevision();
  const hit = lessonIndexCache.get(teacherId);
  if (hit && hit.revision === revision && hit.teacher === teacher && hit.db === db) return hit.index;
  const index = buildLessonIndexForTeacher(db, teacher);
  if (lessonIndexCache.size > 2000) lessonIndexCache.clear();
  lessonIndexCache.set(teacherId, { revision, teacher, db, index });
  return index;
}

export function canAccessScheduledSubject(
  db: Database,
  teacherId: string | undefined,
  subject: unknown,
  course?: unknown,
  team?: unknown,
  date?: unknown
) {
  if (!teacherId || !subject) return false;
  return buildTeacherLessonIndex(db, teacherId).hasLesson(course, team, subject, date);
}

function assignedTeamKeysForInspectorAccount(db: Database, teacher: AnyRecord | null | undefined) {
  if (!teacher || getUserRole(teacher) !== 'inspector') return new Set<string>();

  const keys = new Set<string>();
  let teamsByCourse: Map<number, Set<number>> | null = null;
  for (const item of normalizeAssignedCourses(teacher.assignedCourses)) {
    if (item.team === WHOLE_COURSE_TEAM) {
      teamsByCourse = teamsByCourse || collectTeamsByCourse(db);
      for (const team of teamsByCourse.get(item.course) || []) {
        keys.add(teamKey(item.course, team));
      }
      continue;
    }
    keys.add(teamKey(item.course, item.team));
  }
  return keys;
}

export function getAssignedTeamKeysForInspector(db: Database, teacherId?: string) {
  if (!teacherId) return new Set<string>();
  return assignedTeamKeysForInspectorAccount(db, db.teachers?.[teacherId]);
}

export function buildTeacherAssignedTeamKeys(db: Database, teacherId?: string) {
  return buildTeacherLessonIndex(db, teacherId).teams;
}

export function buildAccessibleTeamKeys(db: Database, teacherId?: string, _teacherUsername?: string) {
  if (!teacherId) return new Set<string>();
  const teacher = db.teachers?.[teacherId];
  const role = getUserRole(teacher);
  if (role === 'admin') return new Set<string>();
  if (role === 'inspector') {
    return assignedTeamKeysForInspectorAccount(db, teacher);
  }
  return buildTeacherAssignedTeamKeys(db, teacherId);
}

// The subjects an admin explicitly assigned to the account (name, id and code of each).
// An empty or missing list means no subject (never silently opens all subjects of a kafedra).
export function resolveAssignedSubjectKeys(db: Database, teacher: AnyRecord | null | undefined): Set<string> {
  const allowedSubjects = new Set<string>();
  if (!teacher) return allowedSubjects;
  const assignedSubjectIds = new Set(
    (Array.isArray(teacher.assignedSubjectIds) ? teacher.assignedSubjectIds : []).map((item: any) => String(item))
  );
  if (!assignedSubjectIds.size) return allowedSubjects;
  for (const subject of db.subjects || []) {
    if (!assignedSubjectIds.has(String(subject?.id || ''))) continue;
    if (subject.name) allowedSubjects.add(subject.name);
    if (subject.id) allowedSubjects.add(subject.id);
    if (subject.code) allowedSubjects.add(subject.code);
  }
  return allowedSubjects;
}

export function findStudent(db: Database, studentId: unknown) {
  return (db.students || []).find((item) => Number(item.id) === Number(studentId)) || null;
}

export function resolvePrincipalForAccount(
  db: Database,
  teacher: AnyRecord | null | undefined,
  explicitId?: string
): Principal | null {
  if (!teacher || typeof teacher !== 'object') return null;
  const id = explicitId || String(teacher.id || '').trim();
  if (!id) return null;

  const role = getUserRole(teacher);
  const isAdmin = role === 'admin';
  const isInspector = role === 'inspector';
  const isTeacher = role === 'teacher';
  const sysAdmin = isAdmin && isSystemAdmin(db, teacher);
  const seniorTeacher = isTeacher && isSeniorTeacherAccount(teacher);
  let roleTokenId: RoleTokenId = 'RT_TEACHER';
  if (isAdmin) roleTokenId = sysAdmin ? 'RT_SYSADMIN' : 'RT_ADMIN';
  else if (isInspector) roleTokenId = 'RT_INSPECTOR';
  else if (seniorTeacher) roleTokenId = 'RT_SENIOR_TEACHER';
  const canonicalRole = ROLE_TOKEN_DEFINITIONS[roleTokenId].canonicalRole;
  const { departmentId, scope } = resolveDepartmentScope(db, teacher);
  const rightsTemplate = rightsTemplateOf(db, teacher);
  const rights = effectiveRights(role, rightsTemplate);
  const allowedSubjects = resolveAssignedSubjectKeys(db, teacher);

  const assignments = isInspector ? normalizeAssignedCourses(teacher.assignedCourses) : [];
  const managesTeam = (course: unknown, team: unknown) => {
    if (isAdmin) return true;
    if (!isInspector) return false;
    const courseNo = Number(course);
    const teamNo = Number(team);
    return assignments.some(
      (item) => item.course === courseNo && (item.team === WHOLE_COURSE_TEAM || item.team === teamNo)
    );
  };
  const managesWholeCourse = (course: unknown) =>
    isAdmin || (isInspector && assignments.some((item) => item.course === Number(course) && item.team === WHOLE_COURSE_TEAM));

  const lessons = isTeacher ? teacherLessonIndex(db, id, teacher) : null;
  const teamKeys = isAdmin
    ? new Set<string>()
    : isInspector
      ? assignedTeamKeysForInspectorAccount(db, teacher)
      : lessons!.teams;

  // Rights narrow a role's own sections only: sections outside the account's role stay
  // the role guards' and handlers' responsibility.
  const principalHasRight = (keys: string | string[], level: Exclude<Level, 'none'> = 'view'): boolean => {
    const own = (Array.isArray(keys) ? keys : [keys]).filter((key) => rightOf(key)?.roles.includes(role));
    if (!own.length) return true;
    return own.some((key) => hasRight(rights, key, level));
  };

  const principalHasAnyRight = (pairs: Array<[string, Exclude<Level, 'none'>]>): boolean => {
    const own = pairs.filter(([key]) => rightOf(key)?.roles.includes(role));
    if (!own.length) return true;
    return own.some(([key, level]) => hasRight(rights, key, level));
  };

  return {
    id,
    username: String(teacher.username || ''),
    teacher,
    isActive: teacher.isActive !== false,
    role,
    roleTokenId,
    canonicalRole,
    isAdmin,
    isSystemAdmin: sysAdmin,
    isInspector,
    isSeniorTeacher: seniorTeacher,
    isTeacher,
    isManager: isAdmin || isInspector,
    kafedra: departmentId,
    departmentId,
    scope,
    allowedSubjects,
    rightsTemplate,
    rights,
    hasRight: principalHasRight,
    hasAnyRight: principalHasAnyRight,
    coversTeam: (course, team) => (isAdmin || isInspector ? managesTeam(course, team) : lessons!.teams.has(teamKey(course, team))),
    managesTeam,
    managesWholeCourse,
    managedCourses: new Set(assignments.map((item) => item.course)),
    hasLesson: (course, team, subject, date) => Boolean(lessons?.hasLesson(course, team, subject, date)),
    hasLessonOfKind: (course, team, subject, date, kind) => Boolean(lessons?.hasLessonOfKind(course, team, subject, date, kind)),
    hasGradedKind: (course, team, subject, date, kind) => Boolean(lessons?.hasGradedKind(course, team, subject, date, kind)),
    scheduledGradedKind: (course, team, subject, date) => lessons?.scheduledGradedKind(course, team, subject, date),
    hasSubject: (course, team, subject) => Boolean(lessons?.hasSubject(course, team, subject)),
    scheduledSubject: (course, team, subject) => lessons?.scheduledSubject(course, team, subject),
    teamKeys,
    ownLessons: lessons?.rows || [],
  };
}

export function resolvePrincipal(db: Database, teacherId?: string): Principal | null {
  if (!teacherId) return null;
  const teacher = db.teachers?.[teacherId];
  if (!teacher) return null;
  return resolvePrincipalForAccount(db, teacher, teacherId);
}

export const getViewerAccess = resolvePrincipal;

const LOGIN_REQUIRED_ERROR = 'Giriş icazəsi tələb olunur';
const ACCOUNT_NOT_FOUND_ERROR = 'Müəllim tapılmadı';
const GRANT_REFUSED_ERROR = 'Özünüzdə olmayan səlahiyyəti başqasına verə bilməzsiniz';

export function authorizeRole(
  principal: Principal | null,
  role: RoleRequirement,
  options: RoleCheckOptions = {}
): AuthDecision {
  const authenticated = options.authenticated ?? Boolean(principal);
  if (!authenticated) {
    return { ok: false, status: 401, error: LOGIN_REQUIRED_ERROR };
  }
  if (!principal) {
    return { ok: false, status: 403, error: ACCOUNT_NOT_FOUND_ERROR };
  }
  if (role === 'admin') {
    return principal.isAdmin
      ? { ok: true }
      : { ok: false, status: 403, error: options.message ?? 'Admin icazəsi tələb olunur' };
  }
  if (role === 'manager') {
    return principal.isManager
      ? { ok: true }
      : { ok: false, status: 403, error: options.message ?? 'Admin və ya inspektor icazəsi tələb olunur' };
  }
  return principal.isSystemAdmin
    ? { ok: true }
    : { ok: false, status: 403, error: options.message ?? 'Texniki panel yalnız texniki administrator üçündür' };
}

export function authorizeDataCategory(
  principal: Principal | null,
  categoryId: DataCategoryId,
  options: DataCategoryCheckOptions = {}
): DataCategoryDecision {
  const policy = getDataCategoryPolicy(categoryId);
  const allowedRoles = options.allowedRoles ?? policy.allowedRoleTokenIds;
  const allowAnonymous = options.allowAnonymous ?? policy.allowAnonymous;
  const authenticated = options.authenticated ?? Boolean(principal);

  if (!authenticated) {
    if (allowAnonymous) {
      return { ok: true, categoryId, sensitivity: policy.sensitivity };
    }
    return {
      ok: false,
      status: 401,
      error: LOGIN_REQUIRED_ERROR,
      categoryId,
      sensitivity: policy.sensitivity,
    };
  }

  if (!principal || !allowedRoles.includes(principal.roleTokenId)) {
    return {
      ok: false,
      status: 403,
      error: 'Bu məlumat kateqoriyasına giriş səlahiyyətiniz yoxdur',
      categoryId,
      sensitivity: policy.sensitivity,
    };
  }

  return { ok: true, categoryId, sensitivity: policy.sensitivity };
}

export function authorizeRight(
  principal: Principal | null,
  keys: string | string[],
  level: Exclude<Level, 'none'> = 'view',
  authenticated = Boolean(principal)
): AuthDecision {
  if (!authenticated) {
    return { ok: false, status: 401, error: LOGIN_REQUIRED_ERROR };
  }
  if (!principal || !principal.hasRight(keys, level)) {
    return {
      ok: false,
      status: 403,
      error:
        level === 'edit'
          ? 'Bu bölmədə dəyişiklik etmək səlahiyyətiniz yoxdur'
          : 'Bu bölməyə baxmaq səlahiyyətiniz yoxdur',
    };
  }
  return { ok: true };
}

export function authorizeAnyRight(
  principal: Principal | null,
  pairs: Array<[string, Exclude<Level, 'none'>]>,
  authenticated = Boolean(principal)
): AuthDecision {
  if (!authenticated) {
    return { ok: false, status: 401, error: LOGIN_REQUIRED_ERROR };
  }
  if (!principal || !principal.hasAnyRight(pairs)) {
    return {
      ok: false,
      status: 403,
      error: 'Bu bölməyə baxmaq səlahiyyətiniz yoxdur',
    };
  }
  return { ok: true };
}

// Protects technical administrators and accounts with wider rights from lesser admins.
export function authorizeAccountModification(
  db: Database,
  editor: Principal | null,
  targetId: string
): AuthDecision {
  const target = targetId ? db.teachers?.[targetId] : undefined;
  if (!target) return { ok: true };
  if (editor?.isSystemAdmin) return { ok: true };

  if (target.systemAdmin === true && getUserRole(target) === 'admin') {
    return {
      ok: false,
      status: 403,
      error: 'Texniki administratorun hesabını yalnız texniki administrator dəyişə bilər',
    };
  }

  if (
    editor &&
    target !== editor.teacher &&
    !rightsWithin(accountRights(db, target), editor.rights, editor.role)
  ) {
    return {
      ok: false,
      status: 403,
      error: 'Bu hesabın səlahiyyəti sizinkindən genişdir: onu yalnız texniki administrator dəyişə bilər',
    };
  }

  return { ok: true };
}

// No one gives more than they hold: a non-sysadmin editor may not create or update an account
// whose resulting rights open any section wider than the editor's own.
export function authorizeRightGrant(
  db: Database,
  editor: Principal | null,
  role: UserRole,
  title: unknown,
  ownRights: RightsMap | null
): string | null {
  if (!editor) return GRANT_REFUSED_ERROR;
  if (editor.isSystemAdmin) return null;
  const wanted = effectiveRights(role, ownRights ?? positionOf(personnelOf(db), title, role)?.rights ?? null);
  return rightsWithin(wanted, editor.rights, editor.role) ? null : GRANT_REFUSED_ERROR;
}

export function authorizeStudentAccess(
  db: Database,
  principal: Principal | null,
  studentId: number
): StudentAccessDecision {
  const student = findStudent(db, studentId);
  if (!student) {
    return { ok: false, status: 404, error: 'Kursant tapılmadı' };
  }
  if (principal?.coversTeam(student.course, student.team)) {
    return { ok: true, student };
  }
  return { ok: false, status: 403, error: 'Bu kursant üzrə giriş icazəniz yoxdur' };
}

export function authorizeDepartmentScope(
  principal: Pick<Principal, 'roleTokenId' | 'kafedra'> | null | undefined,
  requestedKafedra?: unknown
): DepartmentScopeDecision {
  const roleTokenId = principal?.roleTokenId ?? null;
  if (!roleTokenId || !DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS.includes(roleTokenId)) {
    return { ok: false, status: 403, error: 'Bu məlumat kateqoriyasına giriş səlahiyyətiniz yoxdur' };
  }

  const isDirector = roleTokenId === 'RT_SYSADMIN' || roleTokenId === 'RT_ADMIN';
  const requested = String(requestedKafedra || '').trim();
  const ownKafedra = String(principal?.kafedra ?? '').trim();

  if (!isDirector && requested && requested.toLowerCase() !== ownKafedra.toLowerCase()) {
    return { ok: false, status: 403, error: 'Yalnız öz kafedranızın jurnal məlumatlarına baxa bilərsiniz' };
  }
  const department = isDirector ? (requested || null) : ownKafedra;
  if (!isDirector && !department) {
    return { ok: false, status: 403, error: 'Hesaba bağlı kafedra tapılmadı' };
  }
  return { ok: true, department, isDirector, roleTokenId };
}

export function isRecordOwnedByTeacher(record: any, teacherId?: string, teacherUsername?: string): boolean {
  if (!record) return false;
  if (teacherId && record.createdById && record.createdById === teacherId) return true;
  if (record.createdById) return false;
  const recordTeacher = String(record.teacher || record.createdByUsername || '').trim().toLowerCase();
  const username = String(teacherUsername || '').trim().toLowerCase();
  return Boolean(recordTeacher && username && recordTeacher === username);
}

export function canWriteAcademicRecords(db: Database, teacherId?: string): boolean {
  return Boolean(resolvePrincipal(db, teacherId));
}

export function deleteAccessFor(principal: Principal | null, teamKeys: string[]): DeleteAccess {
  if (!principal) return 'none';
  if (principal.isAdmin) return 'full';
  if (principal.isInspector) {
    return teamKeys.length > 0 && teamKeys.every((key) => {
      const [course, team] = key.split(':');
      return principal.managesTeam(course, team);
    })
      ? 'full'
      : 'none';
  }
  return 'own';
}

// Admins delete anything. Inspectors delete without ownership or lock checks, but only inside
// their assigned courses (teamKeys are the "course:team" keys the record belongs to).
// Teachers ('own') are limited to the records they could edit.
export function getDeleteAccess(db: Database, teacherId: string | undefined, teamKeys: string[]): DeleteAccess {
  return deleteAccessFor(resolvePrincipal(db, teacherId), teamKeys);
}

export function canManageSchedule(db: Database, teacherId?: string): boolean {
  return Boolean(resolvePrincipal(db, teacherId)?.isManager);
}

// A teacher may change a record only when it is theirs. A record that knows its author is matched by
// id only: a new account that reuses an old username or name must not inherit someone else's grades.
export function canModifyRecordFor(principal: Principal | null, record: any): boolean {
  if (!principal) return false;
  if (principal.isAdmin) return true;
  if (record?.createdById) return record.createdById === principal.id;
  return isRecordOwnedByTeacher(record, principal.id, principal.username);
}

export function canModifyRecord(
  db: Database,
  record: any,
  teacherId?: string,
  teacherUsername?: string
): boolean {
  if (!teacherId) return false;
  if (isAdminUser(db, teacherId)) return true;
  if (record?.createdById) return record.createdById === teacherId;
  return isRecordOwnedByTeacher(record, teacherId, teacherUsername);
}

export function getTeacherIdentity(teacher?: { id?: string; username?: string }) {
  return {
    id: teacher?.id || 'system',
    username: teacher?.username || 'system',
  };
}
