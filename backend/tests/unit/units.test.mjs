import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const get = async (path, token) => {
  const response = await call(path, { token });
  assert.equal(response.status, 200, response.text);
  return response.json;
};

test('the extracts read a birləşmə\'s platoons at once', async () => {
  const admin = await login('admin');
  const range = 'dateFrom=2026-10-01&dateTo=2026-10-31';

  // Grades: g-1 is the 1st platoon's, g-2 the 2nd's.
  const both = await get(`/statistics/grade-extract?course=2&teams=1,2&${range}`, admin);
  assert.deepEqual(both.grades.map((grade) => grade.studentId).sort(), [1, 3]);
  assert.deepEqual(both.filters.teams, [1, 2]);
  const one = await get(`/statistics/grade-extract?course=2&teams=2&${range}`, admin);
  assert.deepEqual(one.grades.map((grade) => grade.studentId), [3]);

  // Attendance of a lecture read to both platoons.
  db().attendance.push(
    { id: 'a-1', studentId: 1, status: 'İştirak edir', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', lessonType: 'Mühazirə' },
    { id: 'a-3', studentId: 3, status: 'Qayıb', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '2', lessonType: 'Mühazirə' },
  );
  const attendance = await get(`/statistics/attendance-extract?course=2&teams=1,2&${range}`, admin);
  assert.deepEqual(attendance.studentSummary.map((row) => row.studentId).sort(), [1, 3]);
  assert.deepEqual(attendance.filters.teams, [1, 2]);
  const second = await get(`/statistics/attendance-extract?course=2&teams=2&${range}`, admin);
  assert.deepEqual(second.studentSummary.map((row) => row.studentId), [3]);

  // Free work.
  db().grades.push({ id: '6f1d7a1e-0000-4000-8000-000000000101', studentId: 2, grade: 7, subject: 'Cinayət hüququ', date: '2026-10-07', courseId: '2', teamId: '1', note: { entryType: 'free-work', answers: [1, 1, 1, 1, 1, 1, 1, 0, 0, 0] } });
  const freeWork = await get('/statistics/free-work-overview?course=2&teams=1,2', admin);
  assert.deepEqual(freeWork.filters.teams, [1, 2]);
  assert.equal((await get('/statistics/free-work-overview?course=2&teams=2', admin)).records.length, 0);

  // The list is checked.
  assert.equal((await call(`/statistics/grade-extract?course=2&teams=1;2&${range}`, { token: admin })).status, 400);
});
