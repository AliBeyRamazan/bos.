// The PostgreSQL persistence layer (database/init.ts) on fake connections: grades and attendance
// are stored row by row in journal_records and only the changed rows are written; app_state keeps
// the rest. Covers the load, the move of rows out of an old snapshot, insert/update/delete flushes,
// the rollback on a failed transaction, the reconciliation safety net, and the strict tracking mode
// of the in-memory database used by the other tests.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createFakePostgres } from './fake-postgres.mjs';

// The test preload swaps dist/database/init.js for the in-memory database; the query string
// escapes that swap and loads the PostgreSQL-backed module itself.
const store = await import('../../dist/database/init.js?postgres');
const memory = await import('../../dist/database/init.js');

const quiet = () => {};
console.log = quiet;
console.info = quiet;

const DAY = '2026-10-05';
const grade = (id, studentId, value, extra = {}) => ({
  id,
  studentId,
  grade: value,
  subject: 'Cinayət hüququ',
  date: DAY,
  courseId: '2',
  teamId: '1',
  teacher: 'raliyev',
  teacherName: 'Rauf Əliyev',
  createdById: 't-rauf',
  createdByUsername: 'raliyev',
  createdAt: `2026-10-05T08:0${String(id).length % 10}:00.000Z`,
  updatedAt: '2026-10-05T08:00:00.000Z',
  ...extra,
});
const mark = (id, studentId, status, extra = {}) => ({
  id,
  studentId,
  status,
  subject: 'Cinayət hüququ',
  lessonType: 'Seminar',
  date: DAY,
  courseId: '2',
  teamId: '1',
  teacher: 'raliyev',
  createdById: 't-rauf',
  createdAt: '2026-10-05T08:05:00.000Z',
  updatedAt: '2026-10-05T08:05:00.000Z',
  ...extra,
});

function smallState() {
  return {
    teachers: {
      't-rauf': { id: 't-rauf', username: 'raliyev', password: 'x', name: 'Rauf', surname: 'Əliyev', kafedra: 'General', authVersion: 1 },
    },
    students: [
      { id: 1, name: 'Tural', surname: 'Rzayev', course: 2, team: 1, studentNumber: 'AZ20001', kafedra: 'General' },
      { id: 2, name: 'Murad', surname: 'Abbasov', course: 2, team: 1, studentNumber: 'AZ20002', kafedra: 'General' },
    ],
    subjects: [{ id: 's-ch', name: 'Cinayət hüququ', kafedra: 'General', code: 'CH-1' }],
    kafedras: [{ id: 'k-general', name: 'General' }],
    schedule: [],
    requests: [],
    courseLifecycle: { maxCourse: 4, promotionMonth: 8, promotionDay: 30, lastPromotionYear: 2026 },
  };
}

let fake;

async function start(databaseFake, { calls = false } = {}) {
  fake = databaseFake;
  store.setConnectionFactory(() => fake.connect(), () => fake.lockSession());
  await store.initializeDatabase();
  if (!calls) fake.resetCalls();
  return store.getDatabase();
}

async function restart() {
  await store.closeDatabase();
  return start(fake);
}

afterEach(async () => {
  await store.closeDatabase();
  store.setConnectionFactory(null);
});

// The rows written ({ id, json }) and the ids deleted since the last resetCalls.
const journalWrites = (collection) => fake.upserts(collection);
const journalDeletes = (collection) => fake.deletes(collection);
const appStateWrites = () => fake.statements('UPDATE app_state SET');
const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));

