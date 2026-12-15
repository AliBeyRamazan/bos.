import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { call, db, forgetTokens, login, seedState, startApp, stopApp } from './helpers.mjs';

// Əvəzedici müəllim: handing a lesson to a colleague of the kafedra.
const SUBJECT = 'Cinayət hüququ';
const LECTURE_DAY = '2026-10-08';
const LOCK = `${LECTURE_DAY}T10:00:00.000Z`;

// Rauf reads a lecture to platoons 1-3 of course 2 (one joint lecture), a second lecture to platoon 1
// later that morning, and holds platoon 1's seminar in the afternoon.
function state() {
  const seeded = seedState();
  const row = (id, team, kind, startTime) => ({
    id, course: 2, team, date: LECTURE_DAY, startTime, endTime: '', subject: SUBJECT, teacher: 'Rauf Əliyev', topic: '', room: 'Akt zalı', lessonKind: kind,
  });
  seeded.schedule.push(row('lec-1', 1, 'lecture', '09:00'), row('lec-2', 2, 'lecture', '09:00'), row('lec-3', 3, 'lecture', '09:00'));
  seeded.schedule.push(row('lec-late', 1, 'lecture', '10:30'), row('sem-8', 1, 'seminar', '12:10'));
  // A colleague of another kafedra: not a possible substitute.
  seeded.teachers['t-other'] = { ...seeded.teachers['t-elvin'], id: 't-other', username: 'okafedra', name: 'Orxan', surname: 'Kafedrasız', kafedra: 'Kriminalistika kafedrası' };
  return seeded;
}

// A hand-over is for a lesson of today or later: the academy's clock reads 05.10.2026 10:00 (Baku).
beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-05T06:00:00Z') });
  await startApp(state());
});

afterEach(() => mock.timers.reset());

// Moves the academy's clock to 10:00 (Baku) of a day; sessions are signed in again.
const clock = (day) => {
  mock.timers.setTime(Date.parse(`${day}T06:00:00Z`));
  forgetTokens();
};

after(stopApp);

const handOver = (overrides = {}) => ({
  teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: LECTURE_DAY,
  message: 'Ezamiyyət səbəbindən dərsin təhvili', requestType: 'replacement-teacher', targetTeacherUsername: 'reliyev', targetTeacherName: 'Rauf Eliyev',
  ...overrides,
});
const file = (token, body) => call('/requests', { method: 'POST', token, body });
const teacherOf = (id) => db().schedule.find((lesson) => lesson.id === id).teacher;
const HANDED = 'Rauf Eliyev (Rauf Əliyev əvəzinə)';

test('handing over a lecture hands over every platoon of the joint lecture; a rejection gives them all back', async () => {
  const rauf = await login('raliyev');
  const created = await file(rauf, handOver({ lessonId: 'lec-1' }));
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.reassignedLessonCount, 3);
  for (const id of ['lec-1', 'lec-2', 'lec-3']) assert.equal(teacherOf(id), HANDED, id);
  // The other lecture and the seminar of that day are not part of it.
  assert.equal(teacherOf('lec-late'), 'Rauf Əliyev');
  assert.equal(teacherOf('sem-8'), 'Rauf Əliyev');

  const rejected = await call(`/requests/${created.json.id}`, { method: 'PUT', token: await login('inspektor2'), body: { status: 'Reddedildi' } });
  assert.equal(rejected.status, 200, rejected.text);
  for (const id of ['lec-1', 'lec-2', 'lec-3']) assert.equal(teacherOf(id), 'Rauf Əliyev', id);
});

