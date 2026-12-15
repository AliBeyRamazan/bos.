import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, seedState, startApp, stopApp } from './helpers.mjs';

const { normalizeLessonKind, lessonKindFromText } = await import('../../dist/services/lessonKinds.js');
const { parseScheduleUpload } = await import('../../dist/services/scheduleUpload.js');

// Rauf reads a lecture to platoons 1 and 2 of course 2 together.
function state() {
  const seeded = seedState();
  for (const team of [1, 2]) {
    seeded.schedule.push({
      id: `lec-${team}`, course: 2, team, date: '2026-10-08', startTime: '09:00', endTime: '10:20',
      subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', topic: '', room: 'Akt zalı', lessonKind: 'lecture',
    });
  }
  return seeded;
}

beforeEach(async () => {
  await startApp(state());
});

after(stopApp);

test('lesson kinds are read from timetable words and labels', () => {
  assert.equal(normalizeLessonKind('Mühazirə'), 'lecture');
  assert.equal(normalizeLessonKind('m'), 'lecture');
  assert.equal(normalizeLessonKind('seminar'), 'seminar');
  assert.equal(normalizeLessonKind('Məşğələ'), 'practice');
  assert.equal(normalizeLessonKind('təcrübə'), 'practice');
  assert.equal(normalizeLessonKind('colloquium'), 'kollokvium');
  assert.equal(normalizeLessonKind('naməlum'), undefined);
  assert.equal(lessonKindFromText('Cinayət hüququ (mühazirə)'), 'lecture');
  assert.equal(lessonKindFromText('Cinayət hüququ'), undefined);
});

test('the schedule keeps the kind of a lesson, from the form and from an uploaded file', async () => {
  const admin = await login('admin');
  const created = await call('/schedule', {
    method: 'POST',
    token: admin,
    body: { course: 2, team: 1, date: '2026-10-09', startTime: '10:35', endTime: '11:55', teacher: 'Rauf Əliyev', subject: 'Cinayət hüququ', lessonKind: 'practice' },
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(db().schedule.find((item) => item.id === created.json.id).lessonKind, 'practice');
  const wrong = await call('/schedule', {
    method: 'POST',
    token: admin,
    body: { course: 2, team: 1, date: '2026-10-09', startTime: '12:10', endTime: '13:30', teacher: 'Rauf Əliyev', subject: 'Cinayət hüququ', lessonKind: 'konsert' },
  });
  assert.equal(wrong.status, 400);

  const rows = [{ course: 2, team: 1, date: '2026-10-12', startTime: '09:00', endTime: '10:20', teacher: 'Rauf Əliyev', subject: 'Cinayət hüququ', type: 'Mühazirə' }];
  const parsed = await parseScheduleUpload(new TextEncoder().encode(JSON.stringify(rows)), 'cedvel.json');
  assert.equal(parsed.error, null, parsed.error);
  assert.equal(parsed.rows[0].lessonKind, 'lecture');
});

test('a lecturer records attendance for every platoon of the joined lecture, no grades needed', async () => {
  const rauf = await login('raliyev');
  // Cadet 3 is in platoon 2: Rauf has no seminar there, but he reads the joined lecture.
  const attendance = await call('/attendance', {
    method: 'POST',
    token: rauf,
    body: { studentId: 3, status: 'qayıb', subject: 'Cinayət hüququ', date: '2026-10-08', lessonType: 'Mühazirə' },
  });
  assert.ok(attendance.status === 200 || attendance.status === 201, attendance.text);
  assert.equal(db().attendance.find((item) => item.studentId === 3 && item.date === '2026-10-08').lessonType, 'Mühazirə');
  const unknownType = await call('/attendance', {
    method: 'POST',
    token: rauf,
    body: { studentId: 1, status: 'qayıb', subject: 'Cinayət hüququ', date: '2026-10-08', lessonType: 'Konsert' },
  });
  assert.equal(unknownType.status, 400);
});

test('a lecture and a seminar on one day keep separate attendance', async () => {
  const rauf = await login('raliyev');
  // A seminar of the same subject on the lecture day.
  db().schedule.push({ id: 'sem-1', course: 2, team: 1, date: '2026-10-08', startTime: '12:10', endTime: '13:30', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', topic: '', room: '101', lessonKind: 'seminar' });
  const lecture = await call('/attendance', { method: 'POST', token: rauf, body: { studentId: 1, status: 'qayıb', subject: 'Cinayət hüququ', date: '2026-10-08', lessonType: 'Mühazirə' } });
  const seminar = await call('/attendance', { method: 'POST', token: rauf, body: { studentId: 1, status: 'iştirak edir', subject: 'Cinayət hüququ', date: '2026-10-08', lessonType: 'Seminar' } });
  assert.equal(lecture.status, 201, lecture.text);
  assert.equal(seminar.status, 201, seminar.text);
  const records = db().attendance.filter((item) => item.studentId === 1 && item.date === '2026-10-08');
  assert.deepEqual(records.map((item) => `${item.lessonType}:${item.status}`).sort(), ['Mühazirə:qayıb', 'Seminar:iştirak edir']);
});

test('free work is saved on a day without a lesson of the subject', async () => {
  const rauf = await login('raliyev');
  const response = await call('/grades', {
    method: 'POST',
    token: rauf,
    body: { studentId: 1, grade: 7, subject: 'Cinayət hüququ', date: '2026-10-09', note: { entryType: 'free-work', answers: [1, 1, 1, 1, 1, 1, 1, 0, 0, 0], totalScore: 7 } },
  });
  assert.equal(response.status, 201, response.text);
  // A regular grade on that day still needs a lesson.
  const regular = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 1, grade: 7, subject: 'Cinayət hüququ', date: '2026-10-09' } });
  assert.equal(regular.status, 403);
});
