import assert from 'node:assert/strict';
import { register } from 'node:module';
import { after, beforeEach, test } from 'node:test';
register('./fault-db-hooks.mjs', import.meta.url);
const { setBeforeWrite, setDatabaseFault } = await import('./fault-database.mjs');
const { db, call, login, startApp, stopApp } = await import('./helpers.mjs');
const schedule = await import('../../dist/services/schedule.js');
const { validScheduleTimeRange } = await import('../../dist/services/scheduleTimes.js');
beforeEach(() => { setBeforeWrite(null); setDatabaseFault(null); return startApp(); }); after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, setHeader() {} });
const req = (body = {}, params = {}, actor = 'admin-1') => ({ teacher: { id: actor }, body, params, query: {} });
const lesson = { course: 2, team: 1, date: '2026-10-05', startTime: '09:00', endTime: '10:20', teacher: 'Rauf Əliyev', subject: 'Cinayət hüququ' };

test('schedule filters and compact rows retain public lesson data and omit import metadata', async () => {
  db().schedule[0].privateImportMetadata = 'not-public';
  const token = await login('admin');
  const reply = await call('/schedule?course=2&team=1&date=2026-10-05&teacher=Rauf&compact=1', { token });
  assert.equal(reply.status, 200, reply.text); assert.equal(reply.json.length, 2);
  assert.ok(reply.json.every((row) => row.course === 2 && row.team === 1 && !('privateImportMetadata' in row)));
  const teachers = await call('/schedule/teachers', { token }); assert.equal(teachers.status, 200, teachers.text);
  assert.ok(teachers.json.some((teacher) => teacher.id === 't-rauf' && teacher.fullName === 'Rauf Əliyev'));
  const denied = response(); schedule.listScheduleTeachers(req({}, {}, 't-rauf'), denied); assert.equal(denied.statusCode, 403);
});

test('schedule services reject missing fields, bad teacher lists and invalid course clears without writes', async () => {
  for (const [handler, request, expected] of [
    [schedule.createScheduleEntry, req(), 400],
    [schedule.createScheduleEntry, req({ ...lesson, endTime: '09:00' }), 400],
    [schedule.createScheduleEntry, req({ ...lesson, teacherIds: 'bad' }), 400],
    [schedule.updateScheduleEntry, req({}, { id: 'missing' }), 404],
    [schedule.updateScheduleEntry, req({ endTime: '08:00' }, { id: 'l-1' }), 400],
    [schedule.updateScheduleEntry, req({ course: 3 }, { id: 'l-1' }, 'insp-2'), 403],
    [schedule.deleteScheduleEntry, req({}, { id: 'missing' }), 404],
    [schedule.deleteScheduleEntry, req({}, { id: 'l-6' }, 'insp-2'), 403],
    [schedule.deleteScheduleByCourse, req({}, { course: 'bad' }), 400],
    [schedule.uploadSchedule, req(), 400],
  ]) {
    const before = structuredClone(db()); const res = response(); await handler(request, res);
    assert.equal(res.statusCode, expected, JSON.stringify(res.body)); assert.deepEqual(db(), before);
  }
});

test('lesson clocks reject malformed, equal and reversed times and accept a single-digit hour', () => {
  for (const [start, end, expected] of [['9:00', '10:20', true], ['09:00', '09:00', false], ['10:00', '09:00', false], ['24:00', '25:00', false], [null, '10:00', false], ['09:00', '10:99', false]]) assert.equal(validScheduleTimeRange(start, end), expected);
});

test('a lesson changes its kind, clears it, changes its teacher and can be deleted', async () => {
  db().schedule[0].replacedTeacher = 'Old Teacher'; db().schedule[0].replacementRequestId = 'old-request';
  for (const body of [{ lessonKind: 'lecture' }, { lessonKind: '' }, { teacher: 'Elvin Məmmədov', teacherIds: ['t-elvin'] }]) {
    const res = response(); await schedule.updateScheduleEntry(req(body, { id: 'l-1' }), res); assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    if ('lessonKind' in body) assert.equal(db().schedule[0].lessonKind, body.lessonKind || undefined);
  }
  assert.equal(db().schedule[0].replacementRequestId, undefined);
  const removed = response(); await schedule.deleteScheduleEntry(req({}, { id: 'l-1' }), removed);
  assert.equal(removed.statusCode, 200); assert.ok(!db().schedule.some((row) => row.id === 'l-1'));
  const cleared = response(); await schedule.deleteScheduleByCourse(req({}, { course: '2' }), cleared);
  assert.equal(cleared.statusCode, 200); assert.ok(db().schedule.every((row) => row.course !== 2));
});

test('schedule writes handle a lesson removed by an earlier writer and a missing legacy collection', async () => {
  setBeforeWrite((state) => { state.schedule = []; }); const missing = response();
  await schedule.updateScheduleEntry(req({ topic: 'changed' }, { id: 'l-1' }), missing); assert.equal(missing.statusCode, 404);
  await startApp(); setBeforeWrite((state) => { state.schedule = undefined; });
  const deleted = response(); await schedule.deleteScheduleEntry(req({}, { id: 'l-1' }), deleted);
  assert.equal(deleted.statusCode, 200); assert.deepEqual(db().schedule, []);
});

test('schedule uploads reject an overridden foreign course, invalid lessons and files with no permitted rows', async () => {
  for (const [actor, course, rows, expected] of [
    ['insp-2', '3', [lesson], 403], ['admin-1', undefined, [{ ...lesson, endTime: '08:00' }], 400],
    ['admin-1', undefined, [{ invalid: true }], 400], ['insp-2', undefined, [{ ...lesson, course: 3 }], 403],
  ]) {
    const before = structuredClone(db()); const request = req({ course }, {}, actor);
    request.file = { buffer: Buffer.from(JSON.stringify(rows)), originalname: 'schedule.json' };
    const res = response(); await schedule.uploadSchedule(request, res);
    assert.equal(res.statusCode, expected, JSON.stringify(res.body)); assert.deepEqual(db(), before);
  }
  const request = req(); request.file = { buffer: Buffer.from(JSON.stringify([lesson])), originalname: 'schedule.json' };
  const res = response(); setDatabaseFault(new Error('private storage failure')); const old = console.error; console.error = () => {};
  try { await schedule.uploadSchedule(request, res); } finally { setDatabaseFault(null); console.error = old; }
  assert.equal(res.statusCode, 500); assert.ok(!JSON.stringify(res.body).includes('private storage'));
});
