import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createFakePostgres } from './fake-postgres.mjs';
const store = await import('../../dist/database/init.js?postgres-recovery');
const locks = await import('../../dist/database/instanceLock.js');
const quiet = console.error;
console.error = () => {};
console.log = () => {};
afterEach(async () => { await store.closeDatabase(); store.setConnectionFactory(null); locks.onInstanceLockLost(() => {}); });
const record = { id: 'g-recovery', studentId: 1, grade: 8, subject: 'Cinayət hüququ', courseId: '2', teamId: '1', date: '2026-10-05' };
async function start(wrap = (connection) => connection) {
  const fake = createFakePostgres(); fake.seedAppState({ teachers: {}, students: [], schedule: [], courseLifecycle: { lastPromotionYear: 2026 } }); fake.seedJournal('grades', [record]);
  store.setConnectionFactory(async () => wrap(await fake.connect()), () => fake.lockSession());
  await store.initializeDatabase(); return fake;
}

test('a connection whose rollback failed is discarded and a later write still commits', async () => {
  let broken = false; let discarded = false;
  const fake = await start((connection) => ({ ...connection, async query(sql, values) { if (broken && sql === 'ROLLBACK') throw new Error('connection broken'); return connection.query(sql, values); }, release(destroy) { if (destroy) discarded = true; connection.release(destroy); } }));
  broken = true; fake.failOn('COMMIT');
  await assert.rejects(store.updateDatabase((state) => { state.students.push({ id: 8, name: 'Failed' }); }), /COMMIT/);
  assert.equal(discarded, true); assert.equal(store.getDatabase().students.length, 0);
  broken = false; fake.clearFailure();
  await store.updateDatabase((state) => { state.students.push({ id: 9, name: 'Saved' }); });
  assert.equal(fake.appStateObject().students[0].id, 9);
});

for (const readFailure of ['missing-row', 'query-failed']) {
  test(`rollback keeps a changed row pending when read-back fails: ${readFailure}`, async () => {
    let failReads = false;
    const fake = await start((connection) => ({ ...connection, async query(sql, values) {
      if (failReads && String(sql).includes('SELECT record_json') && String(sql).includes('record_id =')) {
        if (readFailure === 'query-failed') throw new Error('read unavailable');
        return { rows: [], rowCount: 0 };
      }
      return connection.query(sql, values);
    } }));
    failReads = true; fake.failOn('COMMIT');
    await assert.rejects(store.updateDatabase((state) => { state.grades[0].grade = 3; store.touchRecord(state, 'grades', state.grades[0]); }), /COMMIT/);
    assert.equal(fake.journalRows('grades')[0].grade, 8); assert.equal(store.getDatabase().grades[0].grade, 3);
    failReads = false; fake.clearFailure(); await store.saveDatabase();
    assert.equal(fake.journalRows('grades')[0].grade, 3, 'the unresolved edit must be flushed on the next save');
  });
}

test('a lock connection error reports loss once and immediately blocks later writes', async () => {
  const fake = await start(); let losses = 0; locks.onInstanceLockLost(() => losses++);
  fake.lockErrorListener(new Error('network lost')); fake.lockErrorListener(new Error('second event'));
  assert.equal(losses, 1); await assert.rejects(locks.assertInstanceLock(), /not held/);
  await assert.rejects(store.updateDatabase((state) => { state.students.push({ id: 99 }); }), /not held/);
  assert.equal(store.getDatabase().students.length, 0); assert.equal(fake.appStateObject().students.length, 0);
});

test('full reconciliation yields between chunks and persists an unreported edit in a large journal', async () => {
  const fake = await start();
  await store.updateDatabase((state) => { state.grades.push(...Array.from({ length: 10_001 }, (_, index) => ({ ...record, id: `bulk-${index}` }))); });
  store.getDatabase().grades.at(-1).grade = 4;
  let yielded = false; setImmediate(() => { yielded = true; });
  await store.reconcileJournalRecords();
  assert.equal(yielded, true); assert.equal(fake.journalRows('grades').at(-1).grade, 4);
});

for (const permanent of [false, true]) test(`a ${permanent ? 'permanently' : 'temporarily'} broken logging sink cannot poison the persistence queue`, async (context) => {
  const fake = await start(); let calls = 0;
  context.mock.method(console, 'error', () => { if (calls++ === 0 || permanent) throw new Error('diagnostic sink failed'); });
  fake.failOn('COMMIT');
  await assert.rejects(store.updateDatabase((state) => { state.students.push({ id: 7 }); }), /COMMIT/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.getDatabase().students.length, 0); assert.ok(calls >= 1);
  fake.clearFailure(); await store.updateDatabase((state) => { state.students.push({ id: 8 }); });
  assert.equal(fake.appStateObject().students[0].id, 8);
});

test('periodic and shutdown reconciliation failures are reported and the database lease is released', async (context) => {
  let periodic; const interval = globalThis.setInterval;
  context.mock.method(globalThis, 'setInterval', (callback, delay, ...args) => {
    if (delay === 600_000) { periodic = callback; return { unref() {} }; }
    return interval(callback, delay, ...args);
  });
  const errors = []; context.mock.method(console, 'error', (...args) => errors.push(args.map(String).join(' ')));
  const fake = await start(); fake.failOn('COMMIT'); store.getDatabase().grades[0].grade = 3;
  periodic();
  for (let tries = 0; tries < 20 && !errors.some((text) => text.includes('periodic reconciliation failed')); tries++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(errors.some((text) => text.includes('periodic reconciliation failed')));
  store.getDatabase().grades[0].grade = 4; await store.closeDatabase();
  assert.ok(errors.some((text) => text.includes('shutdown reconciliation failed')));
  await assert.rejects(locks.assertInstanceLock(), /not held/);
});

afterEach(() => { console.error = quiet; });
