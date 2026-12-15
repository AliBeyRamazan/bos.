import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { G, call, db, gradeKey, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

test('concurrent teacher creation cannot give two accounts the same full name', async () => {
  const token = await login('admin');
  const responses = await Promise.all(['AZ99101', 'AZ99102'].map((username) => call('/admin/teachers', {
    method: 'POST', token,
    body: { username, password: 'Sınaq-2026', name: 'Namiq', surname: 'Sınaqlı', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası' },
  })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 400]);
  assert.equal(Object.values(db().teachers).filter((teacher) => teacher.name === 'Namiq' && teacher.surname === 'Sınaqlı').length, 1);
});

test('concurrent password and name updates cannot merge two teachers lesson access', async () => {
  const token = await login('admin');
  const responses = await Promise.all(['t-rauf', 't-elvin'].map((id) => call(`/admin/teachers/${id}`, {
    method: 'PUT', token,
    body: { password: 'Yeni-Sınaq-2026', name: 'Namiq', surname: 'Sınaqlı' },
  })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 400]);
  assert.equal(Object.values(db().teachers).filter((teacher) => teacher.name === 'Namiq' && teacher.surname === 'Sınaqlı').length, 1);
});

test('a lesson belongs to a teacher only by the exact full name, in either order', async () => {
  const rauf = await login('raliyev');
  const lessons = (await call('/schedule', { token: rauf })).json;
  // "Rauf Əliyev", "dos. Əliyev Rauf" and the co-taught "Elvin Məmmədov / Rauf Əliyev"; never
  // "Əliyev R." (initial only), "Rauf Eliyev" (e instead of ə) or "Rauf Əliyeva" (other surname).
  assert.deepEqual(lessons.map((item) => item.id).sort(), ['l-1', 'l-2', 'l-5']);

  const raufE = await login('reliyev');
  assert.deepEqual((await call('/schedule', { token: raufE })).json.map((item) => item.id), ['l-4']);

  const elvin = await login('emammadov');
  assert.deepEqual((await call('/schedule', { token: elvin })).json.map((item) => item.id).sort(), ['l-5', 'l-6']);
});

test('a teacher sees only the grades of their own lessons and teams', async () => {
  const rauf = await login('raliyev');
  const grades = (await call('/grades', { token: rauf })).json;
  // g-1: his lesson. g-old: an older grade he entered himself (the cadet has moved on to course 3).
  assert.deepEqual(grades.map((item) => gradeKey(item.id)).sort(), ['g-1', 'g-old']);

  const raufE = await login('reliyev');
  assert.deepEqual((await call('/grades', { token: raufE })).json.map((item) => gradeKey(item.id)), ['g-2']);

  // Cadets: only the teams of his lessons.
  const students = (await call('/students', { token: rauf })).json;
  assert.deepEqual(students.map((item) => item.id).sort(), [1, 2]);
});

test('a teacher may grade only their own lesson: right team, subject and date', async () => {
  const rauf = await login('raliyev');
  const ok = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 2, grade: 9, subject: 'Cinayət hüququ', date: '2026-10-05' } });
  assert.equal(ok.status, 201, ok.text);
  assert.equal(ok.json.courseId, '2');

  const otherTeam = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 3, grade: 9, subject: 'Cinayət hüququ', date: '2026-10-05' } });
  assert.equal(otherTeam.status, 403, 'team 2 has "Əliyev R." and "Rauf Eliyev", not him');

  const noLessonThatDay = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 2, grade: 9, subject: 'Cinayət hüququ', date: '2026-10-09' } });
  assert.equal(noLessonThatDay.status, 403);

  const coTaught = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 1, grade: 7, subject: 'Kriminalistika', date: '2026-10-05' } });
  assert.equal(coTaught.status, 201, 'co-taught lesson counts for both teachers');
});

test('a teacher cannot change another teacher\'s grade or an approved one', async () => {
  const elvin = await login('emammadov');
  // l-5 is co-taught: Elvin may see the lesson but g-1 was entered by Rauf.
  const foreign = await call(`/grades/${G['g-1']}`, { method: 'PUT', token: elvin, body: { grade: 2 } });
  assert.equal(foreign.status, 403);

  const rauf = await login('raliyev');
  const locked = new Date().toISOString();
  db().grades.find((item) => item.id === G['g-1']).lockedAt = locked;
  const change = await call(`/grades/${G['g-1']}`, { method: 'PUT', token: rauf, body: { grade: 5 } });
  assert.equal(change.status, 423);
});

test('an empty subject list gives a teacher no extra subjects', async () => {
  const admin = await login('admin');
  const cleared = await call('/admin/teachers/t-rauf', { method: 'PUT', token: admin, body: { assignedSubjectIds: [] } });
  assert.equal(cleared.status, 200, cleared.text);
  const rauf = await login('raliyev');
  // Still only the schedule decides: no access to subjects he does not teach.
  const grade = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 3, grade: 9, subject: 'Kriminalistika', date: '2026-10-05' } });
  assert.equal(grade.status, 403);
});