test('rows a snapshot still carries are moved into journal_records in one transaction', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState({ ...smallState(), grades: [grade('g-1', 1, 8), grade('g-2', 2, 6)], attendance: [mark('a-1', 1, 'qayıb')] });
  const db = await start(seeded, { calls: true });

  assert.deepEqual(db.grades.map((item) => item.id).sort(), ['g-1', 'g-2']);
  assert.equal(db.attendance[0].status, 'qayıb');
  assert.deepEqual(byId(fake.journalRows('grades'))['g-2'], grade('g-2', 2, 6), 'the row keeps every field');
  assert.equal(fake.journalRows('attendance').length, 1);
  const snapshot = fake.appStateObject();
  assert.equal(snapshot.grades, undefined, 'the snapshot no longer carries the grades');
  assert.equal(snapshot.attendance, undefined);
  assert.equal(snapshot.students.length, 2, 'the rest of the state stays in app_state');
  assert.equal(fake.counters.commits, 1, 'the move and the snapshot rewrite in one transaction');
  assert.equal(fake.statements('INSERT INTO journal_records').filter((call) => call.values[0] === 'grades').length, 1, 'the rows of a collection go in one statement');

  // The next start finds the rows in the store and nothing left to migrate.
  await restart();
  assert.deepEqual(store.getDatabase().grades.map((item) => item.id).sort(), ['g-1', 'g-2']);
  assert.equal(journalWrites('grades').length, 0, 'nothing is rewritten on a plain restart');
});

test('the rows of journal_records are loaded in a stable order and normalised rows are written at start-up', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-late', 1, 7, { createdAt: '2026-10-05T09:00:00.000Z' }), grade('g-early', 2, 5, { createdAt: '2026-10-05T07:00:00.000Z' })]);
  // An old attendance row without a subject borrows it from the cadet's grade of that day.
  seeded.seedJournal('attendance', [mark('a-old', 2, 'xəstə', { subject: '', teacher: '' })]);
  const db = await start(seeded, { calls: true });

  assert.deepEqual(db.grades.map((item) => item.id), ['g-early', 'g-late']);
  assert.equal(db.attendance[0].subject, 'Cinayət hüququ');
  const stored = fake.journalRows('attendance')[0];
  assert.equal(stored.subject, 'Cinayət hüququ', 'the start-up reconciliation wrote the normalised row');
  assert.equal(journalWrites('attendance').length, 1);
  assert.equal(journalWrites('grades').length, 0, 'unchanged rows are not rewritten');
});

test('a saved grade writes its own row, not the snapshot', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8), grade('g-2', 2, 6)]);
  await start(seeded);

  const fresh = grade('g-3', 1, 9, { date: '2026-10-06', note: { entryType: 'regular', lessonType: 'Seminar', comment: 'yaxşı' } });
  await store.updateDatabase((db) => {
    db.grades.push(fresh);
  });

  const writes = journalWrites('grades');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].id, 'g-3');
  assert.deepEqual(JSON.parse(writes[0].json), fresh);
  assert.equal(journalDeletes('grades').length, 0);
  assert.equal(appStateWrites().length, 1);
  assert.ok(appStateWrites()[0].sql.startsWith('UPDATE app_state SET updated_at'), 'the snapshot is not rewritten, only its revision moves');
  assert.equal(fake.counters.commits, 2, 'the start-up transaction and this save');

  await restart();
  assert.deepEqual(byId(store.getDatabase().grades)['g-3'], fresh, 'the row survives a restart with every field');
});

test('an in-place change reported with touchRecord is written as an update', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8)]);
  seeded.seedJournal('attendance', [mark('a-1', 1, 'qayıb')]);
  await start(seeded);

  await store.updateDatabase((db) => {
    const target = db.grades.find((item) => item.id === 'g-1');
    target.grade = 10;
    target.updatedAt = '2026-10-07T10:00:00.000Z';
    store.touchRecord(db, 'grades', target);
    const record = db.attendance.find((item) => item.id === 'a-1');
    record.status = 'iştirak edir';
    store.touchRecord(db, 'attendance', record);
  });

  assert.equal(journalWrites('grades').length, 1);
  assert.equal(JSON.parse(journalWrites('grades')[0].json).grade, 10);
  assert.equal(journalWrites('attendance').length, 1);
  assert.equal(byId(fake.journalRows('attendance'))['a-1'].status, 'iştirak edir');

  // A touch without a change writes nothing.
  fake.resetCalls();
  await store.updateDatabase((db) => {
    store.touchRecord(db, 'grades', db.grades[0]);
  });
  assert.equal(journalWrites('grades').length, 0);
  assert.equal(fake.counters.commits, 2, 'nothing to write, no transaction (start-up and the first save only)');

  await restart();
  assert.equal(byId(store.getDatabase().grades)['g-1'].grade, 10);
  assert.equal(store.getDatabase().attendance[0].status, 'iştirak edir');
});

