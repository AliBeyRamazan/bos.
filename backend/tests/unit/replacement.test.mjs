import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { call, db, login, seedState, startApp, stopApp } from './helpers.mjs';

// Two periods of the same subject on one day, and a colleague of another kafedra.
function state() {
  const seeded = seedState();
  seeded.schedule.push({
    id: 'l-1b', course: 2, team: 1, date: '2026-10-05', startTime: '10:30', endTime: '11:50',
    subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', topic: '', room: '101',
  });
  seeded.teachers['t-other'] = {
    ...seeded.teachers['t-elvin'], id: 't-other', username: 'okafedra', name: 'Orxan', surname: 'Kafedrasız', kafedra: 'Kriminalistika kafedrası',
  };
  return seeded;
}

// A hand-over is for a lesson of today or later: the academy's clock reads 05.10.2026 10:00 (Baku).
beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-05T06:00:00Z') });
  await startApp(state());
});

afterEach(() => mock.timers.reset());

after(stopApp);

const handOver = (overrides = {}) => ({
  teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Cinayət hüququ', date: '2026-10-05',
  lessonId: 'l-1', message: 'Ezamiyyət səbəbindən dərsin təhvili', requestType: 'replacement-teacher',
  targetTeacherUsername: 'reliyev', targetTeacherName: 'Rauf Eliyev', ...overrides,
});
const teacherOf = (id) => db().schedule.find((lesson) => lesson.id === id).teacher;

test('a substitute takes exactly the chosen lesson, not the other period of that day', async () => {
  const created = await call('/requests', { method: 'POST', token: await login('raliyev'), body: handOver() });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.reassignedLessonCount, 1);
  assert.equal(teacherOf('l-1'), 'Rauf Eliyev (Rauf Əliyev əvəzinə)');
  assert.equal(teacherOf('l-1b'), 'Rauf Əliyev');
});

test('only a teacher of the same kafedra can be the substitute', async () => {
  const rauf = await login('raliyev');
  for (const targetTeacherUsername of ['okafedra', 'admin', 'inspektor2', 'raliyev', 'yoxdur']) {
    const response = await call('/requests', { method: 'POST', token: rauf, body: handOver({ targetTeacherUsername }) });
    assert.equal(response.status, 400, `${targetTeacherUsername}: ${response.text}`);
  }
  const noLesson = await call('/requests', { method: 'POST', token: rauf, body: handOver({ lessonId: undefined }) });
  assert.equal(noLesson.status, 400, noLesson.text);
  const otherLesson = await call('/requests', { method: 'POST', token: rauf, body: handOver({ lessonId: 'l-3' }) });
  assert.equal(otherLesson.status, 400, otherLesson.text);
  assert.equal(teacherOf('l-1'), 'Rauf Əliyev');
});

test('rejecting or withdrawing a hand-over gives back that lesson only', async () => {
  const rauf = await login('raliyev');
  const first = await call('/requests', { method: 'POST', token: rauf, body: handOver() });
  const second = await call('/requests', { method: 'POST', token: rauf, body: handOver({ lessonId: 'l-1b' }) });
  assert.equal(first.status, 201, first.text);
  assert.equal(second.status, 201, second.text);

  const rejected = await call(`/requests/${first.json.id}`, { method: 'PUT', token: await login('inspektor2'), body: { status: 'Reddedildi' } });
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal(teacherOf('l-1'), 'Rauf Əliyev');
  assert.equal(teacherOf('l-1b'), 'Rauf Eliyev (Rauf Əliyev əvəzinə)');

  // The requester withdraws the second one while it is pending: the lesson comes back too.
  const withdrawn = await call(`/requests/${second.json.id}`, { method: 'DELETE', token: rauf });
  assert.equal(withdrawn.status, 204, withdrawn.text);
  assert.equal(teacherOf('l-1b'), 'Rauf Əliyev');
  const substitute = await login('reliyev');
  assert.ok(!(await call('/schedule', { token: substitute })).json.some((lesson) => lesson.id.startsWith('l-1')));
});

test('renaming the scheduled teacher also renames the name a rejection restores', async () => {
  const created = await call('/requests', { method: 'POST', token: await login('raliyev'), body: handOver() });
  assert.equal(created.status, 201, created.text);
  const renamed = await call('/admin/teachers/t-rauf', { method: 'PUT', token: await login('admin'), body: { surname: 'Əliyevli' } });
  assert.equal(renamed.status, 200, renamed.text);
  assert.equal(db().schedule.find((lesson) => lesson.id === 'l-1').replacedTeacher, 'Rauf Əliyevli');
  const rejected = await call(`/requests/${created.json.id}`, { method: 'PUT', token: await login('admin'), body: { status: 'Reddedildi' } });
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal(teacherOf('l-1'), 'Rauf Əliyevli');
});

test('an approved attendance correction is locked like a grade', async () => {
  db().attendance.push({ id: 'a-x', studentId: 1, status: 'qayıb', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', createdById: 't-rauf' });
  const created = await call('/requests', {
    method: 'POST',
    token: await login('raliyev'),
    body: {
      teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Cinayət hüququ', date: '2026-10-05',
      message: 'Kursant dərsdə idi', requestType: 'grade-edit', studentId: 1, changeField: 'attendance', currentValue: 'qayıb', proposedValue: 'iştirak edir',
    },
  });
  assert.equal(created.status, 201, created.text);
  const approved = await call(`/requests/${created.json.id}`, { method: 'PUT', token: await login('admin'), body: { status: 'Tesdiqlendi' } });
  assert.equal(approved.status, 200, approved.text);
  const record = db().attendance.find((item) => item.id === 'a-x');
  assert.equal(record.status, 'iştirak edir');
  assert.ok(record.lockedAt);
});

test('a handed-over lesson belongs only to the substitute; the old note form still counts', async () => {
  const rauf = await login('raliyev');
  const substitute = await login('reliyev');
  const created = await call('/requests', { method: 'POST', token: rauf, body: handOver() });
  assert.equal(created.status, 201, created.text);
  const lessonIds = async (token) => (await call('/schedule', { token })).json.map((lesson) => lesson.id);
  assert.ok(!(await lessonIds(rauf)).includes('l-1'));
  assert.ok((await lessonIds(substitute)).includes('l-1'));

  // A lesson written the old way ("Teacher (Əvəz edir Substitute)") belongs to the substitute too.
  const legacy = db().schedule.find((lesson) => lesson.id === 'l-1b');
  legacy.teacher = 'Rauf Əliyev (Əvəz edir Rauf Eliyev)';
  // This fixture predates account-ID bindings; an existing binding is intentionally authoritative.
  delete legacy.teacherIds;
  assert.ok((await lessonIds(substitute)).includes('l-1b'));
  assert.ok(!(await lessonIds(rauf)).includes('l-1b'));
});
