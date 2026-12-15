// The PostgreSQL storage of the journal. The state lives in memory (services read and change it
// through getDatabase/updateDatabase) and every change is written in one transaction, in order:
// app_state holds the snapshot of everything but the journal rows, and journal_records holds one row
// per grade, attendance mark and audit entry (only the changed rows are written). One backend runs
// per database (instanceLock.ts).
import { bumpDataRevision, type UpdateOptions } from './revision.js';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { getConnection, type DbConnection } from './postgres.js';
import { acquireInstanceLock, assertInstanceLock, releaseInstanceLock, type LockSession } from './instanceLock.js';
import { SCHEMA_STATEMENTS } from './schema.js';
import {
  cloneDatabase,
  emptyDatabase,
  ensureBaselineState,
  normalizeDatabaseShape,
  type AnyRecord,
  type Database,
} from './state.js';
import {
  ChangeTracker,
  ROW_COLLECTIONS,
  changeCount,
  isEmptyChangeSet,
  recordKey,
  type ChangeSet,
  type RowChange,
  type RowCollection,
} from './changeTracking.js';
import { loadJournalRecords, readStoredRecord, writeJournalChanges, type StoredRows } from './journalRecords.js';

export type { Database } from './state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const legacyDbFile = path.join(__dirname, '../../data/journal.json');
const appStateKey = 'journal';
// The safety net for change tracking: a full comparison of the journal rows with what the database holds.
const RECONCILE_INTERVAL_MS = 10 * 60 * 1000;
const SCAN_CHUNK = 10000;

// recordsOnly: the write touched only the row collections (journal records, the audit log), so the
// app_state snapshot cannot have changed.
type PersistWaiter = { resolve: () => void; reject: (error: unknown) => void; full?: boolean; reason?: string; recordsOnly?: boolean };

let dbState: Database = cloneDatabase(emptyDatabase);
let initialized = false;
let stateRevision = 0;
let stateConflict = false;
let initializePromise: Promise<void> | null = null;
let persistQueue: Promise<void> = Promise.resolve();
let pendingWriteWaiters: PersistWaiter[] = [];
// JSON of the state (without the journal rows) the database last committed; used to skip no-op
// writes and to roll memory back on failure.
let lastCommittedPayload: string | null = null;
// What journal_records holds for grades, attendance and the audit log, and what changed since.
let tracker = new ChangeTracker();
let reconcileTimer: ReturnType<typeof setInterval> | null = null;
let connectionFactory: (() => Promise<DbConnection>) | null = null;
let lockSessionFactory: (() => Promise<LockSession>) | null = null;

const connect = () => (connectionFactory || getConnection)();

function reportStorageError(...args: unknown[]) {
  try {
    console.error(...args);
  } catch {
    // Diagnostics must not interrupt rollback or reject the persistence queue.
  }
}

// For tests: the database is replaced by stand-in connections (and a stand-in lock session).
export function setConnectionFactory(factory: (() => Promise<DbConnection>) | null, lockSession: (() => Promise<LockSession>) | null = null) {
  connectionFactory = factory;
  lockSessionFactory = lockSession;
}

async function tryLoadLegacyJson(): Promise<Database | null> {
  try {
    const content = await fs.readFile(legacyDbFile, 'utf-8');
    return normalizeDatabaseShape(JSON.parse(content));
  } catch {
    return null;
  }
}

async function ensureSchema(connection: DbConnection) {
  for (const statement of SCHEMA_STATEMENTS) await connection.query(statement);
}

async function readAppState(connection: DbConnection) {
  const result = await connection.query(`SELECT state_json AS "stateJson", revision AS "revision" FROM app_state WHERE state_key = $1`, [appStateKey]);
  const row = result.rows[0];
  stateRevision = Number(row?.revision || 0);
  if (!row?.stateJson) return null;
  const rawJson = String(row.stateJson);
  return { state: normalizeDatabaseShape(JSON.parse(rawJson)), rawJson };
}