test('a record removed with filter is deleted from the row store', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8), grade('g-2', 2, 6), grade('g-3', 1, 4, { date: '2026-10-06' })]);
  await start(seeded);

  await store.updateDatabase((db) => {
    db.grades = db.grades.filter((item) => item.id !== 'g-2');
  });

  assert.equal(journalWrites('grades').length, 0);
  assert.deepEqual(journalDeletes('grades'), ['g-2']);
  assert.deepEqual(fake.journalRows('grades').map((item) => item.id).sort(), ['g-1', 'g-3']);

  // Promotion-style bulk removal plus new rows in one updater.
  fake.resetCalls();
  await store.updateDatabase((db) => {
    db.grades = db.grades.filter((item) => item.studentId !== 1);
    db.grades.push(grade('g-4', 2, 7, { date: '2026-10-07' }));
  });
  assert.deepEqual(journalDeletes('grades').sort(), ['g-1', 'g-3']);
  assert.deepEqual(journalWrites('grades').map((row) => row.id), ['g-4']);

  await restart();
  assert.deepEqual(store.getDatabase().grades.map((item) => item.id), ['g-4']);
});

test('changes to the rest of the state still rewrite the app_state snapshot and touch no journal row', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8)]);
  await start(seeded);

  await store.updateDatabase((db) => {
    db.students.push({ id: 3, name: 'Orxan', surname: 'Qasımov', course: 2, team: 2, studentNumber: 'AZ20003', kafedra: 'General' });
  });

  assert.equal(appStateWrites().length, 1);
  assert.ok(appStateWrites()[0].sql.startsWith('UPDATE app_state SET state_json'), 'the snapshot carries the new cadet');
  assert.equal(fake.statements('journal_records').length, 0);
  assert.equal(fake.appStateObject().students.length, 3);

  await restart();
  assert.equal(store.getDatabase().students.length, 3);
  assert.equal(store.getDatabase().grades.length, 1);
});

test('a rejected transaction rolls the memory back: inserted rows leave, deleted rows return, edits are read back', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8), grade('g-2', 2, 6)]);
  const db = await start(seeded);
  const original = db.grades.find((item) => item.id === 'g-1');

  fake.failOn('COMMIT');
  await assert.rejects(
    store.updateDatabase((state) => {
      state.grades.push(grade('g-3', 1, 9, { date: '2026-10-06' }));
      state.grades = state.grades.filter((item) => item.id !== 'g-2');
      const target = state.grades.find((item) => item.id === 'g-1');
      target.grade = 1;
      store.touchRecord(state, 'grades', target);
      state.students.push({ id: 9, name: 'X', surname: 'Y', course: 2, team: 1, studentNumber: 'AZ20009', kafedra: 'General' });
    }),
    /fake postgres failure/
  );

  const after = store.getDatabase();
  assert.deepEqual(after.grades.map((item) => item.id).sort(), ['g-1', 'g-2'], 'the insert is gone and the deleted row is back');
  assert.equal(after.grades.find((item) => item.id === 'g-1'), original, 'the edited record keeps its identity');
  assert.equal(original.grade, 8, 'the edit was read back from the database');
  assert.equal(after.students.length, 2, 'the rest of the state is restored too');
  assert.deepEqual(fake.journalRows('grades').map((item) => item.id).sort(), ['g-1', 'g-2']);
  assert.ok(fake.counters.rollbacks >= 1);

  // The tracker is consistent again: the next save writes only its own change.
  fake.clearFailure();
  fake.resetCalls();
  await store.updateDatabase((state) => {
    state.grades.push(grade('g-4', 2, 5, { date: '2026-10-08' }));
  });
  assert.deepEqual(journalWrites('grades').map((row) => row.id), ['g-4']);
  assert.equal(journalDeletes('grades').length, 0);
  assert.equal(byId(fake.journalRows('grades'))['g-1'].grade, 8);
});