test('once the substitute recorded a handed-over lesson, it can be neither rejected nor withdrawn', async () => {
  const rauf = await login('raliyev');
  const created = await file(rauf, handOver({ lessonId: 'lec-1' }));
  assert.equal(created.status, 201, created.text);
  // On the day of the lecture the substitute records it for a platoon other than the one the request named.
  clock(LECTURE_DAY);
  const substitute = await login('reliyev');
  const mark = await call('/attendance', { method: 'POST', token: substitute, body: { studentId: 3, status: 'qayıb', subject: SUBJECT, date: LECTURE_DAY, lessonType: 'Mühazirə' } });
  assert.equal(mark.status, 201, mark.text);

  const held = 'Əvəzedici müəllim bu dərsin jurnalına artıq qeyd yazıb: dərs keçirilib, onu geri qaytarmaq olmaz.';
  const rejected = await call(`/requests/${created.json.id}`, { method: 'PUT', token: await login('inspektor2'), body: { status: 'Reddedildi' } });
  assert.equal(rejected.status, 409, rejected.text);
  assert.equal(rejected.json.error.message, held);
  const withdrawn = await call(`/requests/${created.json.id}`, { method: 'DELETE', token: await login('raliyev') });
  assert.equal(withdrawn.status, 409, withdrawn.text);
  assert.equal(withdrawn.json.error.message, held);
  for (const id of ['lec-1', 'lec-2', 'lec-3']) assert.equal(teacherOf(id), HANDED, id);
  assert.equal(db().requests.find((item) => item.id === created.json.id).status, 'Gozlemede');

  // The inspector can still approve it: the lesson was held by the substitute.
  const approved = await call(`/requests/${created.json.id}`, { method: 'PUT', token: await login('inspektor2'), body: { status: 'Tesdiqlendi' } });
  assert.equal(approved.status, 200, approved.text);

  // The requester's own unlocked record (saved before the server locked every save) does not count
  // as the substitute's.
  db().attendance.push({ id: 'draft-1', studentId: 1, status: 'qayıb', subject: SUBJECT, date: LECTURE_DAY, lessonType: 'Seminar', courseId: '2', teamId: '1', createdById: 't-rauf', createdByUsername: 'raliyev' });
  const seminar = await file(await login('raliyev'), handOver({ lessonId: 'sem-8' }));
  assert.equal(seminar.status, 201, seminar.text);
  assert.equal((await call(`/requests/${seminar.json.id}`, { method: 'DELETE', token: await login('raliyev') })).status, 204);
  assert.equal(teacherOf('sem-8'), 'Rauf Əliyev');
});

test('a lesson whose journal is saved stays with the teacher who recorded it', async () => {
  clock(LECTURE_DAY);
  let rauf = await login('raliyev');
  // One platoon of the joint lecture saved: the whole lecture stays.
  const saved = await call('/attendance', {
    method: 'POST', token: rauf,
    body: { studentId: 3, status: 'iştirak edir', subject: SUBJECT, date: LECTURE_DAY, lessonType: 'Mühazirə', submittedAt: LOCK, lockedAt: LOCK },
  });
  assert.equal(saved.status, 201, saved.text);
  const lecture = await file(rauf, handOver({ lessonId: 'lec-1' }));
  assert.equal(lecture.status, 409, lecture.text);
  assert.equal(lecture.json.error.message, 'Bu dərsin jurnalı artıq yadda saxlanılıb, təhvil vermək olmaz.');
  assert.equal(teacherOf('lec-1'), 'Rauf Əliyev');

  // The seminar of that day has no saved marks of its own: it can still be handed over.
  const seminar = await file(rauf, handOver({ lessonId: 'sem-8' }));
  assert.equal(seminar.status, 201, seminar.text);
  assert.equal(seminar.json.reassignedLessonCount, 1);

  // A saved grade blocks a graded lesson; a draft grade (not yet saved) does not.
  clock('2026-10-06');
  rauf = await login('raliyev');
  const grade = await call('/grades', {
    method: 'POST', token: rauf,
    body: { studentId: 1, grade: 8, subject: SUBJECT, date: '2026-10-06', note: { entryType: 'regular', lessonType: 'Seminar', submittedAt: LOCK, lockedAt: LOCK } },
  });
  assert.equal(grade.status, 201, grade.text);
  assert.equal((await file(rauf, handOver({ lessonId: 'l-2', date: '2026-10-06' }))).status, 409);
  // l-1 on 05.10 holds the seeded g-1, which is not locked.
  clock('2026-10-05');
  rauf = await login('raliyev');
  assert.equal((await file(rauf, handOver({ lessonId: 'l-1', date: '2026-10-05' }))).status, 201);
});