// Without a payload only the revision moves: a flush that changed journal rows alone still proves
// this process is the one allowed to write.
async function writeAppState(connection: DbConnection, payload: string | null) {
  // Compare-and-swap is a second safeguard if a held lock session is lost. A stale
  // process can never overwrite a snapshot committed by the replacement process.
  const updatedAt = new Date();
  const result = payload === null
    ? await connection.query(
        `UPDATE app_state SET updated_at = $2, revision = revision + 1 WHERE state_key = $1 AND revision = $3`,
        [appStateKey, updatedAt, stateRevision]
      )
    : await connection.query(
        `UPDATE app_state SET state_json = $2, updated_at = $3, revision = revision + 1 WHERE state_key = $1 AND revision = $4`,
        [appStateKey, payload, updatedAt, stateRevision]
      );
  if (result.rowCount === 1) return;
  const existing = await connection.query(`SELECT state_key FROM app_state WHERE state_key = $1`, [appStateKey]);
  if (existing.rows.length) {
    stateConflict = true;
    throw new Error('Database state revision conflict; this backend must be restarted');
  }
  if (stateRevision !== 0) throw new Error('Database application state unexpectedly disappeared');
  if (payload === null) throw new Error('Database application state is missing');
  await connection.query(
    `INSERT INTO app_state (state_key, state_json, created_at, updated_at, revision) VALUES ($1, $2, $3, $3, 1)`,
    [appStateKey, payload, updatedAt]
  );
}

// The app_state snapshot: everything but the journal rows, which live in journal_records.
function serializeState(state: Database) {
  const shape = normalizeDatabaseShape(state) as AnyRecord;
  for (const name of ROW_COLLECTIONS) delete shape[name];
  return JSON.stringify(shape);
}

// Puts the row collections together from journal_records and the rows a snapshot still carries (the
// legacy JSON file). The stored row wins for an id known to both; the others are inserted by the
// start-up flush. Returns how many came from the snapshot.
function mergeRowSources(state: Database, stored: StoredRows) {
  const migrated: Record<RowCollection, number> = { grades: 0, attendance: 0, auditLog: 0 };
  for (const name of ROW_COLLECTIONS) {
    const fromSnapshot = Array.isArray(state[name]) ? state[name] : [];
    // A copy: `stored` stays what the row table holds, which is the tracker's baseline.
    const rows: AnyRecord[] = [...stored[name]];
    const knownIds = new Set(rows.map(recordKey));
    for (const record of fromSnapshot) {
      if (!record || typeof record !== 'object') continue;
      if (!recordKey(record)) record.id = randomUUID();
      const id = recordKey(record);
      if (knownIds.has(id)) continue;
      knownIds.add(id);
      rows.push(record);
      migrated[name] += 1;
    }
    (state as AnyRecord)[name] = rows;
  }
  return migrated;
}

function reportChangeSet(changes: ChangeSet, context: string, { expected = false } = {}) {
  for (const name of ROW_COLLECTIONS) {
    const collection = changes[name];
    if (collection.unkeyed > 0) {
      reportStorageError(`[storage] ${collection.unkeyed} ${name} record(s) have no id and cannot be stored`);
    }
    if (collection.missed.length === 0 || expected) continue;
    const sample = collection.missed.slice(0, 5).join(', ');
    console.warn(
      `[storage] ${context}: ${collection.missed.length} ${name} record(s) were changed without touchRecord() and are written now (${sample}${collection.missed.length > 5 ? ', …' : ''})`
    );
  }
}

// One transaction on its own connection: committed when `work` finishes, rolled back when it throws.
async function inTransaction(work: (connection: DbConnection) => Promise<void>) {
  const connection = await connect();
  let broken = false;
  try {
    await connection.query('BEGIN');
    await work(connection);
    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    // A connection that could not even roll back is not given to the next caller.
    connection.release(broken);
  }
}

