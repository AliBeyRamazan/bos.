import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
// The cache is on in this file only (every test file runs in its own process; the rest of the
// suite keeps it off because it changes the state behind the database's back).
process.env.REPORT_CACHE = 'on';
// A manager's report waits out a minute of journal changes (responseCache.ts); these tests read the
// change at once, except the one about that minute.
process.env.REPORT_SETTLE_SECONDS = '0';
import { call, forgetTokens, login, startApp, stopApp } from './helpers.mjs';

const { clearReportCache } = await import('../../dist/middleware/responseCache.js');

beforeEach(async () => {
  await startApp();
  clearReportCache();
});
after(stopApp);

// Reports and lists that go through cacheReport, with the role each needs.
const MANAGER_REPORTS = [
  '/statistics/overview',
  '/statistics/dashboard-summary',
  '/statistics/teacher-activity',
  '/statistics/lesson-overview',
  '/statistics/curriculum?course=2',
  '/students/search',
  '/exams/overview?course=2',
  '/exams/admission-alerts',
  '/exams/options',
];
const hit = (response) => response.headers.get('x-report-cache') === 'hit';
const ids = (response) => JSON.stringify(response.json);

test('a report is remembered for its own user only; the answer is the same as the computed one', async () => {
  const admin = await login('admin');
  const first = await call('/students/search', { token: admin });
  const second = await call('/students/search', { token: admin });
  assert.equal(first.status, 200);
  assert.equal(hit(first), false);
  assert.equal(hit(second), true, 'the repeat comes from memory');
  assert.equal(ids(second), ids(first));

  // Another user asking the same address gets an answer of their own, never the admin's.
  const inspector = await login('inspektor2');
  const other = await call('/students/search', { token: inspector });
  assert.equal(hit(other), false);
  assert.notEqual(ids(other), ids(first), 'the inspector sees fewer cadets than the admin');
});

test('inspectors of different courses never see each other\'s cached reports', async () => {
  const two = await login('inspektor2');
  const three = await login('inspektor3');
  for (const path of ['/students/search', '/statistics/overview', '/exams/admission-alerts']) {
    const mine = await call(path, { token: two });
    await call(path, { token: two });
    const theirs = await call(path, { token: three });
    assert.equal(mine.status, 200, path);
    assert.equal(theirs.status, 200, path);
    assert.equal(hit(theirs), false, `${path}: the other course's first request is computed`);
    assert.notEqual(ids(theirs), ids(mine), `${path}: different courses, different answers`);
  }
  const search = await call('/students/search', { token: three });
  assert.ok((search.json.students || []).every((student) => Number(student.course) === 3), 'only course 3 cadets');
});

test('a teacher gets 403 on every leadership report, before and after leadership warmed the cache', async () => {
  const teacher = await login('raliyev');
  const admin = await login('admin');
  for (const path of MANAGER_REPORTS) {
    assert.equal((await call(path, { token: teacher })).status, 403, `${path} before`);
    assert.equal((await call(path, { token: admin })).status, 200, `${path} for the admin`);
    assert.equal((await call(path, { token: admin })).status, 200);
    const again = await call(path, { token: teacher });
    assert.equal(again.status, 403, `${path} after the admin's answer was remembered`);
    assert.equal(hit(again), false);
  }
});

test('a refusal is never remembered', async () => {
  const teacher = await login('raliyev');
  for (let round = 0; round < 2; round += 1) {
    const response = await call('/statistics/overview', { token: teacher });
    assert.equal(response.status, 403);
    assert.equal(hit(response), false);
  }
});

// A change of an account's role, courses or password moves its authVersion: the session it had
// ends (401) and no remembered answer reaches the old token; a new sign-in sees the new rights.
test('a change of role takes effect at once: the old answer is not served', async () => {
  const admin = await login('admin');
  const inspector = await login('inspektor2');
  assert.equal((await call('/statistics/overview', { token: inspector })).status, 200);
  assert.equal(hit(await call('/statistics/overview', { token: inspector })), true);

  const changed = await call('/admin/teachers/insp-2', { method: 'PUT', token: admin, body: { role: 'teacher' } });
  assert.equal(changed.status, 200, changed.text);
  const after = await call('/statistics/overview', { token: inspector });
  assert.equal(after.status, 401, 'the session of the changed account ended');
  assert.equal(hit(after), false);
  forgetTokens();
  const renewed = await call('/statistics/overview', { token: await login('inspektor2') });
  assert.equal(renewed.status, 403, 'a former inspector is a teacher now');
  assert.equal(hit(renewed), false);
});

test('a change of assigned courses recomputes the inspector\'s reports', async () => {
  const admin = await login('admin');
  const inspector = await login('inspektor2');
  const before = await call('/students/search', { token: inspector });
  assert.ok(before.json.students.every((student) => Number(student.course) === 2));
  assert.equal(hit(await call('/students/search', { token: inspector })), true);

  const changed = await call('/admin/teachers/insp-2', { method: 'PUT', token: admin, body: { assignedCourses: [{ course: 3, team: 0 }] } });
  assert.equal(changed.status, 200, changed.text);
  assert.equal((await call('/students/search', { token: inspector })).status, 401, 'the old session ended');
  forgetTokens();
  const after = await call('/students/search', { token: await login('inspektor2') });
  assert.equal(hit(after), false);
  assert.ok(after.json.students.length > 0 && after.json.students.every((student) => Number(student.course) === 3), 'now course 3 only');
});

