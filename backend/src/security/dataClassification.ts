// Canonical Data Classification registry and allow-list/redaction sanitizer for all 17 data categories.
// Pure module (no Node-only APIs) so backend and browser demo-backend share exact policies.
import { SENSITIVE_CADET_FAMILY_FIELDS } from '../services/family.js';
import {
  ADMIN_ROLE_TOKEN_IDS,
  ALL_ROLE_TOKEN_IDS,
  MANAGER_ROLE_TOKEN_IDS,
  type RoleTokenId,
} from './roleTokens.js';

export const DATA_SENSITIVITIES = Object.freeze([
  'PUBLIC',
  'INTERNAL_REFERENCE',
  'ACADEMIC_OPERATIONAL',
  'CONFIDENTIAL_PII',
  'RESTRICTED_SECURITY',
] as const);

export type DataSensitivity = (typeof DATA_SENSITIVITIES)[number];

export type DataCategoryId =
  | 'PUBLIC_META'
  | 'AUTH_SESSIONS'
  | 'ACCOUNTS'
  | 'CATALOG'
  | 'SCHEDULE'
  | 'CADETS_CORE'
  | 'CADETS_SENSITIVE_PII'
  | 'GRADES'
  | 'ATTENDANCE'
  | 'JOURNAL'
  | 'EXAMS'
  | 'CLUBS'
  | 'REQUESTS'
  | 'ARCHIVE'
  | 'ANALYTICS_REPORTS'
  | 'AUDIT_AND_MONITORING'
  | 'SYSTEM_CONFIG';

export type LogPayloadPolicy = 'METADATA_ONLY' | 'REDACTED_DIFF' | 'NEVER_LOG_BODY';

export interface DataCategoryPolicy {
  readonly categoryId: DataCategoryId;
  readonly slug: string;
  readonly sensitivity: DataSensitivity;
  readonly allowAnonymous: boolean;
  readonly allowedRoleTokenIds: readonly RoleTokenId[];
  readonly storageSource: string;
  readonly allowedResponseFields: readonly string[];
  readonly redactedFields: readonly string[];
  readonly logPayloadPolicy: LogPayloadPolicy;
  readonly description: string;
}

export type ProjectionRecord = Record<string, unknown>;

const SECRET_ACCOUNT_FIELDS: readonly string[] = Object.freeze([
  'password',
  'passwordResetToken',
  'passwordResetExpiry',
  'loginPasswordPlain',
  'authVersion',
  'failedLoginAttempts',
  'lockedUntil',
]);

export const CADET_CORE_FIELDS: readonly string[] = Object.freeze([
  'id',
  'name',
  'surname',
  'studentNumber',
  'course',
  'team',
  'kafedra',
  'email',
  'phone',
  'createdAt',
  'updatedAt',
]);

const SENSITIVE_CADET_FIELDS: readonly string[] = SENSITIVE_CADET_FAMILY_FIELDS;