test('the substitute is chosen by account id, and teachers see no usernames anywhere in the hand-over', async () => {
  const rauf = await login('raliyev');
  const candidates = await call('/requests/replacement-teachers', { token: rauf });
  assert.equal(candidates.status, 200, candidates.text);
  assert.ok(candidates.json.length > 0);
  assert.ok(candidates.json.every((item) => item.id && item.fullName && !('username' in item)), JSON.stringify(candidates.json));
  const target = candidates.json.find((item) => item.id === 't-rauf-e');
  assert.ok(target, 'the kafedra colleague is offered');

  const created = await file(rauf, handOver({ lessonId: 'l-1', date: '2026-10-05', targetTeacherUsername: undefined, targetTeacherId: target.id }));
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.targetTeacherId, 't-rauf-e');
  assert.ok(!('targetTeacherUsername' in created.json) && !('createdByUsername' in created.json), created.text);
  assert.equal(teacherOf('l-1'), HANDED);
  // Stored with both forms, so older data and the managers' lists keep working.
  const stored = db().requests.find((item) => item.id === created.json.id);
  assert.equal(stored.targetTeacherUsername, 'reliyev');

  const mine = await call('/requests', { token: rauf });
  assert.equal(mine.json.length, 1);
  assert.ok(mine.json.every((item) => !('targetTeacherUsername' in item) && !('createdByUsername' in item)));
  const managed = await call('/requests', { token: await login('inspektor2') });
  assert.equal(managed.json[0].createdByUsername, 'raliyev');
  assert.equal(managed.json[0].targetTeacherUsername, 'reliyev');

  // An unknown id, an admin, an inspector, the requester or a colleague of another kafedra is refused.
  for (const targetTeacherId of ['nobody', 'admin-1', 'insp-2', 't-rauf', 't-other']) {
    const refused = await file(rauf, handOver({ lessonId: 'sem-8', targetTeacherUsername: undefined, targetTeacherId }));
    assert.equal(refused.status, 400, `${targetTeacherId}: ${refused.text}`);
  }
});

test('teachers get schedule, grade and attendance rows without other users\' login IDs', async () => {
  const uploaded = db().schedule.find((item) => item.id === 'l-1');
  uploaded.createdById = 'insp-2';
  uploaded.createdByUsername = 'inspektor2';
  const rauf = await login('raliyev');
  const lessons = (await call('/schedule', { token: rauf })).json;
  assert.ok(lessons.length > 0 && lessons.every((item) => !('createdByUsername' in item)));
  const grades = (await call('/grades', { token: rauf })).json;
  assert.ok(grades.length > 0);
  assert.ok(grades.every((item) => !('createdByUsername' in item) && !('teacher' in item) && item.teacherName), JSON.stringify(grades));
  // Inspectors still see who entered what.
  const forInspector = (await call('/schedule', { token: await login('inspektor2') })).json.find((item) => item.id === 'l-1');
  assert.equal(forInspector.createdByUsername, 'inspektor2');

  // A row saved by a colleague names them, not their login.
  const elvin = await login('emammadov');
  const saved = await call('/attendance', { method: 'POST', token: elvin, body: { studentId: 1, status: 'qayıb', subject: 'Kriminalistika', date: '2026-10-05' } });
  assert.equal(saved.status, 201, saved.text);
  assert.ok(!('teacher' in saved.json) && !('createdByUsername' in saved.json), saved.text);
  assert.equal(saved.json.teacherName, 'Elvin Məmmədov');
  const seen = (await call('/attendance', { token: rauf })).json.find((item) => item.id === saved.json.id);
  assert.ok(seen, 'the co-teacher sees the row');
  assert.ok(!('teacher' in seen) && seen.teacherName === 'Elvin Məmmədov');
});
