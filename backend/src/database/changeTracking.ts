// Change tracking for the collections stored row by row (grades, attendance). A flush writes only
// the rows that changed since the last commit: inserts and deletions are found from the arrays
// themselves (same array grown at the end, a filtered copy, or a full id comparison when neither
// fits), in-place edits are reported by the services through touchRecord(), and a reconciliation
// scan hashes every record to catch what tracking missed. No database or Node APIs here: the
// in-memory database (tests, browser demo) runs the same tracker in its strict mode.

import type { AnyRecord, Database } from './state.js';

// The audit log is stored the same way: it only grows, and as part of APP_STATE every entry would
// rewrite the whole snapshot.
export type RowCollection = 'grades' | 'attendance' | 'auditLog';
export const ROW_COLLECTIONS: readonly RowCollection[] = ['grades', 'attendance', 'auditLog'];

export function recordKey(record: unknown) {
  const id = (record as AnyRecord | null | undefined)?.id;
  return id === undefined || id === null ? '' : String(id);
}

export function serializeRecord(record: AnyRecord) {
  return JSON.stringify(record);
}

// cyrb53: a fast 53-bit string hash. It is a change detector, not a security primitive.
export function hashText(text: string, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

type Known = { record: AnyRecord; hash: number };

// The hash is of the content seen when the change was collected; the JSON itself is produced again
// when the row is written, a batch at a time, so a start-up that inserts every row of a large
// snapshot does not hold a second copy of every record as a string.
export type RowChange = { id: string; hash: number; record: AnyRecord };

export interface CollectionChanges {
  inserts: RowChange[];
  updates: RowChange[];
  deletes: Array<{ id: string; record: AnyRecord }>;
  // Ids whose content changed although no service reported them: a missing touchRecord call.
  missed: string[];
  // Records without an id cannot be stored by row; they are counted so the caller can log them.
  unkeyed: number;
  // The array and its length as seen when the changes were collected. They become the baseline
  // when the changes are committed, so records pushed while the database was writing are seen next time.
  array: AnyRecord[];
  length: number;
  // The reports consumed by this collection; given back if the write fails.
  touched: Map<string, AnyRecord>;
  suspects: Map<string, AnyRecord>;
  // Set when every id was compared: the baseline then takes every record reference from `kept`.
  kept: Map<string, AnyRecord> | null;
}

export type ChangeSet = Record<RowCollection, CollectionChanges>;

export interface CollectOptions {
  // Compare every id of the array with the baseline instead of trusting the array shape.
  full?: boolean;
  // Hash every record (not only the reported ones): the reconciliation and the strict test mode.
  rehashAll?: boolean;
}

export function changeCount(changes: ChangeSet) {
  return ROW_COLLECTIONS.reduce(
    (count, name) => count + changes[name].inserts.length + changes[name].updates.length + changes[name].deletes.length,
    0
  );
}

export function isEmptyChangeSet(changes: ChangeSet) {
  return changeCount(changes) === 0;
}

export function changedIds(changes: CollectionChanges) {
  return new Set([
    ...changes.inserts.map((item) => item.id),
    ...changes.updates.map((item) => item.id),
    ...changes.deletes.map((item) => item.id),
  ]);
}

interface TrackedCollection {
  // null until the first collect: everything is then compared id by id (start-up after a load).
  array: AnyRecord[] | null;
  length: number;
  known: Map<string, Known>;
  // Records reported by the services (touchRecord) and by the reconciliation scan, by id.
  touched: Map<string, AnyRecord>;
  suspects: Map<string, AnyRecord>;
}

function emptyTracked(): TrackedCollection {
  return { array: null, length: 0, known: new Map(), touched: new Map(), suspects: new Map() };
}

function arrayOf(db: Database, name: RowCollection): AnyRecord[] {
  const value = (db as AnyRecord)[name];
  return Array.isArray(value) ? value : [];
}

export class ChangeTracker {
  private collections: Record<RowCollection, TrackedCollection> = {
    grades: emptyTracked(),
    attendance: emptyTracked(),
    auditLog: emptyTracked(),
  };

  // The baseline is what the database holds now: nothing is pending (in-memory database, tests).
  resetFromDatabase(db: Database) {
    for (const name of ROW_COLLECTIONS) {
      const tracked = emptyTracked();
      const array = arrayOf(db, name);
      for (const record of array) {
        const id = recordKey(record);
        if (!id) continue;
        tracked.known.set(id, { record, hash: hashText(serializeRecord(record)) });
      }
      tracked.array = array;
      tracked.length = array.length;
      this.collections[name] = tracked;
    }
  }

  // The baseline is what the row table holds: the records given are the parsed stored rows. The
  // array baseline stays unset, so the first collect compares every id (migration, legacy imports).
  resetFromStoredRows(name: RowCollection, records: AnyRecord[]) {
    const tracked = emptyTracked();
    for (const record of records) {
      const id = recordKey(record);
      if (!id) continue;
      tracked.known.set(id, { record, hash: hashText(serializeRecord(record)) });
    }
    this.collections[name] = tracked;
  }

  knownCount(name: RowCollection) {
    return this.collections[name].known.size;
  }

  knownRecord(name: RowCollection, id: string) {
    return this.collections[name].known.get(id)?.record;
  }

  // A service changed an existing record in place.
  touch(name: RowCollection, record: unknown) {
    const id = recordKey(record);
    if (id) this.collections[name].touched.set(id, record as AnyRecord);
  }

  // Whether a service reported this record since the last collect (a rollback must not undo that edit).
  isTouched(name: RowCollection, id: string) {
    return this.collections[name].touched.has(id);
  }

  // A committed record whose in-memory copy could not be put back: written at the next flush.
  touchId(name: RowCollection, id: string) {
    const known = this.collections[name].known.get(id);
    if (known) this.collections[name].touched.set(id, known.record);
  }

  // The reconciliation scan hashes the records [start, end) of a collection and remembers those
  // whose content (or object) differs from the baseline. Chunks keep the event loop free.
  scanChunk(db: Database, name: RowCollection, start: number, end: number) {
    const tracked = this.collections[name];
    const array = arrayOf(db, name);
    const stop = Math.min(end, array.length);
    for (let index = start; index < stop; index += 1) {
      const record = array[index];
      const id = recordKey(record);
      if (!id) continue;
      const known = tracked.known.get(id);
      if (!known) continue;
      if (known.record !== record || hashText(serializeRecord(record)) !== known.hash) tracked.suspects.set(id, record);
    }
    return { next: stop, done: stop >= array.length };
  }

  collect(db: Database, options: CollectOptions = {}): ChangeSet {
    return {
      grades: this.collectCollection(db, 'grades', options),
      attendance: this.collectCollection(db, 'attendance', options),
      auditLog: this.collectCollection(db, 'auditLog', options),
    };
  }

  private collectCollection(db: Database, name: RowCollection, options: CollectOptions): CollectionChanges {
    const tracked = this.collections[name];
    const current = arrayOf(db, name);
    const touched = tracked.touched;
    const suspects = tracked.suspects;
    tracked.touched = new Map();
    tracked.suspects = new Map();

    const changes: CollectionChanges = {
      inserts: [],
      updates: [],
      deletes: [],
      missed: [],
      unkeyed: 0,
      array: current,
      length: current.length,
      touched,
      suspects,
      kept: null,
    };
    const change = (id: string, record: AnyRecord): RowChange => ({ id, hash: hashText(serializeRecord(record)), record });
    const compare = (id: string, known: Known, record: AnyRecord) => {
      const next = change(id, record);
      if (next.hash === known.hash) return;
      changes.updates.push(next);
      if (!touched.has(id)) changes.missed.push(id);
    };

    let full = Boolean(options.full) || tracked.array === null;
    let removed: Set<string> | null = null;

    if (!full && current === tracked.array && current.length === tracked.length) {
      removed = new Set();
    } else if (!full && !(current === tracked.array && current.length < tracked.length)) {
      // A filtered copy or an array grown at the end: walk both in order by reference.
      const walked = walkArrays(tracked.array as AnyRecord[], tracked.length, current, tracked.known);
      if (walked) {
        removed = new Set();
        for (const [id, known] of walked.removed) {
          removed.add(id);
          changes.deletes.push({ id, record: known.record });
        }
        for (const record of walked.appended) {
          const id = recordKey(record);
          if (!id) {
            changes.unkeyed += 1;
            continue;
          }
          changes.inserts.push(change(id, record));
        }
      } else {
        full = true;
      }
    } else {
      full = true;
    }

    if (!full && removed) {
      // Reported records only; the object reported is compared, so a replaced element counts too.
      const candidates = new Map<string, AnyRecord>([...suspects, ...touched]);
      if (options.rehashAll) {
        for (const [id, known] of tracked.known) if (!candidates.has(id)) candidates.set(id, known.record);
      }
      for (const [id, record] of candidates) {
        if (removed.has(id)) continue;
        const known = tracked.known.get(id);
        if (known) compare(id, known, record);
      }
      return changes;
    }

    // Every id of the array against the baseline.
    const kept = new Map<string, AnyRecord>();
    for (const record of current) {
      const id = recordKey(record);
      if (!id) {
        changes.unkeyed += 1;
        continue;
      }
      kept.set(id, record);
      const known = tracked.known.get(id);
      if (!known) {
        changes.inserts.push(change(id, record));
      } else if (options.rehashAll || touched.has(id) || suspects.has(id) || record !== known.record) {
        compare(id, known, record);
      }
    }
    for (const [id, known] of tracked.known) {
      if (!kept.has(id)) changes.deletes.push({ id, record: known.record });
    }
    changes.kept = kept;
    return changes;
  }

  // The changes were written: they become the baseline.
  commit(changes: ChangeSet) {
    for (const name of ROW_COLLECTIONS) {
      const tracked = this.collections[name];
      const collection = changes[name];
      for (const item of collection.deletes) tracked.known.delete(item.id);
      for (const item of collection.updates) tracked.known.set(item.id, { record: item.record, hash: item.hash });
      for (const item of collection.inserts) tracked.known.set(item.id, { record: item.record, hash: item.hash });
      if (collection.kept) {
        for (const [id, record] of collection.kept) {
          const known = tracked.known.get(id);
          if (known && known.record !== record) known.record = record;
        }
      }
      tracked.array = collection.array;
      tracked.length = collection.length;
    }
  }

  // The write failed: the reports are kept for the next attempt.
  abandon(changes: ChangeSet) {
    for (const name of ROW_COLLECTIONS) {
      const tracked = this.collections[name];
      for (const [id, record] of changes[name].touched) tracked.touched.set(id, record);
      for (const [id, record] of changes[name].suspects) tracked.suspects.set(id, record);
    }
  }

  // After the in-memory rows were put back to the committed set: the arrays are the baseline again.
  adoptArrays(db: Database) {
    for (const name of ROW_COLLECTIONS) {
      const array = arrayOf(db, name);
      this.collections[name].array = array;
      this.collections[name].length = array.length;
    }
  }
}

// Walks the committed prefix of `previous` and `current` by reference, like a filter would have
// produced them: records missing from `current` were removed, records after the last match were
// appended. Returns null when the arrays do not fit that pattern (a reorder, a replaced element,
// an appended record that is already known), so the caller compares id by id instead.
function walkArrays(previous: AnyRecord[], previousLength: number, current: AnyRecord[], known: Map<string, Known>) {
  const removed: Array<[string, Known]> = [];
  let index = 0;
  const limit = Math.min(previousLength, previous.length);
  // The same array grown at the end (a save): its committed prefix is itself, nothing to compare.
  if (current === previous) index = limit;
  for (let i = index; i < limit; i += 1) {
    const record = previous[i];
    if (index < current.length && current[index] === record) {
      index += 1;
      continue;
    }
    const id = recordKey(record);
    const entry = known.get(id);
    if (!entry || entry.record !== record) return null;
    removed.push([id, entry]);
  }
  if (limit < previousLength) return null;
  const appended = current.slice(index);
  for (const record of appended) {
    const id = recordKey(record);
    if (id && known.has(id)) return null;
  }
  return { removed, appended };
}
