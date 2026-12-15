// The row store of the journal: every grade and attendance record (and audit entry) is one row of
// journal_records, kept as the record's own JSON (lossless), so a save writes the rows that changed
// instead of the whole state. app_state keeps everything else.
import { ROW_COLLECTIONS, recordKey, serializeRecord, type ChangeSet, type RowCollection } from './changeTracking.js';
import type { DbConnection } from './postgres.js';
import type { AnyRecord } from './state.js';

// Rows per statement: each batch is one statement with array parameters.
export const BATCH_SIZE = 1000;

export type StoredRows = Record<RowCollection, AnyRecord[]>;

function isRowCollection(value: unknown): value is RowCollection {
  return (ROW_COLLECTIONS as readonly string[]).includes(String(value));
}

// Rows come back in a stable order (creation time, then id), so the journal reads the same way
// after every restart; the table itself has no order.
function byCreation(a: AnyRecord, b: AnyRecord) {
  // An audit entry has its time in `at`.
  const left = String(a?.createdAt || a?.at || '');
  const right = String(b?.createdAt || b?.at || '');
  if (left !== right) return left < right ? -1 : 1;
  return recordKey(a) < recordKey(b) ? -1 : recordKey(a) > recordKey(b) ? 1 : 0;
}

export async function loadJournalRecords(connection: DbConnection): Promise<StoredRows> {
  const result = await connection.query(
    `SELECT collection AS "collection", record_id AS "recordId", record_json AS "recordJson" FROM journal_records`
  );
  const rows: StoredRows = { grades: [], attendance: [], auditLog: [] };
  let skipped = 0;
  for (const row of result.rows) {
    const collection: unknown = row.collection;
    if (!isRowCollection(collection)) {
      skipped += 1;
      continue;
    }
    const id = String(row.recordId || '');
    let record: AnyRecord;
    try {
      record = JSON.parse(String(row.recordJson));
    } catch {
      skipped += 1;
      continue;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      skipped += 1;
      continue;
    }
    // The key column is the identity; a row whose JSON disagrees is repaired on the next flush.
    if (recordKey(record) !== id) record.id = id;
    rows[collection].push(record);
  }
  if (skipped > 0) console.error(`[storage] ${skipped} journal_records rows could not be read and were ignored`);
  for (const name of ROW_COLLECTIONS) rows[name].sort(byCreation);
  return rows;
}

const UPSERT_SQL = `
  INSERT INTO journal_records (collection, record_id, record_json, updated_at)
  SELECT $1, t.record_id, t.record_json, $4
  FROM unnest($2::text[], $3::text[]) AS t(record_id, record_json)
  ON CONFLICT (collection, record_id) DO UPDATE SET
    record_json = EXCLUDED.record_json,
    updated_at = EXCLUDED.updated_at
`;

const DELETE_SQL = `DELETE FROM journal_records WHERE collection = $1 AND record_id = ANY($2::text[])`;

// Writes a change set (removed rows deleted, then inserted and updated rows stored) inside the
// caller's transaction. Nothing is committed here. Deleting first keeps a record that was removed
// and added back with the same id; an id met twice is written once, with its last content, since
// one statement cannot write the same row twice.
export async function writeJournalChanges(connection: DbConnection, changes: ChangeSet, now = new Date()) {
  for (const name of ROW_COLLECTIONS) {
    const collection = changes[name];
    const deletes = collection.deletes.map((item) => item.id);
    for (let offset = 0; offset < deletes.length; offset += BATCH_SIZE) {
      await connection.query(DELETE_SQL, [name, deletes.slice(offset, offset + BATCH_SIZE)]);
    }
    const upserts = new Map<string, AnyRecord>();
    for (const item of [...collection.inserts, ...collection.updates]) {
      upserts.delete(item.id);
      upserts.set(item.id, item.record);
    }
    // Rows are serialised a batch at a time: a migration of hundreds of thousands of rows must not
    // hold a second copy of every row as a string (the change set keeps only a hash).
    const entries = [...upserts];
    for (let offset = 0; offset < entries.length; offset += BATCH_SIZE) {
      const batch = entries.slice(offset, offset + BATCH_SIZE);
      await connection.query(UPSERT_SQL, [name, batch.map(([id]) => id), batch.map(([, record]) => serializeRecord(record)), now]);
    }
  }
}

// The committed JSON of one row, or null when the row does not exist.
export async function readStoredRecord(connection: DbConnection, name: RowCollection, id: string) {
  const result = await connection.query(
    `SELECT record_json AS "recordJson" FROM journal_records WHERE collection = $1 AND record_id = $2`,
    [name, id]
  );
  const row = result.rows[0];
  return row ? String(row.recordJson) : null;
}