async function persistDatabaseState(payload: string | null, changes: ChangeSet) {
  await assertInstanceLock();
  await inTransaction(async (connection) => {
    await writeAppState(connection, payload);
    await writeJournalChanges(connection, changes);
  });
  stateRevision += 1;
}

// Puts the in-memory state (without the journal rows) back to what the database last committed.
// References returned by getDatabase() stay valid because the same object is refilled in place.
function restoreCommittedState() {
  if (lastCommittedPayload === null) return;
  const restored = normalizeDatabaseShape(JSON.parse(lastCommittedPayload)) as AnyRecord;
  const rowCollections = ROW_COLLECTIONS as readonly string[];
  for (const key of Object.keys(dbState)) {
    if (!rowCollections.includes(key)) delete (dbState as AnyRecord)[key];
  }
  for (const key of Object.keys(restored)) {
    if (!rowCollections.includes(key)) (dbState as AnyRecord)[key] = restored[key];
  }
}

function refillRecord(target: AnyRecord, source: AnyRecord) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, source);
}

// Puts the journal rows back to the committed set: inserted records leave the arrays, deleted ones
// return, and changed ones are read back from the database. A row that cannot be read back keeps
// its new content and stays marked, so the next successful save writes it.
async function rollbackJournalRows() {
  const pending = tracker.collect(dbState, { full: true });
  // The arrays are put back and adopted as the baseline before anything is awaited: a save that
  // lands while the rows below are read back then grows (or replaces) an array the tracker already
  // knows, and the next flush writes it. Adopting after the read-back would take that save's row
  // as part of the baseline and never write it.
  const refills: Array<[RowCollection, RowChange]> = [];
  for (const name of ROW_COLLECTIONS) {
    const collection = pending[name];
    const dropped = new Set(collection.inserts.map((item) => item.record));
    const array = ((dbState as AnyRecord)[name] as AnyRecord[]).filter((record) => !dropped.has(record));
    for (const item of collection.deletes) array.push(item.record);
    (dbState as AnyRecord)[name] = array;
    for (const item of collection.updates) refills.push([name, item]);
  }
  tracker.adoptArrays(dbState);

  const unresolved: Array<[RowCollection, string]> = [];
  let connection: DbConnection | null = null;
  try {
    for (const [name, item] of refills) {
      try {
        if (!connection) connection = await connect();
        const json = await readStoredRecord(connection, name, item.id);
        if (json === null) throw new Error(`row ${name}/${item.id} is not in journal_records`);
        // A service that changed this record while it was being read back wins: its content is
        // reported and goes out with the next save.
        if (!tracker.isTouched(name, item.id)) refillRecord(item.record, JSON.parse(json));
      } catch {
        unresolved.push([name, item.id]);
      }
    }
  } finally {
    if (connection) (connection as DbConnection).release();
  }
  for (const [name, id] of unresolved) tracker.touchId(name, id);
  if (unresolved.length > 0) {
    reportStorageError(`[storage] ${unresolved.length} changed journal row(s) could not be read back from the database; they stay in memory and are written with the next successful save`);
  }
}