test('a signed-out or replaced session is refused before the cache is asked', async () => {
  const inspector = await login('inspektor2');
  assert.equal((await call('/statistics/overview', { token: inspector })).status, 200);
  assert.equal(hit(await call('/statistics/overview', { token: inspector })), true);
  assert.equal((await call('/auth/logout', { method: 'POST', token: inspector })).status, 204);
  assert.equal((await call('/statistics/overview', { token: inspector })).status, 401, 'revoked token, no remembered answer');

  const admin = await login('admin');
  const other = await login('inspektor3');
  assert.equal((await call('/statistics/overview', { token: other })).status, 200);
  const reset = await call('/admin/teachers/insp-3', { method: 'PUT', token: admin, body: { password: 'NovaParol-2026x' } });
  assert.equal(reset.status, 200, reset.text);
  assert.equal((await call('/statistics/overview', { token: other })).status, 401, 'a changed password ends the old session');
});

test('a saved lesson and a new grade drop the remembered reports', async () => {
  const admin = await login('admin');
  const rauf = await login('raliyev');
  const before = await call('/statistics/teacher-activity?records=0', { token: admin });
  assert.equal(hit(await call('/statistics/teacher-activity?records=0', { token: admin })), true);

  const saved = await call('/journal/lesson', {
    method: 'POST', token: rauf,
    body: { subject: 'Cinayət hüququ', date: '2026-10-06', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }] },
  });
  assert.equal(saved.status, 200, saved.text);
  const after = await call('/statistics/teacher-activity?records=0', { token: admin });
  assert.equal(hit(after), false, 'recomputed after the journal changed');
  assert.notEqual(ids(after), ids(before));
});

test('the records of a report are remembered per user as well', async () => {
  const admin = await login('admin');
  const inspector = await login('inspektor2');
  const query = '/statistics/teacher-activity/records?view=lessons&size=all';
  const mine = await call(query, { token: admin });
  const theirs = await call(query, { token: inspector });
  assert.equal(mine.status, 200);
  assert.equal(theirs.status, 200);
  assert.ok(theirs.json.total <= mine.json.total);
  assert.ok(theirs.json.rows.every((row) => Number(row.course) === 2), 'an inspector reads only the lessons of the course');
});

test('at the end of a pair a manager\'s report waits out a minute of journal saves, but not their own change or a new course', async () => {
  process.env.REPORT_SETTLE_SECONDS = '60';
  try {
    const admin = await login('admin');
    const inspector = await login('inspektor2');
    const rauf = await login('raliyev');
    const before = await call('/statistics/teacher-activity?records=0', { token: admin });
    await call('/statistics/overview', { token: inspector });
    const saved = await call('/journal/lesson', {
      method: 'POST', token: rauf,
      body: { subject: 'Cinayət hüququ', date: '2026-10-06', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }] },
    });
    assert.equal(saved.status, 200, saved.text);
    // A teacher's save: the leader's report of a moment ago stands.
    const settled = await call('/statistics/teacher-activity?records=0', { token: admin });
    assert.equal(settled.headers.get('x-report-cache'), 'settled');
    assert.equal(ids(settled), ids(before));
    // The leader's own change: worked out again for them.
    assert.equal((await call('/admin/teachers/t-elvin', { method: 'PUT', token: admin, body: { phone: '+994 12 555 00 00' } })).status, 200);
    const own = await call('/statistics/teacher-activity?records=0', { token: admin });
    assert.notEqual(own.headers.get('x-report-cache'), 'settled');
    assert.notEqual(ids(own), ids(before));
    // Another course for the inspector is no journal change: never an old answer for it.
    assert.equal((await call('/admin/teachers/insp-2', { method: 'PUT', token: admin, body: { assignedCourses: [{ course: 3, team: 0 }] } })).status, 200);
    forgetTokens();
    const moved = await call('/statistics/overview', { token: await login('inspektor2') });
    assert.notEqual(moved.headers.get('x-report-cache'), 'settled');
  } finally {
    process.env.REPORT_SETTLE_SECONDS = '0';
  }
});

test('the kept per-cadet index takes a saved lesson at once: the new grade counts for admission', async () => {
  const admin = await login('admin');
  const rauf = await login('raliyev');
  const query = `/exams/scoreboard?course=2&team=1&subject=${encodeURIComponent('Cinayət hüququ')}`;
  const cadet = (response) => response.json.rows.find((row) => Number(row.studentId) === 1);
  const before = cadet(await call(query, { token: admin }));
  const saved = await call('/journal/lesson', {
    method: 'POST', token: rauf,
    body: { subject: 'Cinayət hüququ', date: '2026-10-06', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 10 }] },
  });
  assert.equal(saved.status, 200, saved.text);
  const after = cadet(await call(query, { token: admin }));
  assert.equal(after.gradeCount, before.gradeCount + 1, 'the index was brought up to date, not left behind');
});