test('a save that lands while the rollback reads rows back is written by the next flush', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8), grade('g-2', 2, 6)]);

  // Another request saves a grade and another edits g-2 at the moment the rollback reads g-1 back.
  let concurrent = null;
  let fired = false;
  fake = seeded;
  store.setConnectionFactory(async () => {
    const connection = await fake.connect();
    const query = connection.query.bind(connection);
    connection.query = async (sql, ...rest) => {
      if (!fired && /SELECT record_json/i.test(String(sql))) {
        fired = true;
        concurrent = store.updateDatabase((state) => {
          state.grades.push(grade('g-race', 2, 9, { date: '2026-10-07' }));
          const target = state.grades.find((item) => item.id === 'g-2');
          target.grade = 2;
          store.touchRecord(state, 'grades', target);
        });
      }
      return query(sql, ...rest);
    };
    return connection;
  }, () => fake.lockSession());
  await store.initializeDatabase();
  fake.resetCalls();

  let failed = false;
  fake.failOn((sql) => {
    if (failed || !sql.includes('COMMIT')) return false;
    failed = true;
    return true;
  });
  await assert.rejects(
    store.updateDatabase((state) => {
      for (const id of ['g-1', 'g-2']) {
        const target = state.grades.find((item) => item.id === id);
        target.grade = 1;
        store.touchRecord(state, 'grades', target);
      }
    }),
    /fake postgres failure/
  );
  assert.ok(fired, 'the concurrent save ran during the rollback');
  await concurrent;

  const db = store.getDatabase();
  assert.equal(db.grades.find((item) => item.id === 'g-1').grade, 8, 'the failed edit was read back');
  assert.equal(db.grades.find((item) => item.id === 'g-2').grade, 2, 'the edit made during the rollback is kept');
  // The statements after the failed transaction's ROLLBACK: the flush of the concurrent save.
  const afterRollback = fake.calls.slice(fake.calls.map((call) => call.sql).lastIndexOf('ROLLBACK') + 1);
  const written = fake.upserts('grades', afterRollback);
  assert.deepEqual(written.map((row) => row.id).sort(), ['g-2', 'g-race'], 'the flush of the concurrent save wrote its rows');
  assert.deepEqual(fake.journalRows('grades').map((item) => item.id).sort(), ['g-1', 'g-2', 'g-race']);
  assert.equal(byId(fake.journalRows('grades'))['g-2'].grade, 2);
  assert.equal(byId(fake.journalRows('grades'))['g-race'].grade, 9);

  // The baseline is right: a later save writes only its own row.
  fake.resetCalls();
  await store.updateDatabase((state) => {
    state.grades.push(grade('g-later', 1, 5, { date: '2026-10-08' }));
  });
  assert.deepEqual(journalWrites('grades').map((row) => row.id), ['g-later']);
  assert.equal(journalDeletes('grades').length, 0);
});

test('the reconciliation finds a change made without touchRecord, writes it and reports it', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8), grade('g-2', 2, 6)]);
  await start(seeded);

  await store.updateDatabase((db) => {
    db.grades.find((item) => item.id === 'g-2').grade = 3; // no touchRecord: tracking cannot see it
  });
  assert.equal(journalWrites('grades').length, 0, 'the plain flush does not see the edit');
  assert.equal(byId(fake.journalRows('grades'))['g-2'].grade, 6);

  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    await store.reconcileJournalRecords('manual');
  } finally {
    console.warn = warn;
  }
  assert.equal(journalWrites('grades').length, 1);
  assert.equal(journalWrites('grades')[0].id, 'g-2');
  assert.equal(byId(fake.journalRows('grades'))['g-2'].grade, 3);
  assert.ok(warnings.some((line) => line.includes('without touchRecord') && line.includes('g-2')), `reported: ${warnings}`);

  // The reconciliation also compares the ids: a row spliced out behind the tracker's back is deleted.
  fake.resetCalls();
  const db = store.getDatabase();
  db.grades.splice(db.grades.findIndex((item) => item.id === 'g-1'), 1);
  await store.reconcileJournalRecords('manual');
  assert.deepEqual(journalDeletes('grades'), ['g-1']);
  assert.deepEqual(fake.journalRows('grades').map((item) => item.id), ['g-2']);
});

