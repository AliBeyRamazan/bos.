import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

const { listSchedule, getScheduleMeta, batchDeleteScheduleEntries } = await import('../../dist/services/schedule.js');
const { academyDay } = await import('../../dist/services/dates.js');

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_MISSING = '99999999-9999-4999-8999-999999999999';

beforeEach(() => startApp());
after(stopApp);

async function createScheduleViaApi(token, body) {
  const reply = await call('/schedule', { method: 'POST', token, body });
  assert.equal(reply.status, 201, reply.text);
  return reply.json;
}

test('GET /api/schedule supports dateFrom/dateTo range filters and strict validation', async () => {
  const adminToken = await login('admin');
  const insp2Token = await login('inspektor2');

  const inRange = await call('/schedule?dateFrom=2026-10-05&dateTo=2026-10-06', { token: adminToken });
  assert.equal(inRange.status, 200, inRange.text);
  assert.ok(inRange.json.length > 0);
  assert.ok(inRange.json.every((item) => item.date >= '2026-10-05' && item.date <= '2026-10-06'));
  assert.ok(!inRange.json.some((item) => item.date === '2026-10-07'));

  const onlyFrom = await call('/schedule?dateFrom=2026-10-07', { token: adminToken });
  assert.equal(onlyFrom.status, 200, onlyFrom.text);
  assert.deepEqual(onlyFrom.json.map((item) => item.id), ['l-7']);

  const inspRange = await call('/schedule?dateFrom=2026-10-05&dateTo=2026-10-06&course=2', { token: insp2Token });
  assert.equal(inspRange.status, 200, inspRange.text);
  assert.ok(inspRange.json.every((item) => Number(item.course) === 2 && item.date <= '2026-10-06'));

  const teacherToken = await login('raliyev');
  const teacherRange = await call('/schedule?dateFrom=2026-10-05&dateTo=2026-10-05', { token: teacherToken });
  assert.equal(teacherRange.status, 200, teacherRange.text);
  assert.ok(teacherRange.json.every((item) => item.date === '2026-10-05'));

  const badDateFrom = await call('/schedule?dateFrom=invalid-date', { token: adminToken });
  assert.equal(badDateFrom.status, 400);

  const badDateTo = await call('/schedule?dateTo=2026-02-31', { token: adminToken });
  assert.equal(badDateTo.status, 400);

  const extraParam = await call('/schedule?unknownParam=1', { token: adminToken });
  assert.equal(extraParam.status, 400);
});

