// In-memory stand-in for database/init.ts with the same API. Used by the backend tests and by the demo
// mode, which runs the backend in the browser. Nothing here touches the database or Node APIs.
import { bumpDataRevision, type UpdateOptions } from './revision.js';
import { ChangeTracker, ROW_COLLECTIONS, changedIds, serializeRecord, type RowCollection } from './changeTracking.js';
import {
  cloneDatabase,
  emptyDatabase,
  ensureBaselineState,
  normalizeDatabaseShape,
  type AnyRecord,
  type Database,
} from './state.js';

export type { Database } from './state.js';

let dbState: Database = cloneDatabase(emptyDatabase);
let persistHandler: ((state: Database) => void) | null = null;

// Strict change tracking (the test suite): after every write the tracker's own result is checked
// against a full scan, so a grade or attendance record changed in place without touchRecord()
// fails the test instead of waiting for the reconciliation in production.
let tracker: ChangeTracker | null = null;
let strictTracking =
  typeof process !== 'undefined' && String(process.env?.JOURNAL_STRICT_TRACKING || '') === '1';

export class ChangeTrackingError extends Error {
  constructor(public readonly missed: string[]) {
    super(
      `Change tracking missed ${missed.length} in-place change(s): ${missed.join('; ')}. ` +
        `Every place that changes an existing grade or attendance record must call touchRecord(db, collection, record).`
    );
    this.name = 'ChangeTrackingError';
  }
}

export function setStrictChangeTracking(enabled: boolean) {
  strictTracking = enabled;
  resetTracker();
}

function resetTracker() {
  if (!strictTracking) {
    tracker = null;
    return;
  }
  tracker = new ChangeTracker();
  tracker.resetFromDatabase(dbState);
}

// Changes made outside an updater (a test preparing its data) are not the services' to report.
function absorbExternalChanges() {
  if (!tracker) return;
  tracker.commit(tracker.collect(dbState, { full: true, rehashAll: true }));
}

function verifyTracking() {
  if (!tracker) return;
  const tracked = tracker.collect(dbState);
  const truth = tracker.collect(dbState, { full: true, rehashAll: true });
  tracker.commit(truth);
  const missed: string[] = [];
  for (const name of ROW_COLLECTIONS) {
    const covered = changedIds(tracked[name]);
    for (const item of truth[name].updates) {
      if (!covered.has(item.id)) missed.push(`${name} ${item.id} ${serializeRecord(item.record)}`);
    }
    for (const id of changedIds(truth[name])) {
      if (!covered.has(id) && !missed.some((entry) => entry.startsWith(`${name} ${id} `))) missed.push(`${name} ${id}`);
    }
  }
  if (missed.length > 0) {
    const error = new ChangeTrackingError(missed);
    console.error(error.message);
    throw error;
  }
}

export async function initializeDatabase() {
  ensureBaselineState(dbState);
  resetTracker();
}

export type QueryRunner = {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};

export function getQueryRunner(): QueryRunner | null {
  return null;
}

export function getDatabase() {
  return dbState;
}

// Reports an in-place change of an existing grade or attendance record (see database/init.ts).
export function touchRecord(db: Database, collection: RowCollection, record: AnyRecord) {
  if (tracker && db === dbState) tracker.touch(collection, record);
}

export async function saveDatabase() {
  bumpDataRevision();
  verifyTracking();
  persistHandler?.(dbState);
}

export async function updateDatabase(updater: (db: Database) => void, options: UpdateOptions = {}) {
  absorbExternalChanges();
  updater(dbState);
  bumpDataRevision(options);
  verifyTracking();
  persistHandler?.(dbState);
}

export async function closeDatabase() {
  // nothing to release
}

// Replaces the whole state (tests, demo seed). `onPersist` is called after every change.
export function loadDatabaseState(raw: unknown, onPersist?: (state: Database) => void) {
  dbState = normalizeDatabaseShape(raw);
  bumpDataRevision();
  persistHandler = onPersist || null;
  // A migrated state (e.g. card numbers in the new format) is saved straight away.
  if (ensureBaselineState(dbState)) persistHandler?.(dbState);
  resetTracker();
  return dbState;
}