// Writes every change made since the last flush in one transaction (group commit).
// If the database rejects it, memory is rolled back and every caller whose change was
// not stored gets the error, so a bad row cannot leak into later snapshots.
async function flushPendingWrites() {
  const waiters = pendingWriteWaiters;
  pendingWriteWaiters = [];
  if (waiters.length === 0) return;
  const reconciliation = waiters.find((waiter) => waiter.full);

  let changes: ChangeSet | null = null;
  try {
    // A batch of journal saves and log entries leaves the snapshot as it was: it is not serialised
    // again (tens of megabytes on a real academy).
    const snapshotTouched = Boolean(reconciliation) || waiters.some((waiter) => !waiter.recordsOnly);
    const payload = snapshotTouched || lastCommittedPayload === null ? serializeState(dbState) : lastCommittedPayload;
    changes = tracker.collect(dbState, { full: Boolean(reconciliation) });
    reportChangeSet(changes, reconciliation ? `${reconciliation.reason || 'reconciliation'} reconciliation` : 'save');
    const payloadChanged = payload !== lastCommittedPayload;
    if (payloadChanged || !isEmptyChangeSet(changes)) {
      await persistDatabaseState(payloadChanged ? payload : null, changes);
      lastCommittedPayload = payload;
    }
    tracker.commit(changes);
    waiters.forEach((waiter) => waiter.resolve());
  } catch (error) {
    const affected = [...waiters, ...pendingWriteWaiters];
    pendingWriteWaiters = [];
    try {
      if (changes) tracker.abandon(changes);
      restoreCommittedState();
      // Whatever was worked out from the rolled-back data (reports, indexes) is stale now.
      bumpDataRevision();
      await rollbackJournalRows().catch((rollbackError) => reportStorageError('[storage] journal rollback failed:', rollbackError));
    } finally {
      // Even a failing diagnostics sink must not leave the original requests waiting forever.
      affected.forEach((waiter) => waiter.reject(error));
    }
    reportStorageError('Database persist error, in-memory changes rolled back:', error);
  }
}

function queuePersist(options: { full?: boolean; reason?: string; recordsOnly?: boolean } = {}) {
  return new Promise<void>((resolve, reject) => {
    pendingWriteWaiters.push({ resolve, reject, ...options });
    persistQueue = persistQueue.then(flushPendingWrites).catch(reportStorageError);
  });
}

