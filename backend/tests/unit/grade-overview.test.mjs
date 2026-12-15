import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const overview = (token, query) => call(`/statistics/grade-overview?${query}`, { token });

test('the grades\' overview sums a course up by week, platoon and subject', async () => {
  const admin = await login('admin');
  // Free work has its own scoring and stays out, as in the extract.
  db().grades.push({ id: '6f1d7a1e-0000-4000-8000-000000000001', studentId: 1, grade: 2, subject: 'Cinayət hüququ', date: '2026-10-07', courseId: '2', teamId: '1', note: { entryType: 'free-work' } });
  const response = await overview(admin, 'course=2&dateFrom=2026-10-01&dateTo=2026-10-31');
  assert.equal(response.status, 200, response.text);
  const { weeks, subjects, teams, rows } = response.json;
  // 05.10.2026 is a Monday: g-1 (8, 1st platoon) and g-2 (6, 2nd platoon) fall in its week.
  assert.deepEqual(weeks, ['2026-10-05']);
  assert.deepEqual(subjects, ['Cinayət hüququ']);
  assert.deepEqual(teams, [1, 2]);
  const byTeam = Object.fromEntries(rows.map((row) => [row[1], row]));
  assert.deepEqual(byTeam[1], [0, 1, 0, 1, 8, 0, 0, 1, 0]);
  assert.deepEqual(byTeam[2], [0, 2, 0, 1, 6, 0, 1, 0, 0]);

  // An inspector reads the course they are assigned only.
  const inspector = await login('inspektor3');
  const other = await overview(inspector, 'course=2&dateFrom=2026-10-01&dateTo=2026-10-31');
  assert.equal(other.status, 200, other.text);
  assert.deepEqual([other.json.rows, other.json.teams], [[], []]);
  const own = await overview(inspector, 'course=3&dateFrom=2026-10-01&dateTo=2026-10-31');
  assert.deepEqual(own.json.rows, [[0, 1, 0, 1, 9, 0, 0, 0, 1]]);
});

test('the overview asks for a course and an ordered range of a year at most', async () => {
  const admin = await login('admin');
  assert.equal((await overview(admin, 'dateFrom=2026-10-01&dateTo=2026-10-31')).status, 400);
  assert.equal((await overview(admin, 'course=2&dateFrom=2026-10-31&dateTo=2026-10-01')).status, 400);
  assert.equal((await overview(admin, 'course=2&dateFrom=2025-01-01&dateTo=2026-10-31')).status, 400);
  assert.equal((await overview(await login('raliyev'), 'course=2&dateFrom=2026-10-01&dateTo=2026-10-31')).status, 403);
});

test('the attendance overview sums a course up by week, platoon, subject and status', async () => {
  const admin = await login('admin');
  db().attendance.push(
    { id: 'a-1', studentId: 1, status: 'İştirak edir', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1' },
    { id: 'a-2', studentId: 2, status: 'Qayıb', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1' },
    { id: 'a-3', studentId: 2, status: 'Xəstə', subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '1' },
    { id: 'a-4', studentId: 3, status: 'Qayıb', subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '2' },
  );
  const response = await call('/statistics/attendance-overview?course=2&dateFrom=2026-10-01&dateTo=2026-10-31', { token: admin });
  assert.equal(response.status, 200, response.text);
  const { weeks, subjects, rows, absentees } = response.json;
  assert.deepEqual([weeks, subjects], [['2026-10-05'], ['Cinayət hüququ']]);
  const byTeam = Object.fromEntries(rows.map((row) => [row[1], row]));
  // [week, platoon, subject, rows, present, qayıb, xəstə, ezamiyyət, məzuniyyət, xidmət]
  assert.deepEqual(byTeam[1], [0, 1, 0, 3, 1, 1, 1, 0, 0, 0]);
  assert.deepEqual(byTeam[2], [0, 2, 0, 1, 0, 1, 0, 0, 0, 0]);
  // The cadets most often qayıb, the excused absences beside.
  assert.deepEqual(absentees.map((row) => [row.studentId, row.absent, row.excused]), [[2, 1, 1], [3, 1, 0]]);
});

test('the free works\' summary counts works, questions and the cadets who have not handed one in', async () => {
  const admin = await login('admin');
  const work = (id, studentId, team, grade, answers) => ({ id, studentId, grade, subject: 'Cinayət hüququ', date: '2026-10-07', courseId: '2', teamId: String(team), note: { entryType: 'free-work', answers } });
  db().grades.push(
    work('6f1d7a1e-0000-4000-8000-000000000201', 1, 1, 8, [1, 1, 1, 1, 1, 1, 1, 1, 0, 0]),
    work('6f1d7a1e-0000-4000-8000-000000000202', 1, 1, 4, [1, 0, 1, 0, 1, 0, 1, 0, 0, 0]),
  );
  const response = await call('/statistics/free-work-summary?course=2', { token: admin });
  assert.equal(response.status, 200, response.text);
  const { subjects, cells, cadets, questions, missing, missingCadets } = response.json;
  assert.deepEqual(subjects, ['Cinayət hüququ']);
  // [platoon, subject, works, sum, cadets, 0–4, 5–6, 7–8, 9–10]
  assert.deepEqual(cells, [[1, 0, 2, 12, 1, 1, 0, 1, 0]]);
  assert.deepEqual(cadets, { 1: 2, 2: 1 });
  assert.deepEqual(questions, [{ subject: 'Cinayət hüququ', works: 2, right: [2, 1, 2, 1, 2, 1, 2, 1, 0, 0] }]);
  // The 1st platoon was given the work: Murad Abbasov (2) has not handed it in; the 2nd platoon was not given one.
  assert.equal(missingCadets, 1);
  assert.deepEqual(missing.map((row) => [row.studentId, row.subjects]), [[2, ['Cinayət hüququ']]]);
  assert.equal((await call('/statistics/free-work-summary', { token: admin })).status, 400);
});