test('a record pushed while a flush is in the database is written by the next flush', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8)]);
  await start(seeded);

  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  fake.commitGate = () => gate;
  const first = store.updateDatabase((db) => {
    db.grades.push(grade('g-2', 2, 6));
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const second = store.updateDatabase((db) => {
    db.grades.push(grade('g-3', 1, 5, { date: '2026-10-06' }));
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  fake.commitGate = null;
  release();
  await Promise.all([first, second]);

  assert.deepEqual(journalWrites('grades').map((row) => row.id), ['g-2', 'g-3'], 'each row written once');
  assert.equal(fake.counters.commits, 3, 'start-up and one transaction per flush');
  assert.deepEqual(fake.journalRows('grades').map((item) => item.id).sort(), ['g-1', 'g-2', 'g-3']);
});

test('a record removed and added back with the same id stays stored, and an id met twice is written once', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  seeded.seedJournal('grades', [grade('g-1', 1, 8), grade('g-2', 2, 6)]);
  await start(seeded);

  // A filtered copy and a new record with the old id: one delete and one insert of the same row.
  await store.updateDatabase((db) => {
    db.grades = db.grades.filter((item) => item.id !== 'g-1');
    db.grades.push(grade('g-1', 1, 9, { date: '2026-10-06' }));
  });
  assert.equal(byId(fake.journalRows('grades'))['g-1'].grade, 9, 'deleted first, then written: the row is there');
  const order = fake.calls.map((call) => call.sql.split(' ').slice(0, 3).join(' '));
  assert.ok(order.indexOf('DELETE FROM journal_records') < order.indexOf('INSERT INTO journal_records'), `deletes go first: ${order}`);

  // Two records with one id in the array (a broken import): one statement cannot write a row twice,
  // so the id goes out once, with the last record's content.
  fake.resetCalls();
  await store.updateDatabase((db) => {
    db.grades.push(grade('g-dup', 2, 4, { date: '2026-10-07' }), grade('g-dup', 2, 5, { date: '2026-10-07' }));
  });
  assert.deepEqual(journalWrites('grades').map((row) => row.id), ['g-dup']);
  assert.equal(byId(fake.journalRows('grades'))['g-dup'].grade, 5);
});

test('rows without an id are reported, never silently dropped from the arrays', async () => {
  const seeded = createFakePostgres();
  seeded.seedAppState(smallState());
  await start(seeded);
  const errors = [];
  const error = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await store.updateDatabase((db) => {
      db.grades.push({ studentId: 1, grade: 5, subject: 'Cinayət hüququ', date: DAY });
    });
  } finally {
    console.error = error;
  }
  assert.equal(store.getDatabase().grades.length, 1);
  assert.equal(fake.journalRows('grades').length, 0);
  assert.ok(errors.some((line) => line.includes('have no id')), `reported: ${errors}`);
});

test('strict mode of the in-memory database: an edit without touchRecord fails the write, structural changes need no report', async () => {
  memory.setStrictChangeTracking(true);
  memory.loadDatabaseState({ ...smallState(), grades: [grade('g-1', 1, 8), grade('g-2', 2, 6)], attendance: [mark('a-1', 1, 'qayıb')] });

  const error = console.error;
  console.error = quiet;
  try {
    await assert.rejects(
      memory.updateDatabase((db) => {
        db.grades[0].grade = 2;
      }),
      (thrown) => thrown.name === 'ChangeTrackingError' && /grades g-1/.test(thrown.message) && /touchRecord/.test(thrown.message)
    );
    await assert.rejects(
      memory.updateDatabase((db) => {
        db.attendance[0].status = 'xəstə';
      }),
      /attendance a-1/
    );
  } finally {
    console.error = error;
  }

  await memory.updateDatabase((db) => {
    db.grades[0].grade = 3;
    memory.touchRecord(db, 'grades', db.grades[0]);
  });
  await memory.updateDatabase((db) => {
    db.grades.push(grade('g-3', 1, 7, { date: '2026-10-06' }));
    db.grades = db.grades.filter((item) => item.id !== 'g-2');
    db.attendance.splice(0, 1);
  });
  assert.deepEqual(memory.getDatabase().grades.map((item) => item.id), ['g-1', 'g-3']);

  // Changes a test makes directly, outside an updater, are not held against the services.
  memory.getDatabase().grades[0].grade = 9;
  await memory.updateDatabase((db) => {
    db.grades.push(grade('g-4', 2, 6, { date: '2026-10-07' }));
  });
  assert.equal(memory.getDatabase().grades[0].grade, 9);
});
