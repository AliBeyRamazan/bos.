import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

test('the leadership overview gives this semester per course, scoped to the viewer', async () => {
  const day = today();
  db().grades.push(
    { id: 'o-1', studentId: 1, grade: 6, subject: 'Cinayət hüququ', date: day, courseId: '2', teamId: '1' },
    { id: 'o-2', studentId: 2, grade: 10, subject: 'Cinayət hüququ', date: day, courseId: '2', teamId: '1' },
  );
  db().attendance.push(
    { id: 'p-1', studentId: 1, status: 'iştirak edir', subject: 'Cinayət hüququ', date: day, courseId: '2', teamId: '1' },
    { id: 'p-2', studentId: 2, status: 'qayıb', subject: 'Cinayət hüququ', date: day, courseId: '2', teamId: '1' },
  );
  db().schedule.push(
    { id: 'today-1', course: 2, team: 1, date: day, startTime: '09:00', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev' },
    { id: 'today-2', course: 3, team: 1, date: day, startTime: '10:30', subject: 'Kriminalistika', teacher: 'Elvin Məmmədov' },
  );

  const admin = await call('/statistics/overview', { token: await login('admin') });
  assert.equal(admin.status, 200, admin.text);
  assert.equal(admin.json.totals.students, 4);
  assert.equal(admin.json.totals.lessonsToday, 2);
  assert.deepEqual(admin.json.todayLessons.map((lesson) => [lesson.id, lesson.filled]), [['today-1', true], ['today-2', false]]);
  const second = admin.json.courses.find((row) => row.course === 2);
  assert.equal(second.students, 3);
  assert.equal(second.teams, 2);
  assert.equal(second.attendanceRate, 50);
  // The 100-point score: pre-exam points so far (no semester exam yet), between 0 and 100.
  assert.ok(second.averageScore >= 0 && second.averageScore <= 100, String(second.averageScore));
  assert.ok(admin.json.totals.averageScore >= 0);
  // Per platoon too, with last week's value for the comparison.
  const platoon = admin.json.teams.find((row) => row.course === 2 && row.team === 1);
  assert.equal(platoon.students, 2);
  assert.equal(platoon.attendanceRate, 50);
  assert.equal(platoon.attendanceRateWeekAgo, null);
  assert.ok('averageScoreWeekAgo' in platoon);
  // The last teaching week on its own: today's records are all of it here.
  assert.equal(platoon.attendanceRateLastWeek, 50);
  // The semester the screens name: the timetable's lessons of this half-year.
  assert.equal(admin.json.semester.startDate <= day && admin.json.semester.endDate >= day, true, JSON.stringify(admin.json.semester));
  assert.equal(admin.json.semester.fromSchedule, true);

  const inspector = await call('/statistics/overview', { token: await login('inspektor2') });
  assert.equal(inspector.status, 200, inspector.text);
  assert.deepEqual(inspector.json.courses.map((row) => row.course), [2]);
  assert.equal(inspector.json.totals.lessonsToday, 1);

  assert.equal((await call('/statistics/overview', { token: await login('raliyev') })).status, 403);
});

test('a platoon opens into its cadets; absences and the weekly trend come with the overview', async () => {
  const day = today();
  db().attendance.push(
    { id: 'z-1', studentId: 1, status: 'qayıb', subject: 'Cinayət hüququ', date: day, courseId: '2', teamId: '1' },
    { id: 'z-2', studentId: 2, status: 'iştirak edir', subject: 'Cinayət hüququ', date: day, courseId: '2', teamId: '1' },
  );
  const admin = await login('admin');
  const overview = (await call('/statistics/overview', { token: admin })).json;
  assert.equal(overview.absences.date, day);
  assert.equal(overview.absences.isToday, true);
  assert.equal(overview.absences.cadets, 1);
  assert.deepEqual(overview.absences.byStatus, { qayıb: 1 });
  assert.equal(overview.absences.list[0].studentName, 'Rzayev Tural');
  assert.ok(Array.isArray(overview.courses[0].trend));

  const platoon = await call('/statistics/overview/platoon?course=2&team=1', { token: admin });
  assert.equal(platoon.status, 200, platoon.text);
  assert.deepEqual(platoon.json.students.map((row) => row.studentNumber).sort(), ['AZ20001', 'AZ20002']);
  assert.equal(platoon.json.students.find((row) => row.studentId === 1).attendanceRate, 0);

  // An inspector of another course does not get this platoon.
  assert.equal((await call('/statistics/overview/platoon?course=2&team=1', { token: await login('inspektor3') })).status, 404);
});
