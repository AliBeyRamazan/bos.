// Category summary projections for /api/v1/categories/{public-meta,accounts,catalog}.
// Classification policies live in security/dataClassification.ts; pagination in utils/pagination.ts;
// cadet/family projections in services/cadetProjection.ts; kafedra oversight in services/departmentJournal.ts.
import type { Database } from '../database/state.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_V1_PAGE_SIZE,
  paginateRows,
} from '../utils/pagination.js';
import {
  asRecords,
  sanitizeCategoryRecord,
} from './dataClassification.js';
import { resolveRoleTokenId } from './roleTokens.js';

export function projectPublicMeta(db: Database, authenticated: boolean) {
  const meta = sanitizeCategoryRecord(
    'PUBLIC_META',
    {
      academyName: String(db.settings?.branding?.academyName || db.settings?.texts?.academyName || db.settings?.academyName || ''),
      siteName: String(db.settings?.branding?.systemName || db.settings?.siteName || ''),
    },
    { allowListOnly: true }
  );
  return {
    categoryId: 'PUBLIC_META' as const,
    status: 'ok' as const,
    academyName: String(meta.academyName ?? ''),
    siteName: String(meta.siteName ?? ''),
    authenticated,
  };
}

export function projectAccounts(db: Database, query?: Record<string, unknown>) {
  const records = Object.values(db.teachers ?? {}).map((teacher) =>
    sanitizeCategoryRecord(
      'ACCOUNTS',
      {
        ...teacher,
        roleTokenId: resolveRoleTokenId(db, teacher) || 'RT_TEACHER',
      },
      { allowListOnly: true }
    )
  );
  const paged = paginateRows(records, query, {
    enforceDefault: true,
    defaultLimit: DEFAULT_PAGE_SIZE,
    maxLimit: MAX_V1_PAGE_SIZE,
  });
  return {
    categoryId: 'ACCOUNTS' as const,
    count: paged.records.length,
    records: paged.records,
    pagination: paged.pagination,
  };
}

export function projectCatalog(db: Database) {
  return {
    categoryId: 'CATALOG' as const,
    kafedras: asRecords(db.kafedras).map((item) => sanitizeCategoryRecord('CATALOG', item, { allowListOnly: true })),
    subjects: asRecords(db.subjects).map((item) => sanitizeCategoryRecord('CATALOG', item, { allowListOnly: true })),
    rooms: asRecords(db.rooms).map((item) => sanitizeCategoryRecord('CATALOG', item, { allowListOnly: true })),
    calendarEvents: asRecords(db.calendarEvents).map((item) => sanitizeCategoryRecord('CATALOG', item, { allowListOnly: true })),
  };
}