test('GET /api/schedule/meta derives IT platoons, lecture groups, teachers, today pairs and respects role scoping', async () => {
  const adminToken = await login('admin');
  const insp2Token = await login('inspektor2');
  const teacherToken = await login('raliyev');
  const today = academyDay(new Date());

  // Add shared lectures, overlapping minority lecture, IT platoon lessons and a today lesson.
  db().schedule.push(
    { id: 'lec-1', course: 2, team: 1, date: '2026-10-10', startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', lessonKind: 'lecture' },
    { id: 'lec-2', course: 2, team: 2, date: '2026-10-10', startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', lessonKind: 'lecture' },
    { id: 'lec-3', course: 2, team: 1, date: '2026-10-11', startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', lessonKind: 'lecture' },
    { id: 'lec-4', course: 2, team: 2, date: '2026-10-11', startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', lessonKind: 'lecture' },
    { id: 'lec-overlap', course: 2, team: 1, date: '2026-10-12', startTime: '10:35', endTime: '11:55', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev (Elvin Məmmədov əvəzinə)', lessonKind: 'lecture' },
    { id: 'it-1', course: 2, team: 5, date: '2026-10-13', startTime: '09:00', endTime: '10:20', subject: 'Bulud [İT]', teacher: 'Rauf Əliyev', lessonKind: 'seminar' },
    { id: 'it-2', course: 2, team: 5, date: '2026-10-14', startTime: '09:00', endTime: '10:20', subject: 'Şəbəkə [İT]', teacher: 'Rauf Əliyev', lessonKind: 'seminar' },
    { id: 'it-3', course: 2, team: 5, date: '2026-10-15', startTime: '09:00', endTime: '10:20', subject: 'Ümumi fənn', teacher: 'Rauf Əliyev', lessonKind: 'seminar' },
    { id: 'today-1', course: 3, team: 1, date: today, startTime: '09:00', endTime: '10:20', subject: 'Kriminalistika', teacher: 'Elvin Məmmədov', lessonKind: 'seminar' },
  );

  const anon = await call('/schedule/meta');
  assert.equal(anon.status, 401);

  const adminMeta = await call('/schedule/meta', { token: adminToken });
  assert.equal(adminMeta.status, 200, adminMeta.text);
  assert.ok(adminMeta.json.platoons.some((p) => p.course === '3' && p.team === '1'));
  assert.deepEqual(adminMeta.json.itPlatoons, ['2|5']);
  assert.deepEqual(adminMeta.json.lectureGroupsByCourse['2'], [['1', '2']]);
  assert.ok(adminMeta.json.teachers.some((t) => t.name === 'Rauf Əliyev' && t.subjects.includes('Cinayət hüququ')));
  assert.ok(adminMeta.json.lessonDays.includes(today));
  assert.equal(adminMeta.json.today, today);
  assert.ok(adminMeta.json.todayLessonsCount >= 1);
  assert.ok((adminMeta.json.todayPairCounts['09:00'] || 0) >= 1);

  const inspMeta = await call('/schedule/meta', { token: insp2Token });
  assert.equal(inspMeta.status, 200, inspMeta.text);
  assert.ok(inspMeta.json.platoons.every((p) => p.course === '2'));
  assert.equal(inspMeta.json.todayLessonsCount, 0);

  const teacherMeta = await call('/schedule/meta', { token: teacherToken });
  assert.equal(teacherMeta.status, 200, teacherMeta.text);
  assert.ok(!teacherMeta.json.platoons.some((p) => p.course === '3'));
});

test('schedule index cache reuses sorted/meta views when enabled and invalidates on write', async () => {
  const prevCacheEnv = process.env.REPORT_CACHE;
  const adminToken = await login('admin');
  try {
    delete process.env.REPORT_CACHE;

    const firstMeta = await call('/schedule/meta', { token: adminToken });
    assert.equal(firstMeta.status, 200);
    const secondMeta = await call('/schedule/meta', { token: adminToken });
    assert.equal(secondMeta.status, 200);
    assert.deepEqual(secondMeta.json.platoons, firstMeta.json.platoons);

    const byDate = await call('/schedule?date=2026-10-05', { token: adminToken });
    assert.equal(byDate.status, 200);
    assert.ok(byDate.json.every((item) => item.date === '2026-10-05'));

    const missingDate = await call('/schedule?date=2099-01-01', { token: adminToken });
    assert.equal(missingDate.status, 200);
    assert.deepEqual(missingDate.json, []);

    const byCourse = await call('/schedule?course=2', { token: adminToken });
    assert.equal(byCourse.status, 200);
    assert.ok(byCourse.json.every((item) => Number(item.course) === 2));

    const missingCourse = await call('/schedule?course=9', { token: adminToken });
    assert.equal(missingCourse.status, 200);
    assert.deepEqual(missingCourse.json, []);

    await createScheduleViaApi(adminToken, {
      course: 4,
      team: 3,
      date: '2026-10-20',
      startTime: '09:00',
      endTime: '10:20',
      teacher: 'Rauf Əliyev',
      subject: 'Yeni fənn',
      lessonKind: 'seminar',
    });

    const refreshedMeta = await call('/schedule/meta', { token: adminToken });
    assert.equal(refreshedMeta.status, 200);
    assert.ok(refreshedMeta.json.platoons.some((p) => p.course === '4' && p.team === '3'));
  } finally {
    if (prevCacheEnv === undefined) delete process.env.REPORT_CACHE;
    else process.env.REPORT_CACHE = prevCacheEnv;
  }
});

test('POST /api/schedule/batch-delete validates strictly, enforces atomic 403 scoping, deletes in batch and writes audit log', async () => {
  const adminToken = await login('admin');
  const insp2Token = await login('inspektor2');
  const teacherToken = await login('raliyev');

  const rowA = await createScheduleViaApi(adminToken, {
    course: 2,
    team: 1,
    date: '2026-11-01',
    startTime: '09:00',
    endTime: '10:20',
    teacher: 'Rauf Əliyev',
    subject: 'Cinayət hüququ',
  });
  const rowB = await createScheduleViaApi(adminToken, {
    course: 2,
    team: 2,
    date: '2026-11-02',
    startTime: '09:00',
    endTime: '10:20',
    teacher: 'Rauf Əliyev',
    subject: 'Cinayət hüququ',
  });
  const rowOtherCourse = await createScheduleViaApi(adminToken, {
    course: 3,
    team: 1,
    date: '2026-11-03',
    startTime: '09:00',
    endTime: '10:20',
    teacher: 'Elvin Məmmədov',
    subject: 'Kriminalistika',
  });

  // Unauthenticated -> 401
  assert.equal((await call('/schedule/batch-delete', { method: 'POST', body: { ids: [rowA.id] } })).status, 401);

  // Teacher -> 403
  assert.equal((await call('/schedule/batch-delete', { method: 'POST', token: teacherToken, body: { ids: [rowA.id] } })).status, 403);

  // Strict body & array validation -> 400
  for (const invalidBody of [
    {},
    { ids: [] },
    { ids: Array.from({ length: 5001 }, () => UUID_1) },
    { ids: ['not-a-uuid'] },
    { ids: [123] },
    { ids: [rowA.id], unexpected: true },
  ]) {
    const res = await call('/schedule/batch-delete', { method: 'POST', token: adminToken, body: invalidBody });
    assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(invalidBody).slice(0, 80)}`);
  }

  // Inspector mixing allowed course 2 + unauthorized course 3 -> 403 and deletes nothing
  const mixedForbidden = await call('/schedule/batch-delete', {
    method: 'POST',
    token: insp2Token,
    body: { ids: [rowA.id, rowOtherCourse.id] },
  });
  assert.equal(mixedForbidden.status, 403, mixedForbidden.text);
  assert.ok(db().schedule.some((item) => item.id === rowA.id));
  assert.ok(db().schedule.some((item) => item.id === rowOtherCourse.id));

  // Missing-only UUIDs -> 200 with zero deletions
  const onlyMissing = await call('/schedule/batch-delete', {
    method: 'POST',
    token: adminToken,
    body: { ids: [UUID_MISSING] },
  });
  assert.equal(onlyMissing.status, 200, onlyMissing.text);
  assert.deepEqual(onlyMissing.json, {
    success: true,
    deletedCount: 0,
    deletedIds: [],
    missingIds: [UUID_MISSING],
  });

  // Valid partial batch delete (dedupes + reports missing)
  const batchReply = await call('/schedule/batch-delete', {
    method: 'POST',
    token: adminToken,
    body: { ids: [rowA.id, rowB.id, rowA.id, UUID_2] },
  });
  assert.equal(batchReply.status, 200, batchReply.text);
  assert.equal(batchReply.json.success, true);
  assert.equal(batchReply.json.deletedCount, 2);
  assert.deepEqual(new Set(batchReply.json.deletedIds), new Set([rowA.id, rowB.id]));
  assert.deepEqual(batchReply.json.missingIds, [UUID_2]);
  assert.ok(!db().schedule.some((item) => item.id === rowA.id || item.id === rowB.id));
  assert.ok(db().schedule.some((item) => item.id === rowOtherCourse.id));

  // Verify audit log recorded the batch deletion with schedule-specific details
  await new Promise((resolve) => setTimeout(resolve, 25));
  const auditEntry = (db().auditLog || []).find((entry) => entry.path === '/api/schedule/batch-delete' && entry.status === 200 && entry.details?.some((d) => d.value === '2'));
  assert.ok(auditEntry, 'Expected auditLog entry for /api/schedule/batch-delete');
  assert.equal(auditEntry.category, 'Dərs cədvəli');
  assert.equal(auditEntry.details[0].label, 'Dərs sayı');
});

test('schedule handlers return 500 on unexpected internal errors', async () => {
  const prevError = console.error;
  console.error = () => {};
  try {
    const makeRes = () => {
      const state = { statusCode: 200, body: null };
      return {
        status(code) {
          state.statusCode = code;
          return this;
        },
        json(payload) {
          state.body = payload;
          return this;
        },
        get state() {
          return state;
        },
      };
    };
    const throwingReq = () => ({
      query: {},
      body: { ids: [UUID_3] },
      get teacher() {
        throw new Error('forced failure');
      },
    });

    const res1 = makeRes();
    listSchedule(throwingReq(), res1);
    assert.equal(res1.state.statusCode, 500);

    const res2 = makeRes();
    getScheduleMeta(throwingReq(), res2);
    assert.equal(res2.state.statusCode, 500);

    const res3 = makeRes();
    await batchDeleteScheduleEntries(throwingReq(), res3);
    assert.equal(res3.state.statusCode, 500);
  } finally {
    console.error = prevError;
  }
});
