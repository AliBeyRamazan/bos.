// Unified API request log repository: stores every /api/* call (reads and writes) in PostgreSQL
// `api_request_logs` (or bounded in-memory buffer when running against memory.ts).
// Never persists query strings, request bodies, passwords, or raw tokens.
import { getQueryRunner, type QueryRunner } from '../init.js';
import {
  getDataCategoryPolicy,
  isDataCategoryId,
  isDataSensitivity,
  type DataCategoryId,
  type DataSensitivity,
} from '../../security/dataClassification.js';
import { isRoleTokenId, type RoleTokenId } from '../../security/roleTokens.js';
import {
  createBoundedMemoryLog,
  normalizeLogBounds,
  queryPaginatedLogTable,
  type LogPage,
} from './logTableRepository.js';

export interface ApiRequestLogRecord {
  requestId: string;
  requestedAt: string;
  method: string;
  path: string;
  dataCategory: DataCategoryId;
  sensitivity: DataSensitivity;
  actorId: string | null;
  roleTokenId: RoleTokenId | null;
  tokenId: string | null;
  statusCode: number;
  latencyMs: number;
  clientIp: string | null;
}

export interface ApiRequestLogQuery {
  category?: DataCategoryId;
  actorId?: string;
  roleTokenId?: RoleTokenId;
  limit?: number;
  offset?: number;
}

export type ApiRequestLogPage = LogPage<ApiRequestLogRecord>;

const memoryLogs = createBoundedMemoryLog<ApiRequestLogRecord>();

const SELECT_COLUMNS = `
  request_id AS "requestId",
  requested_at AS "requestedAt",
  method AS "method",
  path AS "path",
  data_category AS "dataCategory",
  sensitivity AS "sensitivity",
  actor_id AS "actorId",
  role_token_id AS "roleTokenId",
  token_id AS "tokenId",
  status_code AS "statusCode",
  latency_ms AS "latencyMs",
  client_ip AS "clientIp"`;

function mapLogRow(row: Record<string, unknown>): ApiRequestLogRecord {
  const dataCategory: DataCategoryId = isDataCategoryId(row.dataCategory) ? row.dataCategory : 'PUBLIC_META';
  const sensitivity: DataSensitivity = isDataSensitivity(row.sensitivity)
    ? row.sensitivity
    : getDataCategoryPolicy(dataCategory).sensitivity;
  return {
    requestId: String(row.requestId ?? ''),
    requestedAt: row.requestedAt instanceof Date ? row.requestedAt.toISOString() : String(row.requestedAt ?? ''),
    method: String(row.method ?? 'GET'),
    path: String(row.path ?? ''),
    dataCategory,
    sensitivity,
    actorId: row.actorId ? String(row.actorId) : null,
    roleTokenId: isRoleTokenId(row.roleTokenId) ? row.roleTokenId : null,
    tokenId: row.tokenId ? String(row.tokenId) : null,
    statusCode: Number(row.statusCode ?? 200),
    latencyMs: Number(row.latencyMs ?? 0),
    clientIp: row.clientIp ? String(row.clientIp) : null,
  };
}

export function recordApiRequestLogInMemory(entry: ApiRequestLogRecord, maxEntries?: number): void {
  memoryLogs.push(entry, maxEntries);
}

export async function recordApiRequestLog(
  entry: ApiRequestLogRecord,
  runner: QueryRunner | null = getQueryRunner()
): Promise<void> {
  if (!runner) {
    memoryLogs.push(entry);
    return;
  }
  await runner.query(
    `INSERT INTO api_request_logs (
      request_id, requested_at, method, path, data_category, sensitivity,
      actor_id, role_token_id, token_id, status_code, latency_ms, client_ip
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    ON CONFLICT (request_id) DO NOTHING`,
    [
      entry.requestId,
      entry.requestedAt,
      entry.method,
      entry.path,
      entry.dataCategory,
      entry.sensitivity,
      entry.actorId,
      entry.roleTokenId,
      entry.tokenId,
      entry.statusCode,
      entry.latencyMs,
      entry.clientIp,
    ]
  );
}

export async function listApiRequestLogs(
  query: ApiRequestLogQuery = {},
  runner: QueryRunner | null = getQueryRunner()
): Promise<ApiRequestLogPage> {
  const { limit, offset } = normalizeLogBounds(query.limit, query.offset);

  if (!runner) {
    return memoryLogs.query(
      (item) =>
        (!query.category || item.dataCategory === query.category) &&
        (!query.actorId || item.actorId === query.actorId) &&
        (!query.roleTokenId || item.roleTokenId === query.roleTokenId),
      limit,
      offset
    );
  }

  return queryPaginatedLogTable(runner, {
    table: 'api_request_logs',
    selectColumns: SELECT_COLUMNS,
    orderByColumn: 'requested_at',
    filters: [
      { column: 'data_category', value: query.category },
      { column: 'actor_id', value: query.actorId },
      { column: 'role_token_id', value: query.roleTokenId },
    ],
    limit,
    offset,
    mapRow: mapLogRow,
  });
}

export function resetMemoryApiRequestLogs(): void {
  memoryLogs.reset();
}
