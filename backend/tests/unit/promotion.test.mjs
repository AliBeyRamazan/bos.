// "Yeni tədris ili": the courses move up by hand after a preview. The last course graduates with its
// records, the platoons move with their cadets, each inspector follows their course, stays or is
// released as leadership chose, graduates leave their clubs, and a second move the same year is
// refused.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { promoteCourses } from '../../dist/services/promotion.js';

const year = new Date().getFullYear();

beforeEach(async () => {
  await startApp();
  const state = db();
  state.courseLifecycle.lastPromotionYear = year - 1;
  state.courseLifecycle.teamsByCourse = { 1: [1, 2, 3], 2: [1, 2], 3: [1], 4: [1, 2] };
  state.students.push({ id: 41, name: 'Son', surname: 'Kursant', course: 4, team: 2, studentNumber: 'AZ40041' });
  state.grades.push({ id: 'g-41', studentId: 41, grade: 9, subject: 'Kriminalistika', date: '2026-05-05', courseId: '4', teamId: '2' });
  state.clubs.push({ id: 'club-1', name: 'Atıcılıq', members: [{ studentId: 41 }, { studentId: 1 }] });
  state.teachers['insp-4'] = { ...state.teachers['insp-3'], id: 'insp-4', username: 'inspektor4', name: 'Fuad', surname: 'Səfərov', assignedCourses: [{ course: 4, team: 0 }] };
});
after(stopApp);

const moves = { 'insp-2': 'follow', 'insp-3': 'stay', 'insp-4': 'release' };

test('overlapping annual transfers move each cadet exactly once', async () => {
  const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
  const first = response();
  const second = response();
  const req = () => ({ teacher: { id: 'admin-1' }, query: {}, body: { year, inspectors: moves } });
  // Both handlers enter before the first backup promise settles, as two HTTP requests do while
  // a real pg_dump is running. This used to turn the second course into the fourth.
  await Promise.all([promoteCourses(req(), first), promoteCourses(req(), second)]);
  assert.deepEqual([first.statusCode, second.statusCode].sort(), [200, 409]);
  assert.equal(db().students.find((item) => item.id === 1).course, 3);
  assert.equal(db().archivedStudents.filter((item) => item.studentNumber === 'AZ40041').length, 1);
  const retry = await call('/students/promote', { method: 'POST', token: await login('admin'), body: { year, inspectors: moves } });
  assert.equal(retry.status, 409, 'a completed request is safe to retry');
});

test('the preview shows each course, who graduates, the inspectors and the club members leaving', async () => {
  const admin = await login('admin');
  const preview = await call('/students/promotion/preview', { token: admin });
  assert.equal(preview.status, 200, preview.text);
  assert.equal(preview.json.graduates, 1);
  assert.equal(preview.json.clubMembersGraduating, 1);
  assert.deepEqual(preview.json.courses.map((item) => [item.course, item.students, item.becomes]), [[1, 0, 2], [2, 3, 3], [3, 1, 4], [4, 1, null]]);
  assert.deepEqual(preview.json.courses[0].platoons, [1, 2, 3]);
  assert.deepEqual(preview.json.inspectors.map((item) => item.id).sort(), ['insp-2', 'insp-3', 'insp-4']);
  const inspector = await login('inspektor2');
  assert.equal((await call('/students/promotion/preview', { token: inspector })).status, 403);
});

test('nothing moves without the year typed and a choice for every inspector', async () => {
  const admin = await login('admin');
  const noYear = await call('/students/promote', { method: 'POST', token: admin, body: { inspectors: moves } });
  assert.equal(noYear.status, 400);
  const missing = await call('/students/promote', { method: 'POST', token: admin, body: { year, inspectors: { 'insp-2': 'follow' } } });
  assert.equal(missing.status, 400);
  assert.match(missing.json.error.message, /inspektorun kursu ilə keçəcəyini/);
  assert.equal(db().students.find((item) => item.id === 1).course, 2, 'nothing moved');
});

test('every course moves up: graduates with their records, platoons, inspectors and clubs follow; once a year', async () => {
  const admin = await login('admin');
  const done = await call('/students/promote', { method: 'POST', token: admin, body: { year, inspectors: moves } });
  assert.equal(done.status, 200, done.text);
  assert.equal(done.json.graduated, 1);
  assert.equal(done.json.backup, null, 'no backups on this server: nothing waited for');

  const state = db();
  assert.equal(state.students.find((item) => item.id === 1).course, 3);
  assert.ok(!state.students.some((item) => item.id === 41));
  assert.deepEqual(state.archivedStudents.find((item) => item.studentNumber === 'AZ40041').academicArchive.grades.map((item) => item.id), ['g-41']);
  // The platoons went up with their cadets; the new first course has none yet.
  assert.deepEqual(state.courseLifecycle.teamsByCourse, { 1: [], 2: [1, 2, 3], 3: [1, 2], 4: [1] });
  // Inspectors: the 2nd course's followed it, the 3rd course's stayed, the graduates' was released.
  assert.deepEqual(state.teachers['insp-2'].assignedCourses, [{ course: 3, team: 0 }]);
  assert.deepEqual(state.teachers['insp-3'].assignedCourses, [{ course: 3, team: 0 }]);
  assert.deepEqual(state.teachers['insp-4'].assignedCourses, []);
  assert.deepEqual(state.clubs[0].members, [{ studentId: 1 }]);

  const meta = await call('/students/meta', { token: admin });
  assert.deepEqual(meta.json.teamsByCourse.find((item) => item.course === 1).teams, []);
  assert.equal(meta.json.lifecycle.promotionDue, false);

  const again = await call('/students/promote', { method: 'POST', token: admin, body: { year, inspectors: moves } });
  assert.equal(again.status, 409);
  assert.ok(state.auditLog.some((entry) => entry.action === 'Kursantlar növbəti kursa keçirildi'));
});
