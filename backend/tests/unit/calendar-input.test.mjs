import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { parseScheduleUpload } from '../../dist/services/scheduleUpload.js';
import { isCalendarDay } from '../../dist/utils/calendarDay.js';
import { getAttendanceExtractStatistics, getGradeExtractStatistics } from '../../dist/services/statistics.js';
beforeEach(() => startApp()); after(stopApp);
const lesson = { course: 2, team: 1, date: '2026-02-30', startTime: '09:00', endTime: '10:20', teacher: 'Rauf Əliyev', subject: 'Cinayət hüququ' };

test('calendar days check leap years, impossible months and formatting without changing the day', () => {
  for (const value of ['2024-02-29', '2000-02-29', '2026-04-30', '2026-12-31']) assert.equal(isCalendarDay(value), true, value);
  for (const value of ['2026-02-29', '2100-02-29', '2026-13-01', '2026-01-00', '2026-04-31', '2026-2-01', '2026-01-01T00:00:00Z', '', null]) assert.equal(isCalendarDay(value), false, String(value));
});

test('the API rejects impossible calendar dates before writing a schedule, journal or exam result', async () => {
  for (const [path, method, username, body] of [
    ['/schedule', 'POST', 'admin', lesson],
    ['/journal/lesson', 'POST', 'raliyev', { subject: lesson.subject, date: lesson.date, lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 8 }] }],
    ['/attendance', 'POST', 'raliyev', { studentId: 2, subject: lesson.subject, date: lesson.date, status: 'iştirak edir' }],
    ['/exams/results', 'PUT', 'admin', { type: 'semester', course: 2, team: 1, subject: lesson.subject, date: lesson.date, entries: [{ studentId: 1, score: null }] }],
  ]) {
    const token = await login(username); const before = structuredClone(db());
    const reply = await call(path, { method, token, body });
    assert.equal(reply.status, 400, `${path}: ${reply.text}`); assert.deepEqual(db(), before);
  }
});

test('schedule import rejects impossible days and fractional course/platoon numbers without silently moving a date', async () => {
  for (const extra of [{ date: '2026-02-30' }, { date: '30.02.2026' }, { date: '2026-02-30T09:00:00Z' }, { date: '2026-10-05', course: 2.5 }, { date: '2026-10-05', team: 1.5 }]) {
    const reply = await parseScheduleUpload(Buffer.from(JSON.stringify([{ ...lesson, ...extra }])), 'schedule.json');
    assert.ok(reply.error, JSON.stringify(reply)); assert.equal(reply.rows.length, 0);
  }
});

test('report services retain date guards when called without the HTTP validation layer', () => {
  for (const handler of [getGradeExtractStatistics, getAttendanceExtractStatistics]) {
    const fields = handler === getGradeExtractStatistics ? ['dateFrom', 'dateTo', 'referenceDate'] : ['dateFrom', 'dateTo'];
    for (const field of fields) {
      const res = { statusCode: 200, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
      handler({ teacher: { id: 'admin-1' }, query: { course: '2', [field]: '2026-02-30' } }, res);
      assert.equal(res.statusCode, 400, `${handler.name}: ${field}`);
      assert.equal(typeof res.body.error, 'string');
    }
  }
});

test('calendar imports and manual schedule edits reject invalid days and fractional course or platoon numbers', async () => {
  const token = await login('admin');
  const before = structuredClone(db());
  for (const extra of [{ course: 2.5 }, { team: 1.5 }]) {
    const reply = await call('/schedule', { method: 'POST', token, body: { ...lesson, date: '2026-10-05', ...extra } });
    assert.equal(reply.status, 400, reply.text);
  }
  const reply = await call('/schedule/calendar/midterms', { method: 'POST', token, body: { events: [{ course: 2, sequence: 1, subject: lesson.subject, date: lesson.date }] } });
  assert.equal(reply.status, 400, reply.text);
  assert.deepEqual(db(), before);
});

test('explicit null cannot erase required schedule fields during a partial update', async () => {
  const token = await login('admin');
  const created = await call('/schedule', { method: 'POST', token, body: { ...lesson, date: '2026-10-05' } });
  assert.equal(created.status, 201, created.text);
  const before = structuredClone(db());
  for (const field of ['date', 'course', 'team', 'startTime', 'endTime', 'subject', 'teacher', 'teacherIds', 'lessonKind']) {
    const reply = await call(`/schedule/${created.json.id}`, { method: 'PUT', token, body: { [field]: null } });
    assert.equal(reply.status, 400, `${field}: ${reply.text}`);
    assert.deepEqual(db(), before, field);
  }
});
