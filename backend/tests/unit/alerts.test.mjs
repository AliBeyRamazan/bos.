import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

const { unfilledLessons, riskCadets } = await import('../../dist/services/alerts.js');
const { getViewerAccess } = await import('../../dist/security/accessControl.js');

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const TODAY = '2026-10-11';
const ids = (result) => result.lessons.map((lesson) => lesson.id).sort();

test('a past lesson without any grade or attendance mark is unfilled, scoped by role', () => {
  // Seed: l-1 (2/1 CH 05.10) has g-1, l-4 (2/2 CH 06.10) has g-2, l-6 (3/1 KR 05.10) has g-3.
  const admin = unfilledLessons(db(), getViewerAccess(db(), 'admin-1'), TODAY);
  assert.deepEqual(ids(admin), ['l-2', 'l-3', 'l-5', 'l-7']);

  // Rauf Əliyev: his own lessons only (not "Rauf Eliyev" or "Rauf Əliyeva").
  const teacher = unfilledLessons(db(), getViewerAccess(db(), 't-rauf'), TODAY);
  assert.ok(ids(teacher).includes('l-2'));
  assert.ok(ids(teacher).includes('l-5'));
  assert.ok(!ids(teacher).includes('l-7'));
  assert.ok(!ids(teacher).includes('l-1'));

  // Inspector of course 3 sees none: l-6 was filled.
  assert.deepEqual(ids(unfilledLessons(db(), getViewerAccess(db(), 'insp-3'), TODAY)), []);

  // An attendance mark fills the lesson too; lessons of today do not count yet.
  db().attendance.push({ id: 'a-1', studentId: 1, status: 'iştirak edir', subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '1' });
  assert.ok(!ids(unfilledLessons(db(), getViewerAccess(db(), 'admin-1'), TODAY)).includes('l-2'));
  assert.ok(!ids(unfilledLessons(db(), getViewerAccess(db(), 'admin-1'), '2026-10-07')).includes('l-7'));
});

test('the risk group is about the semester exam: out of reach is high risk, short at their pace is risk', () => {
  // Lessons still ahead: two of Cinayət hüququ and three of Kriminalistika for platoon 1.
  for (const [index, [subject, date]] of [['Cinayət hüququ', '2026-10-12'], ['Cinayət hüququ', '2026-10-13'], ['Kriminalistika', '2026-10-12'], ['Kriminalistika', '2026-10-13'], ['Kriminalistika', '2026-10-14']].entries()) {
    db().schedule.push({ id: `ahead-${index}`, course: 2, team: 1, date, startTime: '10:00', endTime: '11:20', subject, teacher: 'Rauf Əliyev', lessonKind: 'seminar' });
  }
  const grade = (id, studentId, value, team) => ({ id, studentId, grade: value, subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: String(team) });
  db().grades.push(
    // Tural: 8, 9, 9 — admitted.
    grade('r-1', 1, 9, 1), grade('r-2', 1, 9, 1),
    // Murad: 2, 2, 2 — two lessons left could still lift him (all 10s), but at his pace he stays short.
    grade('r-3', 2, 2, 1), grade('r-4', 2, 2, 1), grade('r-5', 2, 2, 1),
  );
  // Orxan has one grade and no lessons left: three grades cannot be reached.
  for (const [index, date] of ['2026-09-10', '2026-09-17', '2026-09-24'].entries()) {
    db().attendance.push({ id: `q-${index}`, studentId: 3, status: 'qayıb', subject: 'Cinayət hüququ', date, courseId: '2', teamId: '2' });
  }
  const risk = riskCadets(db(), getViewerAccess(db(), 'insp-2'), TODAY);
  const byId = new Map(risk.cadets.map((cadet) => [cadet.studentId, cadet]));
  assert.equal(byId.has(1), false, 'admitted');
  assert.equal(byId.get(3).level, 'high');
  assert.equal(byId.get(3).reasons[0], 'Cinayət hüququ: imtahana buraxılmaya imkanı qalmayıb — 1 qiymət, qalan dərs 0 (3 qiymət lazımdır)');
  assert.equal(byId.get(3).absences, 3, 'absences are shown beside it');
  assert.equal(byId.get(2).level, 'medium');
  assert.match(byId.get(2).reasons[0], /^Cinayət hüququ: bu templə [\d.]+ bal \(17 lazımdır\)$/);
  // No grades yet in Kriminalistika with lessons ahead: not a risk.
  assert.ok(byId.get(2).reasons.every((reason) => !reason.startsWith('Kriminalistika')));
  assert.equal(risk.highTotal, 1);
  assert.equal(risk.cadets[0].studentId, 3, 'high risk first');
  // A teacher sees only their own subjects: Elvin's Kriminalistika, where Anar (3rd course) has one
  // grade and no lessons left; not Murad's or Orxan's Cinayət hüququ.
  const elvin = riskCadets(db(), getViewerAccess(db(), 't-elvin'), TODAY);
  assert.deepEqual(elvin.cadets.map((cadet) => cadet.studentId), [4]);
  assert.match(elvin.cadets[0].reasons[0], /^Kriminalistika:/);
});