export const DATA_CLASSIFICATION: Readonly<Record<DataCategoryId, DataCategoryPolicy>> = Object.freeze({
  PUBLIC_META: {
    categoryId: 'PUBLIC_META',
    slug: 'public-meta',
    sensitivity: 'PUBLIC',
    allowAnonymous: true,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'app_state.settings',
    allowedResponseFields: ['status', 'message', 'academyName', 'siteName', 'methods', 'announcement'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'METADATA_ONLY',
    description: 'Public health probe, sign-in method discovery, and non-secret academy branding settings.',
  },
  AUTH_SESSIONS: {
    categoryId: 'AUTH_SESSIONS',
    slug: 'auth-sessions',
    sensitivity: 'RESTRICTED_SECURITY',
    allowAnonymous: true,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'auth_sessions',
    allowedResponseFields: ['token', 'tokenId', 'teacher', 'session', 'idleLimitSeconds', 'remainingSeconds', 'expiresAt', 'rights', 'roleTokenId'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'NEVER_LOG_BODY',
    description: 'Authentication, proprietary session token issuance/rotation/revocation, and session status.',
  },
  ACCOUNTS: {
    categoryId: 'ACCOUNTS',
    slug: 'accounts',
    sensitivity: 'CONFIDENTIAL_PII',
    allowAnonymous: false,
    allowedRoleTokenIds: ADMIN_ROLE_TOKEN_IDS,
    storageSource: 'app_state.teachers',
    allowedResponseFields: ['id', 'username', 'name', 'surname', 'title', 'rank', 'kafedra', 'email', 'phone', 'isAdmin', 'isInspector', 'isSeniorTeacher', 'systemAdmin', 'role', 'roleTokenId', 'assignedCourses', 'rights', 'isActive', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Staff, teacher, inspector, and administrator account records and access assignments.',
  },
  CATALOG: {
    categoryId: 'CATALOG',
    slug: 'catalog',
    sensitivity: 'INTERNAL_REFERENCE',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'app_state.{kafedras,subjects,rooms,calendarEvents,personnel}',
    allowedResponseFields: ['id', 'name', 'code', 'kafedra', 'title', 'kind', 'capacity', 'plan', 'start', 'end', 'courses', 'blocksLessons', 'ranks', 'positions', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Departments (kafedras), subjects, MTP plans, rooms, academic calendar, and personnel catalogs.',
  },
  SCHEDULE: {
    categoryId: 'SCHEDULE',
    slug: 'schedule',
    sensitivity: 'INTERNAL_REFERENCE',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'app_state.schedule',
    allowedResponseFields: ['id', 'course', 'team', 'date', 'day', 'startTime', 'endTime', 'subject', 'lessonKind', 'topic', 'teacher', 'teacherIds', 'room', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Course/platoon timetable lessons, teacher assignments, and schedule imports.',
  },
  CADETS_CORE: {
    categoryId: 'CADETS_CORE',
    slug: 'cadets',
    sensitivity: 'CONFIDENTIAL_PII',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'app_state.students',
    allowedResponseFields: CADET_CORE_FIELDS,
    redactedFields: [...SENSITIVE_CADET_FIELDS, ...SECRET_ACCOUNT_FIELDS],
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Active cadet directory, platoon/team assignments, and yearly course promotion.',
  },
  CADETS_SENSITIVE_PII: {
    categoryId: 'CADETS_SENSITIVE_PII',
    slug: 'cadets-family',
    sensitivity: 'CONFIDENTIAL_PII',
    allowAnonymous: false,
    allowedRoleTokenIds: MANAGER_ROLE_TOKEN_IDS,
    storageSource: 'app_state.{students.family,studentNotes}',
    allowedResponseFields: ['id', 'studentId', 'family', 'familyStatus', 'guardian', 'familyNote', 'note', 'text', 'authorId', 'authorName', 'createdById', 'createdByUsername', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'METADATA_ONLY',
    description: 'Restricted cadet family situation records and leadership/inspector private notes.',
  },
  GRADES: {
    categoryId: 'GRADES',
    slug: 'grades',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'journal_records(collection=grades)',
    allowedResponseFields: ['id', 'studentId', 'courseId', 'teamId', 'subject', 'date', 'grade', 'note', 'teacher', 'teacherName', 'createdById', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Cadet lesson grades, free-work evaluations, and grade modifications.',
  },
  ATTENDANCE: {
    categoryId: 'ATTENDANCE',
    slug: 'attendance',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'journal_records(collection=attendance)',
    allowedResponseFields: ['id', 'studentId', 'courseId', 'teamId', 'subject', 'date', 'status', 'lessonType', 'teacher', 'teacherName', 'createdById', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Cadet attendance marks and absence status records.',
  },
  JOURNAL: {
    categoryId: 'JOURNAL',
    slug: 'journal',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'journal_records(collection=grades,attendance)',
    allowedResponseFields: ['id', 'studentId', 'courseId', 'teamId', 'saved', 'grades', 'attendance', 'grade', 'status', 'lessonType', 'date', 'subject', 'lessonKind', 'journalKind', 'teacher', 'teacherName', 'createdById', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Composite lesson-level electronic journal submission operations.',
  },
  EXAMS: {
    categoryId: 'EXAMS',
    slug: 'exams',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'app_state.{examConfigs,examResults,examAbsences,examCommissions}',
    allowedResponseFields: ['id', 'studentId', 'subject', 'course', 'team', 'type', 'sequence', 'semester', 'score', 'date', 'scheme', 'commission'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Midterm and semester exam schemes, scores, absences, admission scoreboards, and commissions.',
  },
  CLUBS: {
    categoryId: 'CLUBS',
    slug: 'clubs',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    allowAnonymous: false,
    allowedRoleTokenIds: ADMIN_ROLE_TOKEN_IDS,
    storageSource: 'app_state.clubs',
    allowedResponseFields: ['id', 'name', 'description', 'capacity', 'courses', 'leaderId', 'meetingTime', 'members', 'sessions', 'active'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Extracurricular academy clubs, membership rosters, and meeting sessions.',
  },
  REQUESTS: {
    categoryId: 'REQUESTS',
    slug: 'requests',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'app_state.requests',
    allowedResponseFields: ['id', 'teacherId', 'teacherName', 'course', 'team', 'subject', 'date', 'message', 'status', 'response', 'requestType', 'createdAt', 'updatedAt'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Teacher grade-correction, unlock, and lesson handover/substitution requests.',
  },
  ARCHIVE: {
    categoryId: 'ARCHIVE',
    slug: 'archive',
    sensitivity: 'CONFIDENTIAL_PII',
    allowAnonymous: false,
    allowedRoleTokenIds: MANAGER_ROLE_TOKEN_IDS,
    storageSource: 'app_state.{archivedStudents,deletedArchive}',
    allowedResponseFields: ['id', 'type', 'label', 'deletedAt', 'deletedBy', 'name', 'surname', 'studentNumber', 'course', 'team', 'graduatedYear'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'REDACTED_DIFF',
    description: 'Graduated cadet archives and soft-deleted record snapshots with restore capability.',
  },
  ANALYTICS_REPORTS: {
    categoryId: 'ANALYTICS_REPORTS',
    slug: 'analytics',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    allowAnonymous: false,
    allowedRoleTokenIds: MANAGER_ROLE_TOKEN_IDS,
    storageSource: 'derived(journal_records,app_state,aiReports)',
    allowedResponseFields: ['id', 'source', 'summary', 'overview', 'rows', 'items', 'report', 'pipeline', 'createdAt'],
    redactedFields: [...SENSITIVE_CADET_FIELDS, ...SECRET_ACCOUNT_FIELDS],
    logPayloadPolicy: 'METADATA_ONLY',
    description: 'Leadership/inspector statistics, overviews, weekly reports, PDF/Excel/CSV exports, and AI reports.',
  },
  AUDIT_AND_MONITORING: {
    categoryId: 'AUDIT_AND_MONITORING',
    slug: 'audit',
    sensitivity: 'RESTRICTED_SECURITY',
    allowAnonymous: false,
    allowedRoleTokenIds: ALL_ROLE_TOKEN_IDS,
    storageSource: 'journal_records(collection=auditLog)+api_request_logs',
    allowedResponseFields: ['id', 'requestId', 'at', 'requestedAt', 'actorId', 'actorRole', 'roleTokenId', 'category', 'dataCategory', 'sensitivity', 'action', 'method', 'path', 'status', 'statusCode', 'latencyMs'],
    redactedFields: SECRET_ACCOUNT_FIELDS,
    logPayloadPolicy: 'METADATA_ONLY',
    description: 'Change audit log, unified API request logs, operational alerts, and system monitoring metrics.',
  },
  SYSTEM_CONFIG: {
    categoryId: 'SYSTEM_CONFIG',
    slug: 'system',
    sensitivity: 'RESTRICTED_SECURITY',
    allowAnonymous: false,
    allowedRoleTokenIds: ADMIN_ROLE_TOKEN_IDS,
    storageSource: 'app_state.{settings,personnel}+backups',
    allowedResponseFields: ['settings', 'info', 'serverInfo', 'personnel', 'admins', 'backup', 'ok', 'database', 'requiredTables', 'foundTables'],
    redactedFields: [...SECRET_ACCOUNT_FIELDS, 'jwtSecret', 'tokenPepper', 'databaseUrl'],
    logPayloadPolicy: 'METADATA_ONLY',
    description: 'Technical administrator panel, academy settings, backups, maintenance mode, and DB health diagnostics.',
  },
});

export const DATA_CATEGORY_IDS: readonly DataCategoryId[] = Object.freeze(
  Object.keys(DATA_CLASSIFICATION) as DataCategoryId[]
);

const CATEGORY_ID_SET: ReadonlySet<string> = new Set(DATA_CATEGORY_IDS);
const SENSITIVITY_SET: ReadonlySet<string> = new Set(DATA_SENSITIVITIES);

const REDACTED_SETS = new Map<DataCategoryId, ReadonlySet<string>>(
  DATA_CATEGORY_IDS.map((id) => [id, new Set(DATA_CLASSIFICATION[id].redactedFields)])
);

const ALLOWED_SETS = new Map<DataCategoryId, ReadonlySet<string>>(
  DATA_CATEGORY_IDS.map((id) => [id, new Set(DATA_CLASSIFICATION[id].allowedResponseFields)])
);

export function isDataCategoryId(value: unknown): value is DataCategoryId {
  return typeof value === 'string' && CATEGORY_ID_SET.has(value);
}

export function isDataSensitivity(value: unknown): value is DataSensitivity {
  return typeof value === 'string' && SENSITIVITY_SET.has(value);
}

export function getDataCategoryPolicy(categoryId: DataCategoryId): DataCategoryPolicy {
  return DATA_CLASSIFICATION[categoryId];
}

export function isRoleAllowedForCategory(
  categoryId: DataCategoryId,
  roleTokenId: RoleTokenId | null | undefined
): boolean {
  const policy = DATA_CLASSIFICATION[categoryId];
  if (!roleTokenId) return policy.allowAnonymous;
  return policy.allowedRoleTokenIds.includes(roleTokenId);
}

export function asRecords(items: unknown): ProjectionRecord[] {
  return Array.isArray(items)
    ? items.filter((item): item is ProjectionRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

export function sanitizeCategoryRecord(
  categoryId: DataCategoryId,
  record: ProjectionRecord,
  options: { allowListOnly?: boolean } = {}
): ProjectionRecord {
  const redacted = REDACTED_SETS.get(categoryId)!;
  const allowed = options.allowListOnly ? ALLOWED_SETS.get(categoryId)! : null;
  const output: ProjectionRecord = {};
  for (const [key, value] of Object.entries(record)) {
    if (redacted.has(key)) continue;
    if (allowed && !allowed.has(key)) continue;
    output[key] = value;
  }
  return output;
}