test('two teacher accounts with the same full name are refused', async () => {
  const admin = await login('admin');
  const duplicate = await call('/admin/teachers', {
    method: 'POST',
    token: admin,
    body: { username: 'rauf2', password: 'Qırmızı-Alma-2026', name: 'rauf', surname: 'əliyev', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası' },
  });
  assert.equal(duplicate.status, 400);
  assert.match(duplicate.json.error.message, /ad və soyad/);

  // A different letter is a different person.
  const other = await call('/admin/teachers', {
    method: 'POST',
    token: admin,
    body: { username: 'rauf3', password: 'Qırmızı-Alma-2026', name: 'Rauf', surname: 'Əliyevə', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası' },
  });
  assert.equal(other.status, 201, other.text);
});

test('renaming a teacher keeps their lessons', async () => {
  const admin = await login('admin');
  const renamed = await call('/admin/teachers/t-rauf', { method: 'PUT', token: admin, body: { surname: 'Əliyevli' } });
  assert.equal(renamed.status, 200, renamed.text);
  const texts = Object.fromEntries(db().schedule.map((item) => [item.id, item.teacher]));
  assert.equal(texts['l-1'], 'Rauf Əliyevli');
  assert.equal(texts['l-2'], 'dos. Əliyevli Rauf');
  assert.equal(texts['l-5'], 'Elvin Məmmədov / Rauf Əliyevli');
  assert.equal(texts['l-3'], 'Əliyev R.', 'other names untouched');
  assert.equal(texts['l-7'], 'Rauf Əliyeva', 'other surname untouched');

  const rauf = await login('raliyev');
  assert.deepEqual((await call('/schedule', { token: rauf })).json.map((item) => item.id).sort(), ['l-1', 'l-2', 'l-5']);
});

test('approving a replacement hands over only the requester in a co-taught lesson', async (t) => {
  // A hand-over is for a lesson of today or later: the academy's clock reads 05.10.2026 10:00 (Baku).
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-05T06:00:00Z') });
  const rauf = await login('raliyev');
  const created = await call('/requests', {
    method: 'POST',
    token: rauf,
    body: {
      teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Kriminalistika', date: '2026-10-05', lessonId: 'l-5',
      message: 'Ezamiyyət səbəbindən dərsin təhvili', requestType: 'replacement-teacher', targetTeacherUsername: 'reliyev', targetTeacherName: 'Rauf Eliyev',
    },
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.teacherName, 'Rauf Əliyev');
  // The substitute takes the lesson at once, before anyone approves: the lesson cannot wait.
  assert.equal(created.json.reassignedLessonCount, 1);
  const handedOver = 'Elvin Məmmədov / Rauf Eliyev (Rauf Əliyev əvəzinə)';
  assert.equal(db().schedule.find((item) => item.id === 'l-5').teacher, handedOver);
  const substitute = await login('reliyev');
  assert.ok((await call('/schedule', { token: substitute })).json.some((item) => item.id === 'l-5'));
  // The lesson is the substitute's now: it leaves the requester's schedule and warnings.
  assert.ok(!(await call('/schedule', { token: rauf })).json.some((item) => item.id === 'l-5'));

  const admin = await login('admin');
  const approved = await call(`/requests/${created.json.id}`, { method: 'PUT', token: admin, body: { status: 'Tesdiqlendi' } });
  assert.equal(approved.status, 200, approved.text);
  assert.equal(approved.json.reassignedLessonCount, 1);
  // The co-teacher stays as he was; only the requester's part carries the substitute.
  assert.equal(db().schedule.find((item) => item.id === 'l-5').teacher, handedOver);
});

test('rejecting a replacement gives the lesson back to the scheduled teacher', async (t) => {
  // A hand-over is for a lesson of today or later: the academy's clock reads 05.10.2026 10:00 (Baku).
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-05T06:00:00Z') });
  const rauf = await login('raliyev');
  const created = await call('/requests', {
    method: 'POST',
    token: rauf,
    body: {
      teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Cinayət hüququ', date: '2026-10-05', lessonId: 'l-1',
      message: 'Ezamiyyət səbəbindən dərsin təhvili', requestType: 'replacement-teacher', targetTeacherUsername: 'reliyev', targetTeacherName: 'Rauf Eliyev',
    },
  });
  assert.equal(created.status, 201, created.text);
  const rejected = await call(`/requests/${created.json.id}`, { method: 'PUT', token: await login('inspektor2'), body: { status: 'Reddedildi' } });
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal(db().schedule.find((item) => item.id === 'l-1').teacher, 'Rauf Əliyev');
});
