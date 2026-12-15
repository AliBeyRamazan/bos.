import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const activity = async (token, query = '') => {
  const response = await call(`/statistics/teacher-activity${query}`, { token });
  assert.equal(response.status, 200, response.text);
  return response.json;
};

test('each teacher\'s journals, grades and kafedra are summed up', async () => {
  const admin = await login('admin');
  const data = await activity(admin);
  const rauf = data.teacherSummary.find((row) => row.username === 'raliyev');
  // l-1, l-2 and the co-taught l-5 were held; only l-1 has a grade of its day.
  assert.equal(rauf.lessonCount, 3);
  assert.deepEqual([rauf.heldLessons, rauf.filledLessons], [3, 1]);
  assert.equal(rauf.kafedra, 'Cinayət hüququ kafedrası');
  // g-1 (8) and g-old (7), both in the 2nd course, where g-2 (6) makes the course's average 7.
  assert.deepEqual([rauf.lessonGradeCount, rauf.gradeAverage, rauf.courseAverage], [2, 7.5, 7]);
  assert.equal(rauf.gradeDistribution.length, 11);
  assert.deepEqual([rauf.gradeDistribution[7], rauf.gradeDistribution[8]], [1, 1]);

  const elvin = data.teacherSummary.find((row) => row.username === 'emammadov');
  assert.deepEqual([elvin.heldLessons, elvin.filledLessons, elvin.gradeAverage, elvin.courseAverage], [2, 1, 9, 9]);

  // The lessons say which journal is written.
  const lesson = (subject, team, date) => data.lessonActivities.find((row) => row.subject === subject && Number(row.team) === team && row.date === date);
  assert.equal(lesson('Cinayət hüququ', 1, '2026-10-05').filled, true);
  assert.equal(lesson('Cinayət hüququ', 1, '2026-10-06').filled, false);

  // The kafedras add their teachers up; a name without an account has none.
  const kafedra = data.kafedraSummary.find((row) => row.kafedra === 'Cinayət hüququ kafedrası');
  const members = data.teacherSummary.filter((row) => row.kafedra === 'Cinayət hüququ kafedrası');
  assert.equal(kafedra.teachers, members.length);
  assert.equal(kafedra.heldLessons, members.reduce((sum, row) => sum + row.heldLessons, 0));
  assert.ok(data.kafedraSummary.some((row) => row.kafedra === 'Kafedra göstərilməyib'), 'Rauf Əliyeva has no account');
});

test('a teacher\'s load counts this week and the semester whatever the filters', async () => {
  const admin = await login('admin');
  const { week } = await activity(admin);
  // A lecture read to two platoons at once: one lesson of the load, both platoons.
  for (const team of [1, 2]) {
    db().schedule.push({ id: `l-week-${team}`, course: 2, team, date: week.startDate, startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', topic: '', room: '101', lessonKind: 'lecture' });
  }
  const data = await activity(admin, '?dateFrom=2026-10-05&dateTo=2026-10-05');
  const rauf = data.teacherSummary.find((row) => row.username === 'raliyev');
  assert.equal(rauf.load.week, 1);
  assert.ok(rauf.load.semester >= 1 && rauf.load.semesterHeld <= rauf.load.semester);
  assert.ok(rauf.load.platoons.includes('2/1') && rauf.load.platoons.includes('2/2'));
});

test('the summary comes without its records, which are read a page at a time', async () => {
  const admin = await login('admin');
  const full = await activity(admin);
  const summary = await activity(admin, '?records=0');
  assert.equal(summary.lessonActivities, undefined);
  assert.equal(summary.gradingActivities, undefined);
  const held = full.lessonActivities.filter((row) => row.filled !== null);
  assert.deepEqual(summary.totals, { heldLessons: held.length, filledLessons: held.filter((row) => row.filled).length, gradings: full.gradingActivities.length, handovers: full.handoverRequests.length });

  const records = async (query) => {
    const response = await call(`/statistics/teacher-activity/records?${query}`, { token: admin });
    assert.equal(response.status, 200, response.text);
    return response.json;
  };
  // One teacher's lessons, by the account.
  const rauf = await records('view=lessons&person=Rauf%20%C6%8Fliyev&personUsername=raliyev&size=all');
  assert.equal(rauf.total, 3);
  assert.equal(rauf.counts.lessons, 3);
  assert.ok(rauf.rows.every((row) => row.teacherUsernames.includes('raliyev')));
  // Pages, the search and the sort.
  const first = await records('view=grades&size=1&page=1&sort=grade&dir=desc');
  assert.equal(first.total, full.gradingActivities.length);
  assert.equal(first.rows.length, 1);
  assert.equal(Number(first.rows[0].grade), Math.max(...full.gradingActivities.map((row) => Number(row.grade))));
  const second = await records('view=grades&size=1&page=2&sort=grade&dir=desc');
  assert.equal(second.page, 2);
  const searched = await records('view=lessons&q=yaz%C4%B1lmay%C4%B1b');
  assert.ok(searched.total > 0 && searched.rows.every((row) => row.filled === false));
  assert.equal((await call('/statistics/teacher-activity/records?view=all', { token: admin })).status, 400);
  assert.equal((await call('/statistics/teacher-activity/records', { token: await login('raliyev') })).status, 403);
});
