import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { csvEscape, exportTablePdf, getAttendanceOverviewStatistics, getGradeOverviewStatistics } from '../../dist/services/statistics.js';
import { semesterFiguresByStudent } from '../../dist/services/overview.js';
import { getViewerAccess } from '../../dist/security/accessControl.js';
beforeEach(() => startApp()); after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, setHeader() {}, send() {} });

test('teacher plans count a joint lecture once, retain its two platoons and show handovers in both directions', async () => {
  db().schedule = [
    { id: 'lecture-1', course: 2, team: 1, date: '2026-10-05', startTime: '09:00', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', lessonKind: 'lecture' },
    { id: 'lecture-2', course: 2, team: 2, date: '2026-10-05', startTime: '09:00', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', lessonKind: 'lecture' },
    { id: 'gave', course: 2, team: 1, date: '2026-10-06', subject: 'Cinayət hüququ', teacher: 'Elvin Məmmədov', replacedTeacher: 'Rauf Əliyev' },
    { id: 'took', course: 2, team: 1, date: '2026-10-07', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', replacedTeacher: 'Elvin Məmmədov' },
  ];
  const reply = await call('/statistics/teacher-plan?teacher=' + encodeURIComponent('Rauf Əliyev'), { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text); assert.equal(reply.json.rows[0].scheduled.lecture, 2); assert.equal(reply.json.rows[0].lectureGroups, 1);
  assert.deepEqual(new Set(reply.json.replacements.map((row) => row.role)), new Set(['gave', 'took']));
});

test('semester cadet figures ignore foreign-course, old and unknown marks, preserving zero attendance', () => {
  const today = new Date().toISOString().slice(0, 10);
  db().attendance = [
    { studentId: 1, status: 'qayıb', date: today, courseId: '2' }, { studentId: 2, status: 'iştirak edir', date: today },
    { studentId: 1, status: 'iştirak edir', date: today, courseId: '1' }, { studentId: 999, status: 'iştirak edir', date: today }, { studentId: 1, status: 'iştirak edir', date: '2020-01-01' },
  ];
  const figures = semesterFiguresByStudent(db(), getViewerAccess(db(), 'admin-1'), db().students);
  assert.equal(figures.get(1).attendanceRate, 0); assert.equal(figures.get(2).attendanceRate, 100);
});

for (const now of ['2026-11-13T10:00:00+04:00', '2026-11-13T00:30:00+04:00']) test(`leadership overview names the next academy day when there are no lessons today: ${now}`, async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  const tomorrow = '2026-11-14';
  db().schedule = [{ ...db().schedule[0], date: tomorrow }];
  const reply = await call('/statistics/overview', { token: await login('admin') });
  assert.equal(reply.status, 200); assert.equal(reply.json.nextLessonDay.date, tomorrow); assert.equal(reply.json.nextLessonDay.lessons, 1);
});

test('lesson overview includes timetable and attendance groups without current cadets', async () => {
  db().schedule.push({ ...db().schedule[0], id: 'orphan-lesson', course: 7, team: 9 });
  db().attendance.push({ id: 'orphan-mark', studentId: 999, subject: 'Başqa fənn', date: '2026-10-05', courseId: '8', teamId: '3', status: 'xəstə' });
  const reply = await call('/statistics/lesson-overview', { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.courseTeamBreakdown.find((row) => row.course === 7).lessonCount, 1);
  assert.equal(reply.json.courseTeamBreakdown.find((row) => row.course === 8).attendanceCount, 1);
});

test('free-work groups sort by course then platoon and students with the same surname sort by name', async () => {
  db().students[1].surname = db().students[0].surname;
  for (const student of db().students) db().grades.push({ id: `free-${student.id}`, studentId: student.id, courseId: String(student.course), teamId: String(student.team), subject: 'Cinayət hüququ', date: '2026-10-05', grade: 5, note: { entryType: 'free-work', totalScore: 5 } });
  const token = await login('admin'); const reply = await call('/statistics/free-work-overview', { token });
  assert.equal(reply.status, 200, reply.text); assert.equal(reply.json.courseTeamSummary.length, 3);
  const csv = await call('/statistics/export/csv', { token }); assert.equal(csv.status, 200);
  assert.ok(csv.text.indexOf('Murad') < csv.text.indexOf('Tural'));
});

test('handover record pages return searchable teacher and substitute details', async () => {
  db().requests.push({ id: 1, requestType: 'replacement-teacher', course: '2-ci kurs', team: '1-ci taqım', subject: 'Cinayət hüququ', date: '2026-10-05', teacherName: 'Rauf Əliyev', targetTeacherName: 'Elvin Məmmədov', message: 'Sınaq', status: 'Gozlemede' });
  const reply = await call('/statistics/teacher-activity/records?view=handovers&size=all', { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text); assert.ok(reply.json.rows.some((row) => row.toTeacher === 'Elvin Məmmədov'));
});

test('table PDF limits and response failures return controlled errors, and CSV encodes structured values', async (context) => {
  assert.equal(csvEscape({ amount: 0 }), '"{""amount"":0}"');
  for (const [body, expected] of [[{}, 400], [{ title: 'Table', columns: ['Name'], rows: Array(5001).fill(['a']) }, 413]]) {
    const res = response(); await exportTablePdf({ body }, res); assert.equal(res.statusCode, expected);
  }
  context.mock.method(console, 'error', () => {});
  const res = response(); res.send = () => { throw new Error('response stream failed'); };
  await exportTablePdf({ body: { title: 'Table', columns: ['Name'], rows: [['A']] } }, res); assert.equal(res.statusCode, 500);
  const tooLong = await call('/statistics/grade-overview?course=2&dateFrom=2020-01-01&dateTo=2026-12-31', { token: await login('admin') });
  assert.equal(tooLong.status, 400);
  for (const handler of [getAttendanceOverviewStatistics, getGradeOverviewStatistics]) {
    const oversized = response(); handler({ teacher: { id: 'admin-1' }, query: { course: '2', dateFrom: '2020-01-01', dateTo: '2026-12-31' } }, oversized);
    assert.equal(oversized.statusCode, 400); assert.match(oversized.body.error, /370/);
  }
});
