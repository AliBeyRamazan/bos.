import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { G, call, db, login, startApp, stopApp } from './helpers.mjs';

const { REQUESTS_PER_LESSON_LIMIT } = await import('../../dist/services/requests.js');

beforeEach(async () => {
  await startApp();
});

after(stopApp);

// Rauf Əliyev teaches 2/1: Cinayət hüququ on 05.10 and 06.10, Kriminalistika (with Elvin) on 05.10.
const gradeEdit = (overrides = {}) => ({
  teacherName: 'Rauf Əliyev',
  course: '2-ci kurs',
  team: 'Taqim 1',
  subject: 'Cinayət hüququ',
  date: '2026-10-05',
  message: 'Səhv qiymət yazılıb, düzəliş lazımdır',
  requestType: 'grade-edit',
  studentId: 1,
  changeField: 'grade',
  currentValue: '8',
  proposedValue: '9',
  ...overrides,
});

const fileRequest = async (token, body) => call('/requests', { method: 'POST', token, body });

test('a teacher files correction requests only about their own lessons', async () => {
  const rauf = await login('raliyev');
  // 2/2 Cinayət hüququ on 05.10 belongs to "Əliyev R.", not to him.
  const foreignLesson = await fileRequest(rauf, gradeEdit({ team: 'Taqim 2', studentId: 3 }));
  assert.equal(foreignLesson.status, 403, foreignLesson.text);
  // No lesson of his on that day.
  const noLesson = await fileRequest(rauf, gradeEdit({ date: '2026-10-09' }));
  assert.equal(noLesson.status, 403, noLesson.text);
  // Without a course and team there is nothing to check against.
  const vague = await fileRequest(rauf, gradeEdit({ team: 'Taqim secilmeyib' }));
  assert.equal(vague.status, 400, vague.text);
});

test('a correction request names a cadet of that lesson, not any cadet of the academy', async () => {
  const rauf = await login('raliyev');
  // Cadet 4 is in course 3: naming his own course-2 lesson must not reach that cadet.
  const otherCourse = await fileRequest(rauf, gradeEdit({ studentId: 4 }));
  assert.equal(otherCourse.status, 403, otherCourse.text);
  const unknown = await fileRequest(rauf, gradeEdit({ studentId: 999 }));
  assert.equal(unknown.status, 404, unknown.text);
  assert.equal(db().requests.length, 0);
});

test('a request filed before the check existed cannot reach a cadet outside its lesson', async () => {
  db().requests.push({
    id: 1, status: 'Gozlemede', requestType: 'grade-edit', course: '2-ci kurs', team: 'Taqim 1',
    subject: 'Kriminalistika', date: '2026-10-05', studentId: 4, changeField: 'grade', proposedValue: '10',
    teacherName: 'Rauf Əliyev', message: 'köhnə sorğu', createdById: 't-rauf', createdByUsername: 'raliyev',
  });
  const approved = await call('/requests/1', { method: 'PUT', token: await login('inspektor2'), body: { status: 'Tesdiqlendi' } });
  assert.equal(approved.status, 403, approved.text);
  assert.equal(db().grades.find((item) => item.id === G['g-3']).grade, 9);
});

test('an approved correction is applied once; the request cannot be answered again', async () => {
  const rauf = await login('raliyev');
  const created = await fileRequest(rauf, gradeEdit());
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.status, 'Gozlemede');

  const inspector = await login('inspektor2');
  const approved = await call(`/requests/${created.json.id}`, { method: 'PUT', token: inspector, body: { status: 'Tesdiqlendi' } });
  assert.equal(approved.status, 200, approved.text);
  const grade = db().grades.find((item) => item.id === G['g-1']);
  assert.equal(grade.grade, 9);
  assert.ok(grade.lockedAt);

  // A later change by the inspector must survive a second click on "approve".
  grade.grade = 7;
  const again = await call(`/requests/${created.json.id}`, { method: 'PUT', token: inspector, body: { status: 'Tesdiqlendi' } });
  assert.equal(again.status, 409, again.text);
  assert.equal(grade.grade, 7);
  const reject = await call(`/requests/${created.json.id}`, { method: 'PUT', token: inspector, body: { status: 'Reddedildi' } });
  assert.equal(reject.status, 409, reject.text);
  const reopen = await call(`/requests/${created.json.id}`, { method: 'PUT', token: inspector, body: { status: 'Gozlemede' } });
  assert.equal(reopen.status, 400, reopen.text);
});

test('free work is not corrected by request: the teacher changes the score in the journal', async () => {
  db().grades.push({
    id: 'fw-1', studentId: 1, grade: 6, subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1',
    note: { entryType: 'free-work', answers: [1, 1, 1, 1, 1, 1, 0, 0, 0, 0], totalScore: 6 },
    createdById: 't-rauf', createdByUsername: 'raliyev',
  });
  const created = await fileRequest(await login('raliyev'), gradeEdit({ date: 'Serbest isler', proposedValue: '9' }));
  assert.equal(created.status, 400, created.text);
  assert.equal(created.json.error.message, 'Sərbəst işlər üçün düzəliş sorğusu göndərilmir; balı jurnalda dəyişin.');
  assert.equal(db().requests.length, 0);
  assert.equal(db().grades.find((item) => item.id === 'fw-1').grade, 6);
});

test(`a teacher may file at most ${REQUESTS_PER_LESSON_LIMIT} requests about one lesson`, async () => {
  const rauf = await login('raliyev');
  const inspector = await login('inspektor2');
  for (let index = 0; index < REQUESTS_PER_LESSON_LIMIT; index += 1) {
    const created = await fileRequest(rauf, gradeEdit({ studentId: (index % 2) + 1 }));
    assert.equal(created.status, 201, created.text);
    // A cell has one pending correction at a time: each is answered before the next one.
    const answered = await call(`/requests/${created.json.id}`, { method: 'PUT', token: inspector, body: { status: 'Reddedildi' } });
    assert.equal(answered.status, 200, answered.text);
  }
  const tooMany = await fileRequest(rauf, gradeEdit());
  assert.equal(tooMany.status, 429, tooMany.text);
  // Another (saved) lesson of his is still open.
  db().attendance.push({ id: 'a-6', studentId: 1, status: 'iştirak edir', subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '1', lessonType: 'Seminar', createdById: 't-rauf', lockedAt: '2026-10-06T10:00:00.000Z' });
  const otherLesson = await fileRequest(rauf, gradeEdit({ date: '2026-10-06' }));
  assert.equal(otherLesson.status, 201, otherLesson.text);
});

test('a teacher writes grades and attendance only for lessons that name them', async () => {
  const rauf = await login('raliyev');
  // 3/1 Kriminalistika on 05.10 is Elvin's lesson alone.
  const attendance = await call('/attendance', { method: 'POST', token: rauf, body: { studentId: 4, status: 'qayıb', subject: 'Kriminalistika', date: '2026-10-05' } });
  assert.equal(attendance.status, 403, attendance.text);
  const grade = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 3, grade: 5, subject: 'Cinayət hüququ', date: '2026-10-07' } });
  assert.equal(grade.status, 403, grade.text);
  // His own lesson works.
  const own = await call('/attendance', { method: 'POST', token: rauf, body: { studentId: 1, status: 'qayıb', subject: 'Cinayət hüququ', date: '2026-10-06' } });
  assert.ok(own.status === 200 || own.status === 201, own.text);
});
