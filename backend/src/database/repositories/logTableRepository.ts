// Shared helper for bounded in-memory log ring buffers and paginated filtered PostgreSQL queries.
import type { QueryRunner } from '../init.js';

export interface LogPage<T> {
  items: T[];
  total: number;
}

export interface SqlFilterClause {
  column: string;
  value: unknown;
}

export interface BoundedMemoryLog<T> {
  push(entry: T, maxEntries?: number): void;
  query(predicate: (item: T) => boolean, limit: number, offset: number): LogPage<T>;
  reset(): void;
}

export function createBoundedMemoryLog<T extends object>(defaultMaxEntries = 5000): BoundedMemoryLog<T> {
  const entries: T[] = [];

  return {
    push(entry: T, maxEntries = defaultMaxEntries): void {
      entries.push({ ...entry });
      if (entries.length > maxEntries) {
        entries.splice(0, entries.length - maxEntries);
      }
    },
    query(predicate: (item: T) => boolean, limit: number, offset: number): LogPage<T> {
      const filtered: T[] = [];
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const item = entries[index];
        if (predicate(item)) filtered.push({ ...item });
      }
      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
      };
    },
    reset(): void {
      entries.length = 0;
    },
  };
}

export function normalizeLogBounds(limit?: number, offset?: number): { limit: number; offset: number } {
  return {
    limit: Math.min(500, Math.max(1, Math.floor(limit ?? 100))),
    offset: Math.max(0, Math.floor(offset ?? 0)),
  };
}

export async function queryPaginatedLogTable<T>(
  runner: QueryRunner,
  config: {
    table: string;
    selectColumns: string;
    orderByColumn: string;
    filters: SqlFilterClause[];
    limit: number;
    offset: number;
    mapRow: (row: Record<string, unknown>) => T;
  }
): Promise<LogPage<T>> {
  const conditions: string[] = [];
  const filterValues: unknown[] = [];

  for (const filter of config.filters) {
    if (filter.value === undefined) continue;
    filterValues.push(filter.value);
    conditions.push(`${filter.column} = $${filterValues.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const pageValues = [...filterValues, config.limit, config.offset];
  const limitParam = `$${filterValues.length + 1}`;
  const offsetParam = `$${filterValues.length + 2}`;

  const [countResult, rowsResult] = await Promise.all([
    runner.query(
      `SELECT COUNT(*)::int AS "total" FROM ${config.table} ${whereClause}`,
      filterValues
    ),
    runner.query(
      `SELECT
        ${config.selectColumns}
      FROM ${config.table}
      ${whereClause}
      ORDER BY ${config.orderByColumn} DESC
      LIMIT ${limitParam} OFFSET ${offsetParam}`,
      pageValues
    ),
  ]);

  return {
    items: rowsResult.rows.map(config.mapRow),
    total: Number(countResult.rows[0]?.total ?? 0),
  };
}
