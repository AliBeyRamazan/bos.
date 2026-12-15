// Structured security audit repository (`security_audit_logs` table in PostgreSQL,
// bounded in-memory buffer in tests/demo). Tracks login_success, login_failed,
// 403 access_denied, token_rotated, logout, data_mutation, and security_alert events.
import { getQueryRunner, type QueryRunner } from '../init.js';
import { isDataCategoryId, type DataCategoryId } from '../../security/dataClassification.js';
import { isRoleTokenId, type RoleTokenId } from '../../security/roleTokens.js';
import {
  createBoundedMemoryLog,
  normalizeLogBounds,
  queryPaginatedLogTable,
  type LogPage,
} from './logTableRepository.js';

export type SecurityAuditEventType =
  | 'login_success'
  | 'login_failed'
  | 'access_denied'
  | 'token_rotated'
  | 'logout'
  | 'data_mutation'
  | 'security_alert';

export const SECURITY_AUDIT_EVENT_TYPES: readonly SecurityAuditEventType[] = Object.freeze([
  'login_success',
  'login_failed',
  'access_denied',
  'token_rotated',
  'logout',
  'data_mutation',
  'security_alert',
]);

const EVENT_TYPE_SET: ReadonlySet<string> = new Set(SECURITY_AUDIT_EVENT_TYPES);

export function isSecurityAuditEventType(value: unknown): value is SecurityAuditEventType {
  return typeof value === 'string' && EVENT_TYPE_SET.has(value);
}

export interface SecurityAuditRecord {
  id: string;
  occurredAt: string;
  eventType: SecurityAuditEventType;
  actorId: string | null;
  roleTokenId: RoleTokenId | null;
  dataCategory: DataCategoryId;
  action: string;
  method: string;
  path: string;
  statusCode: number;
  clientIp: string | null;
  requestId: string;
}

export interface SecurityAuditQuery {
  eventType?: SecurityAuditEventType;
  actorId?: string;
  dataCategory?: DataCategoryId;
  limit?: number;
  offset?: number;
}

export type SecurityAuditPage = LogPage<SecurityAuditRecord>;

const memorySecurityEvents = createBoundedMemoryLog<SecurityAuditRecord>();

const SELECT_COLUMNS = `
  id AS "id",
  occurred_at AS "occurredAt",
  event_type AS "eventType",
  actor_id AS "actorId",
  role_token_id AS "roleTokenId",
  data_category AS "dataCategory",
  action AS "action",
  method AS "method",
  path AS "path",
  status_code AS "statusCode",
  client_ip AS "clientIp",
  request_id AS "requestId"`;

function mapAuditRow(row: Record<string, unknown>): SecurityAuditRecord {
  return {
    id: String(row.id ?? ''),
    occurredAt: row.occurredAt instanceof Date ? row.occurredAt.toISOString() : String(row.occurredAt ?? ''),
    eventType: isSecurityAuditEventType(row.eventType) ? row.eventType : 'security_alert',
    actorId: row.actorId ? String(row.actorId) : null,
    roleTokenId: isRoleTokenId(row.roleTokenId) ? row.roleTokenId : null,
    dataCategory: isDataCategoryId(row.dataCategory) ? row.dataCategory : 'PUBLIC_META',
    action: String(row.action ?? ''),
    method: String(row.method ?? 'GET'),
    path: String(row.path ?? ''),
    statusCode: Number(row.statusCode ?? 200),
    clientIp: row.clientIp ? String(row.clientIp) : null,
    requestId: String(row.requestId ?? ''),
  };
}

export function recordSecurityAuditEventInMemory(entry: SecurityAuditRecord, maxEntries?: number): void {
  memorySecurityEvents.push(entry, maxEntries);
}

export async function recordSecurityAuditEvent(
  entry: SecurityAuditRecord,
  runner: QueryRunner | null = getQueryRunner()
): Promise<void> {
  if (!runner) {
    memorySecurityEvents.push(entry);
    return;
  }
  await runner.query(
    `INSERT INTO security_audit_logs (
      id, occurred_at, event_type, actor_id, role_token_id, data_category,
      action, method, path, status_code, client_ip, request_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    ON CONFLICT (id) DO NOTHING`,
    [
      entry.id,
      entry.occurredAt,
      entry.eventType,
      entry.actorId,
      entry.roleTokenId,
      entry.dataCategory,
      entry.action,
      entry.method,
      entry.path,
      entry.statusCode,
      entry.clientIp,
      entry.requestId,
    ]
  );
}

export async function listSecurityAuditEvents(
  query: SecurityAuditQuery = {},
  runner: QueryRunner | null = getQueryRunner()
): Promise<SecurityAuditPage> {
  const { limit, offset } = normalizeLogBounds(query.limit, query.offset);

  if (!runner) {
    return memorySecurityEvents.query(
      (item) =>
        (!query.eventType || item.eventType === query.eventType) &&
        (!query.actorId || item.actorId === query.actorId) &&
        (!query.dataCategory || item.dataCategory === query.dataCategory),
      limit,
      offset
    );
  }

  return queryPaginatedLogTable(runner, {
    table: 'security_audit_logs',
    selectColumns: SELECT_COLUMNS,
    orderByColumn: 'occurred_at',
    filters: [
      { column: 'event_type', value: query.eventType },
      { column: 'actor_id', value: query.actorId },
      { column: 'data_category', value: query.dataCategory },
    ],
    limit,
    offset,
    mapRow: mapAuditRow,
  });
}

export function resetMemorySecurityAuditEvents(): void {
  memorySecurityEvents.reset();
}
