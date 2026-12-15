// With half a million journal rows in memory, a save that changes one row must stay cheap: the
// flush serialises and writes that row only (BE-4: the old snapshot rewrite cost 380 ms of CPU and a
// 165 MB string per save at this size). Measured as CPU time of the whole updateDatabase call.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFakePostgres } from './fake-postgres.mjs';

const store = await import('../../dist/database/init.js?postgres');

console.log = () => {};
console.info = () => {};

const ROWS = Number(process.env.JOURNAL_PERF_ROWS || 500000);
const CPU_BUDGET_MS = 50;

// Field values are shared strings, so the rows cost memory only for their objects and ids.
const DATES = Array.from({ length: 60 }, (_, index) => `2026-${String(9 + Math.floor(index / 30)).padStart(2, '0')}-${String(1 + (index % 30)).padStart(2, '0')}`);
const SUBJECTS = ['Cinayət hüququ', 'Kriminalistika', 'Hüquq nəzəriyyəsi', 'Mülki hüquq', 'İnzibati hüquq'];
const STATUSES = ['iştirak edir', 'iştirak edir', 'iştirak edir', 'qayıb', 'xəstə'];
const makeAttendance = (index) => ({
  id: `a${index}`,
  studentId: 1 + (index % 2000),
  date: DATES[index % DATES.length],
  status: STATUSES[index % STATUSES.length],
  subject: SUBJECTS[index % SUBJECTS.length],
  lessonType: 'Seminar',
  courseId: '2',
  teamId: '1',
  teacher: 'raliyev',
  teacherName: 'Rauf Əliyev',
  createdById: 't-rauf',
  createdAt: '2026-10-05T08:00:00.000Z',
  updatedAt: '2026-10-05T08:00:00.000Z',
});

async function cpuMillis(work) {
  const started = process.cpuUsage();
  await work();
  const used = process.cpuUsage(started);
  return (used.user + used.system) / 1000;
}

async function fastest(times, work) {
  let best = Infinity;
  for (let round = 0; round < times; round += 1) best = Math.min(best, await cpuMillis(work));
  return best;
}

test(`${ROWS} attendance rows: a save that changes one row costs well under ${CPU_BUDGET_MS} ms of CPU`, { timeout: 600000 }, async () => {
  const fake = createFakePostgres({ storeRows: false, recordCalls: false });
  fake.seedAppState({
    teachers: { 't-rauf': { id: 't-rauf', username: 'raliyev', password: 'x', name: 'Rauf', surname: 'Əliyev', authVersion: 1 } },
    students: [], subjects: [], kafedras: [{ id: 'k-general', name: 'General' }], schedule: [], requests: [],
  });
  store.setConnectionFactory(() => fake.connect(), () => fake.lockSession());
  await store.initializeDatabase();
  try {
    // The rows arrive in bulk saves of 50k (a semester's worth of lessons at a time), so the test's
    // own peak memory stays modest; each save is one transaction of batched inserts.
    for (let from = 0; from < ROWS; from += 50000) {
      const to = Math.min(ROWS, from + 50000);
      await store.updateDatabase((db) => {
        for (let index = from; index < to; index += 1) db.attendance.push(makeAttendance(index));
      });
    }
    assert.equal(store.getDatabase().attendance.length, ROWS);

    const results = {};
    let next = ROWS;
    results.insert = await fastest(5, () =>
      store.updateDatabase((db) => {
        db.attendance.push(makeAttendance(next++));
      })
    );
    let cursor = 0;
    results.update = await fastest(5, () =>
      store.updateDatabase((db) => {
        const record = db.attendance[(cursor += 7919) % db.attendance.length];
        record.status = record.status === 'qayıb' ? 'iştirak edir' : 'qayıb';
        record.updatedAt = new Date().toISOString();
        store.touchRecord(db, 'attendance', record);
      })
    );
    results.delete = await fastest(5, () =>
      store.updateDatabase((db) => {
        const victim = db.attendance[(cursor += 7919) % db.attendance.length];
        db.attendance = db.attendance.filter((record) => record !== victim);
      })
    );
    results.noop = await fastest(5, () => store.updateDatabase(() => {}));
    const scanStarted = Date.now();
    const scanCpu = await cpuMillis(() => store.reconcileJournalRecords('manual'));
    results.reconcileWallMs = Date.now() - scanStarted;
    results.reconcileCpuMs = scanCpu;
    results.rssMb = Math.round(process.memoryUsage().rss / 1048576);
    console.error(`[storage-perf] ${ROWS} rows, CPU ms per save: ${JSON.stringify(results)}`);

    assert.ok(results.insert < CPU_BUDGET_MS, `insert of one row took ${results.insert} ms of CPU`);
    assert.ok(results.update < CPU_BUDGET_MS, `update of one row took ${results.update} ms of CPU`);
    assert.ok(results.noop < CPU_BUDGET_MS, `an empty save took ${results.noop} ms of CPU`);
    // A filter over the whole array is the service's own O(n) copy; the flush adds a reference walk.
    assert.ok(results.delete < 4 * CPU_BUDGET_MS, `delete of one row took ${results.delete} ms of CPU`);
  } finally {
    await store.closeDatabase();
    store.setConnectionFactory(null);
  }
});