// The safety net: every journal record is hashed (in chunks, so requests keep flowing) and compared
// with what was written; whatever tracking missed is written by the flush that follows, which also
// compares the ids of the arrays with the baseline.
export async function reconcileJournalRecords(reason: 'periodic' | 'shutdown' | 'manual' = 'manual') {
  if (!initialized || stateConflict) return;
  for (const name of ROW_COLLECTIONS) {
    let position = 0;
    for (;;) {
      const { next, done } = tracker.scanChunk(dbState, name, position, position + SCAN_CHUNK);
      if (done) break;
      position = next;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  await queuePersist({ full: true, reason });
}

function startReconciliation() {
  if (reconcileTimer) return;
  reconcileTimer = setInterval(() => {
    void reconcileJournalRecords('periodic').catch((error) => reportStorageError('[storage] periodic reconciliation failed:', error));
  }, RECONCILE_INTERVAL_MS);
  reconcileTimer.unref();
}

export async function initializeDatabase() {
  if (initialized) return;
  if (initializePromise) return initializePromise;

  initializePromise = (async () => {
    try {
      await acquireInstanceLock(lockSessionFactory || undefined);
      let loaded = { grades: 0, attendance: 0, auditLog: 0 };
      let migrated: Record<RowCollection, number> = { grades: 0, attendance: 0, auditLog: 0 };
      let changes: ChangeSet | null = null;
      let payload = '';
      await inTransaction(async (connection) => {
        console.log('[storage] ensuring schema and loading state from PostgreSQL...');
        await ensureSchema(connection);
        const stateFromDatabase = await readAppState(connection);
        const stateFromLegacy = !stateFromDatabase ? await tryLoadLegacyJson() : null;
        const base = stateFromDatabase?.state || stateFromLegacy || cloneDatabase(emptyDatabase);
        const stored = await loadJournalRecords(connection);
        loaded = { grades: stored.grades.length, attendance: stored.attendance.length, auditLog: stored.auditLog.length };
        // The baseline is what journal_records holds, hashed before anything touches the records; the
        // first collect compares every record with it, so snapshot rows and start-up normalisation are
        // all written now. The change set holds the records by reference and a hash each, so the first
        // start on a large snapshot needs heap for the parsed state and one batch of rows, not for a
        // second copy of every row.
        tracker = new ChangeTracker();
        for (const name of ROW_COLLECTIONS) tracker.resetFromStoredRows(name, stored[name]);
        migrated = mergeRowSources(base, stored);
        dbState = normalizeDatabaseShape(base);
        const baselineChanged = ensureBaselineState(dbState);
        const hasMigratedRows = migrated.grades + migrated.attendance + migrated.auditLog > 0;
        changes = tracker.collect(dbState, { full: true, rehashAll: baselineChanged || hasMigratedRows });
        reportChangeSet(changes, 'start-up', { expected: true });

        payload = serializeState(dbState);
        const appStateChanged = !stateFromDatabase || payload !== stateFromDatabase.rawJson;
        await writeAppState(connection, appStateChanged ? payload : null);
        await writeJournalChanges(connection, changes);
      });

      tracker.commit(changes!);
      stateRevision += 1;
      stateConflict = false;
      lastCommittedPayload = payload;
      initialized = true;

      console.log(`[storage] journal rows loaded: ${loaded.grades} grades, ${loaded.attendance} attendance, ${loaded.auditLog} audit entries`);
      if (migrated.grades + migrated.attendance + migrated.auditLog > 0) {
        console.log(`[storage] moved ${migrated.grades} grades, ${migrated.attendance} attendance rows and ${migrated.auditLog} audit entries from the snapshot into journal_records`);
      }
      const written = changeCount(changes!) - migrated.grades - migrated.attendance - migrated.auditLog;
      if (written > 0) console.log(`[storage] start-up reconciliation wrote ${written} journal row(s)`);
      startReconciliation();
    } catch (error) {
      initializePromise = null;
      await releaseInstanceLock();
      throw error;
    }
  })();

  await initializePromise;
}

export type QueryRunner = {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};

// Module-level singleton QueryRunner so callers (e.g. SessionStore) keep a stable reference
// instead of allocating a fresh runner + PG adapter on every auth check.
const singletonQueryRunner: QueryRunner = {
  async query(text: string, values?: unknown[]) {
    const connection = await connect();
    try {
      return await connection.query(text, values);
    } finally {
      connection.release();
    }
  },
};

// Parameterized SQL runner for unified tables (auth_sessions, api_request_logs, security_audit_logs).
// Returns null in memory.ts (tests/browser demo), and runs against PostgreSQL (or fake-postgres) here.
export function getQueryRunner(): QueryRunner | null {
  return singletonQueryRunner;
}

export function getDatabase() {
  if (stateConflict) throw new Error('Database state revision conflict; backend restart required');
  return dbState;
}

// Reports an in-place change of an existing grade or attendance record, so the next flush writes
// its row. Inserts and deletions are seen from the arrays themselves; edits are not.
export function touchRecord(db: Database, collection: RowCollection, record: AnyRecord) {
  if (db === dbState) tracker.touch(collection, record);
}

export async function saveDatabase() {
  bumpDataRevision();
  await queuePersist();
}

export async function updateDatabase(updater: (db: Database) => void, options: UpdateOptions = {}) {
  getDatabase();
  updater(dbState);
  bumpDataRevision(options);
  await queuePersist({ recordsOnly: options.recordsOnly });
}

export async function closeDatabase() {
  await persistQueue.catch(() => undefined);
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
  if (initialized && !stateConflict) {
    try {
      await reconcileJournalRecords('shutdown');
    } catch (error) {
      reportStorageError('[storage] shutdown reconciliation failed:', error);
    }
  }
  await releaseInstanceLock();
  initialized = false;
  stateRevision = 0;
  stateConflict = false;
  initializePromise = null;
  lastCommittedPayload = null;
  tracker = new ChangeTracker();
}

const isDirectRun = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;

if (isDirectRun) {
  initializeDatabase()
    .then(async () => {
      console.log('PostgreSQL database initialized successfully');
      await closeDatabase();
      const { closePool } = await import('./postgres.js');
      await closePool();
      process.exit(0);
    })
    .catch(async (error) => {
      reportStorageError('Failed to initialize the PostgreSQL database:', error);
      await closeDatabase();
      process.exit(1);
    });
}
