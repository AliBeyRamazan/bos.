// Canonical pagination helpers (pure, zero dependency on security/).
import type { Request, Response } from 'express';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 1000;
export const MAX_V1_PAGE_SIZE = 200;

export interface PaginationMeta {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

export interface PaginatedSlice<T> {
  readonly records: T[];
  readonly pagination: PaginationMeta;
  readonly applied: boolean;
}

export interface PaginationHeaderTarget {
  setHeader(name: string, value: string): unknown;
}

export interface PaginationOptions {
  readonly enforceDefault?: boolean;
  readonly defaultLimit?: number;
  readonly maxLimit?: number;
}

function readNonNegativeInteger(value: unknown): number | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function resolvePaginationParams(
  query: Record<string, unknown> | undefined,
  options: { defaultLimit?: number; maxLimit?: number } = {}
): { page: number; limit: number; offset: number; requested: boolean } {
  const maxLimit = options.maxLimit ?? MAX_PAGE_SIZE;
  const defaultLimit = Math.min(options.defaultLimit ?? DEFAULT_PAGE_SIZE, maxLimit);
  const rawLimit = readNonNegativeInteger(query?.limit);
  const rawPage = readNonNegativeInteger(query?.page);
  const rawOffset = readNonNegativeInteger(query?.offset);
  const requested = rawLimit !== null || rawPage !== null || rawOffset !== null;

  const limit = Math.min(Math.max(rawLimit ?? defaultLimit, 1), maxLimit);
  const offset = rawPage !== null ? (Math.max(rawPage, 1) - 1) * limit : (rawOffset ?? 0);
  const page = Math.floor(offset / limit) + 1;
  return { page, limit, offset, requested };
}

export function paginateRows<T>(
  rows: T[],
  query: Record<string, unknown> | undefined,
  options: PaginationOptions = {}
): PaginatedSlice<T> {
  const params = resolvePaginationParams(query, options);
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / params.limit));
  const pagination: PaginationMeta = {
    page: params.page,
    limit: params.limit,
    total,
    totalPages,
  };
  const applied = params.requested || Boolean(options.enforceDefault);
  return {
    records: applied ? rows.slice(params.offset, params.offset + params.limit) : rows,
    pagination,
    applied,
  };
}

export function applyPaginationHeaders(res: PaginationHeaderTarget, pagination: PaginationMeta): void {
  res.setHeader('X-Total-Count', String(pagination.total));
  res.setHeader('X-Page', String(pagination.page));
  res.setHeader('X-Limit', String(pagination.limit));
  res.setHeader('X-Total-Pages', String(pagination.totalPages));
}

// Array-preserving pagination for /api/* routes (?page=&limit= or ?limit=&offset=).
export function paginate<T>(
  req: Request,
  res: Response,
  rows: T[],
  options: PaginationOptions = {}
): T[] {
  const paged = paginateRows(rows, req.query as Record<string, unknown> | undefined, options);
  if (!paged.applied) return rows;
  applyPaginationHeaders(res, paged.pagination);
  return paged.records;
}
