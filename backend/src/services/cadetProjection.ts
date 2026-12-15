// Shared cadet & sensitive-family projection helpers for /api/students and /api/v1/categories/cadets*.
import type { Database } from '../database/state.js';
import {
  asRecords,
  sanitizeCategoryRecord,
  type ProjectionRecord,
} from '../security/dataClassification.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_V1_PAGE_SIZE,
  paginateRows,
  type PaginatedSlice,
} from '../utils/pagination.js';
import { extractCanonicalFamily } from './family.js';
import type { ViewerAccess } from '../security/accessControl.js';

export interface CadetProjectionOptions {
  readonly course?: unknown;
  readonly team?: unknown;
  readonly query?: Record<string, unknown>;
  readonly includeFamilyForManagers?: boolean;
  readonly sortByName?: boolean;
  readonly enforceDefaultPagination?: boolean;
  readonly defaultLimit?: number;
  readonly maxLimit?: number;
}

function parseNumericFilter(value: unknown): number | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// Enforces CADETS_CORE allow-list; attaches canonical nested `family` only when authorized.
export function projectCadetRecord(
  student: ProjectionRecord,
  options: { includeFamily?: boolean } = {}
): ProjectionRecord {
  const core = sanitizeCategoryRecord('CADETS_CORE', student, { allowListOnly: true });
  if (!options.includeFamily) return core;
  const family = extractCanonicalFamily(student);
  return family ? { ...core, family } : core;
}

// Projects nested `student.family` and legacy flat family keys under CADETS_SENSITIVE_PII allow-list.
export function projectCadetFamilyRecord(student: ProjectionRecord): ProjectionRecord | null {
  const family = extractCanonicalFamily(student);
  if (!family) return null;
  return sanitizeCategoryRecord(
    'CADETS_SENSITIVE_PII',
    {
      studentId: student.id,
      family,
      familyStatus: family.status || null,
      guardian: family.guardian || null,
      familyNote: family.note || null,
      ...(family.updatedAt ? { updatedAt: family.updatedAt } : {}),
    },
    { allowListOnly: true }
  );
}

// Shared cadet projection seam for legacy /api/students and /api/v1/categories/cadets.
export function projectCadets(
  db: Database,
  viewer: ViewerAccess | null | undefined,
  options: CadetProjectionOptions = {}
): PaginatedSlice<ProjectionRecord> {
  if (!viewer) {
    return paginateRows([], options.query, {
      enforceDefault: options.enforceDefaultPagination,
      defaultLimit: options.defaultLimit,
      maxLimit: options.maxLimit,
    });
  }

  const courseFilter = parseNumericFilter(options.course);
  const teamFilter = parseNumericFilter(options.team);
  const includeFamily = Boolean(options.includeFamilyForManagers && viewer.isManager);

  const visible = asRecords(db.students).filter((student) => {
    if (!viewer.coversTeam(student.course, student.team)) return false;
    if (courseFilter !== null && Number(student.course) !== courseFilter) return false;
    if (teamFilter !== null && Number(student.team) !== teamFilter) return false;
    return true;
  });

  if (options.sortByName) {
    visible.sort((a, b) => `${a.surname ?? ''} ${a.name ?? ''}`.localeCompare(`${b.surname ?? ''} ${b.name ?? ''}`, 'az'));
  }

  const projected = visible.map((student) => projectCadetRecord(student, { includeFamily }));
  return paginateRows(projected, options.query, {
    enforceDefault: options.enforceDefaultPagination,
    defaultLimit: options.defaultLimit,
    maxLimit: options.maxLimit,
  });
}

// Course-scoped family PII and private notes for /api/v1/categories/cadets-family.
export function projectCadetsFamily(
  db: Database,
  viewer: ViewerAccess | null | undefined,
  query?: Record<string, unknown>
) {
  const managedStudents = viewer
    ? asRecords(db.students).filter((student) => viewer.managesTeam(student.course, student.team))
    : [];
  const managedIds = new Set(managedStudents.map((student) => Number(student.id)));

  const allFamilyRecords = managedStudents
    .map((student) => projectCadetFamilyRecord(student))
    .filter((record): record is ProjectionRecord => record !== null);

  const pagedFamily = paginateRows(allFamilyRecords, query, {
    enforceDefault: true,
    defaultLimit: DEFAULT_PAGE_SIZE,
    maxLimit: MAX_V1_PAGE_SIZE,
  });

  const notes = asRecords(db.studentNotes)
    .filter((note) => managedIds.has(Number(note.studentId)))
    .map((note) => sanitizeCategoryRecord('CADETS_SENSITIVE_PII', note, { allowListOnly: true }))
    .slice(0, MAX_V1_PAGE_SIZE);

  return {
    categoryId: 'CADETS_SENSITIVE_PII' as const,
    familyRecords: pagedFamily.records,
    notes,
    pagination: pagedFamily.pagination,
  };
}