test('every signed-in role can read its alerts', async () => {
  for (const user of ['admin', 'inspektor2', 'raliyev']) {
    const response = await call('/alerts', { token: await login(user) });
    assert.equal(response.status, 200, response.text);
    assert.ok(Array.isArray(response.json.unfilled.lessons));
    assert.ok(Array.isArray(response.json.risk.cadets));
  }
  assert.equal((await call('/alerts')).status, 401);
});

for (const now of ['2026-11-13T10:00:00+04:00', '2026-11-13T00:30:00+04:00']) test(`the course inspector reminds a teacher once per academy day, never outside the course: ${now}`, async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  const inspector = await login('inspektor2');
  const sent = await call('/alerts/remind', { method: 'POST', token: inspector, body: { lessonIds: ['l-1', 'l-5', 'l-6'] } });
  assert.equal(sent.status, 200, sent.text);
  // l-1 and l-5 name Rauf Əliyev (l-5 Elvin Məmmədov too); l-6 is the 3rd course's.
  assert.equal(sent.json.lessons, 3);
  const notices = (await call('/alerts', { token: await login('raliyev') })).json.importantNotifications;
  const reminder = notices.find((item) => item.title === 'Jurnal xatırlatması');
  assert.ok(reminder, 'the teacher reads it with the journal\'s warnings');
  assert.match(reminder.message, /Əliyeva Nigar: bu dərslərin jurnalı yazılmayıb/);
  assert.match(reminder.message, /2026-10-05/);
  assert.ok(!(await call('/alerts', { token: await login('emammadov') })).json.importantNotifications.some((item) => /2026-10-05 .*Cinayət/.test(item.message)), 'each teacher reads their own lessons');
  const again = await call('/alerts/remind', { method: 'POST', token: inspector, body: { lessonIds: ['l-1'] } });
  assert.deepEqual([again.json.lessons, again.json.alreadySent], [0, 1]);
  const elsewhere = await call('/alerts/remind', { method: 'POST', token: await login('inspektor3'), body: { lessonIds: ['l-2'] } });
  assert.equal(elsewhere.json.lessons, 0, 'the 2nd course is not the 3rd course inspector\'s');
  assert.equal((await call('/alerts/remind', { method: 'POST', token: await login('raliyev'), body: { lessonIds: ['l-2'] } })).status, 403);
});

test('the lessons before the journal\'s first day were written on paper: none of them is unfilled', async () => {
  const { applyAcademySettings } = await import('../../dist/services/academySettings.js');
  const admin = await login('admin');
  const { settings } = (await call('/settings')).json;
  const refused = await call('/admin/settings', { method: 'PUT', token: admin, body: { settings: { ...settings, rules: { ...settings.rules, journalStart: '2026-13-01' } } } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error.message, /Elektron jurnalın başlanğıcı/);

  const saved = await call('/admin/settings', { method: 'PUT', token: admin, body: { settings: { ...settings, rules: { ...settings.rules, journalStart: '2026-10-06' } } } });
  assert.equal(saved.status, 200, saved.text);
  // l-3 and l-5 (05.10) are before it; l-2 (06.10) and l-7 (07.10) are due.
  const due = unfilledLessons(db(), getViewerAccess(db(), 'admin-1'), TODAY);
  assert.deepEqual(ids(due), ['l-2', 'l-7']);
  assert.equal(due.range.startDate, '2026-10-06');
  // The timetable's journal marks: the lessons before it carry none.
  const status = await call('/statistics/lesson-status?dateFrom=2026-10-01&dateTo=2026-10-10', { token: admin });
  assert.equal(status.status, 200, status.text);
  assert.ok(status.json.lessons.length > 0);
  assert.ok(status.json.lessons.every((lesson) => !['l-1', 'l-3', 'l-5', 'l-6'].includes(lesson.id)));
  applyAcademySettings({});
});
