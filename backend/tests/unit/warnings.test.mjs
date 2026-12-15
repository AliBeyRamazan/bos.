import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, seedState, startApp, stopApp } from './helpers.mjs';

const { unfilledLessons } = await import('../../dist/services/alerts.js');
const { getViewerAccess } = await import('../../dist/security/accessControl.js');

// Early warnings about unfilled lessons, and the notices about rejected hand-overs.
const SUBJECT = 'Cinayət hüququ';
const DAY = '2026-10-08';
const TODAY = '2026-10-11';

// Rauf has a lecture and a seminar of the subject for platoon 1 on 08.10; Elvin has an unfilled
// 3/1 lesson on 06.10 next to the co-taught 2/1 lesson of the seed.
function state() {
  const seeded = seedState();
  seeded.schedule.push(
    { id: 'lec-8', course: 2, team: 1, date: DAY, startTime: '09:00', endTime: '', subject: SUBJECT, teacher: 'Rauf Əliyev', topic: '', room: '', lessonKind: 'lecture' },
    { id: 'sem-8', course: 2, team: 1, date: DAY, startTime: '12:10', endTime: '', subject: SUBJECT, teacher: 'Rauf Əliyev', topic: '', room: '', lessonKind: 'seminar' },
    { id: 'l-8', course: 3, team: 1, date: '2026-10-06', startTime: '09:00', endTime: '', subject: 'Kriminalistika', teacher: 'Elvin Məmmədov', topic: '', room: '' },
  );
  return seeded;
}

beforeEach(async () => {
  await startApp(state());
});

after(stopApp);

const unfilled = (teacherId, today = TODAY) => unfilledLessons(db(), getViewerAccess(db(), teacherId), today).lessons.map((lesson) => lesson.id);
const record = (fields) => ({ studentId: 1, subject: SUBJECT, date: DAY, courseId: '2', teamId: '1', ...fields });

test('a lesson is filled only by records of its own kind; free work fills nothing', async () => {
  assert.ok(unfilled('t-rauf').includes('lec-8') && unfilled('t-rauf').includes('sem-8'));

  db().grades.push(record({ id: 'fw', grade: 5, note: { entryType: 'free-work', totalScore: 5, answers: [1, 1, 1, 1, 1, 0, 0, 0, 0, 0] } }));
  assert.ok(unfilled('t-rauf').includes('lec-8') && unfilled('t-rauf').includes('sem-8'), 'free work fills nothing');

  db().attendance.push(record({ id: 'la', status: 'qayıb', lessonType: 'Mühazirə' }));
  assert.ok(!unfilled('t-rauf').includes('lec-8'), 'lecture attendance fills the lecture');
  assert.ok(unfilled('t-rauf').includes('sem-8'), 'and not the seminar of that day');

  db().grades.push(record({ id: 'sg', grade: 7, note: { entryType: 'regular', lessonType: 'Seminar' } }));
  assert.ok(!unfilled('t-rauf').includes('sem-8'));

  // The other way round: graded attendance does not fill the lecture.
  db().attendance = db().attendance.filter((item) => item.id !== 'la');
  db().attendance.push(record({ id: 'sa', status: 'iştirak edir', lessonType: 'Seminar' }));
  assert.ok(unfilled('t-rauf').includes('lec-8'));
  assert.ok(!unfilled('t-rauf').includes('sem-8'));

  // Over the API the warning tells the kind of the lesson.
  const alerts = await call('/alerts', { token: await login('raliyev') });
  assert.equal(alerts.status, 200, alerts.text);
  const lecture = alerts.json.unfilled.lessons.find((lesson) => lesson.id === 'lec-8');
  assert.ok(lecture);
  assert.equal(lecture.lessonKind, 'lecture');
});

test('a teacher limited to some courses by the admin is warned only about lessons they can open', async () => {
  db().teachers['t-elvin'].assignedCourses = [{ course: 3, team: 0 }];
  assert.ok(unfilled('t-elvin').includes('l-8'));
  assert.ok(!unfilled('t-elvin').includes('l-5'), 'the co-taught 2/1 lesson is outside his courses');
  const elvin = await login('emammadov');
  assert.deepEqual((await call('/schedule', { token: elvin })).json.map((lesson) => lesson.id).sort(), ['l-6', 'l-8']);

  // Without limits the co-taught lesson is his to fill, and he is warned about it.
  db().teachers['t-elvin'].assignedCourses = [];
  assert.ok(unfilled('t-elvin').includes('l-5'));
});

test('a rejected hand-over is announced to the requester, the substitute and the course\'s managers only', async (t) => {
  // A hand-over is for a lesson of today or later: the academy's clock reads 05.10.2026 10:00 (Baku).
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-05T06:00:00Z') });
  const rauf = await login('raliyev');
  const created = await call('/requests', {
    method: 'POST', token: rauf,
    body: {
      teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: '2026-10-05', lessonId: 'l-1',
      message: 'Ezamiyyət səbəbindən dərsin təhvili', requestType: 'replacement-teacher', targetTeacherId: 't-rauf-e', targetTeacherName: 'Rauf Eliyev',
    },
  });
  assert.equal(created.status, 201, created.text);
  const rejected = await call(`/requests/${created.json.id}`, { method: 'PUT', token: await login('inspektor2'), body: { status: 'Reddedildi' } });
  assert.equal(rejected.status, 200, rejected.text);

  const notices = async (user) => (await call('/alerts', { token: await login(user) })).json.importantNotifications;
  // The substitute and the inspector also had the notice of the hand-over itself.
  assert.equal((await notices('raliyev')).length, 1, 'the requester');
  assert.deepEqual((await notices('reliyev')).map((item) => item.id), [`replacement-rejected-${created.json.id}`, `replacement-filed-${created.json.id}`], 'the substitute');
  assert.equal((await notices('inspektor2')).length, 2, 'the inspector of the course');
  assert.equal((await notices('emammadov')).length, 0, 'an unrelated teacher');
  assert.equal((await notices('inspektor3')).length, 0, 'the inspector of another course');

  const [notice] = await notices('raliyev');
  assert.match(notice.message, /Taqım 1/);
  assert.match(notice.message, /05\.10\.2026/);
  assert.doesNotMatch(notice.message, /Taqim|2026-10-05/);
  // A notice written for everyone before the audiences existed still reaches everyone.
  db().notifications.push({ id: 'legacy', audience: 'all', kind: 'urgent', createdAt: new Date().toISOString(), title: 'Elan', message: 'Hamıya' });
  assert.equal((await notices('emammadov')).length, 1);
});

test('the leadership overview counts a lesson of today as filled only by records of its kind', async () => {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  db().schedule.push(
    { id: 'today-lec', course: 2, team: 1, date: today, startTime: '09:00', subject: SUBJECT, teacher: 'Rauf Əliyev', lessonKind: 'lecture' },
    { id: 'today-sem', course: 2, team: 1, date: today, startTime: '12:10', subject: SUBJECT, teacher: 'Rauf Əliyev', lessonKind: 'seminar' },
  );
  db().attendance.push(record({ id: 'today-la', date: today, status: 'iştirak edir', lessonType: 'Mühazirə' }));
  const overview = await call('/statistics/overview', { token: await login('admin') });
  assert.equal(overview.status, 200, overview.text);
  assert.deepEqual(Object.fromEntries(overview.json.todayLessons.map((lesson) => [lesson.id, lesson.filled])), { 'today-lec': true, 'today-sem': false });
});
