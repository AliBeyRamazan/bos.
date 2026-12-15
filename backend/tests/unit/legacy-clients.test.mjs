import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, seedState, startApp, stopApp } from './helpers.mjs';

// Saves from a client older than lesson kinds (a browser tab opened before the upgrade): a grade or
// a mark without a kind goes to the teacher's one graded lesson of that day, so a colleague's lesson
// of another kind on the same day keeps its own cell.
const SUBJECT = 'Cinayət hüququ';
const DAY = '2026-10-12';
const BUSY_DAY = '2026-10-14';
const LOCK = { submittedAt: `${DAY}T10:00:00.000Z`, lockedAt: `${DAY}T10:00:00.000Z` };

// On DAY Rauf has a lecture and a seminar with platoon 1 and Elvin a kollokvium with the same
// platoon; on BUSY_DAY Rauf has a seminar and a kollokvium himself.
function state() {
  const seeded = seedState();
  const row = (id, kind, startTime, teacher = 'Rauf Əliyev', date = DAY) => ({
    id, course: 2, team: 1, date, startTime, endTime: '', subject: SUBJECT, teacher, topic: '', room: '101', lessonKind: kind,
  });
  seeded.schedule.push(
    row('lec-1', 'lecture', '09:00'),
    row('sem-1', 'seminar', '12:10'),
    row('kol-1', 'kollokvium', '14:00', 'Elvin Məmmədov'),
    row('sem-2', 'seminar', '09:00', 'Rauf Əliyev', BUSY_DAY),
    row('kol-2', 'kollokvium', '12:10', 'Rauf Əliyev', BUSY_DAY),
  );
  return seeded;
}

beforeEach(async () => {
  await startApp(state());
});

after(stopApp);

const oldGrade = (token, studentId, grade, date = DAY) =>
  call('/grades', { method: 'POST', token, body: { studentId, grade, subject: SUBJECT, date, note: { ...LOCK } } });
const newGrade = (token, studentId, grade, lessonType, date = DAY) =>
  call('/grades', { method: 'POST', token, body: { studentId, grade, subject: SUBJECT, date, note: { entryType: 'regular', lessonType, ...LOCK } } });
const oldMark = (token, studentId, status, date = DAY) =>
  call('/attendance', { method: 'POST', token, body: { studentId, status, subject: SUBJECT, date, ...LOCK } });
const gradesOf = (studentId, date = DAY) =>
  db().grades.filter((item) => item.studentId === studentId && item.date === date).map((item) => `${item.note?.lessonType}:${item.grade}:${item.createdById}`).sort();
const marksOf = (studentId, date = DAY) =>
  db().attendance.filter((item) => item.studentId === studentId && item.date === date).map((item) => `${item.lessonType}:${item.status}:${item.createdById}`).sort();

test('a grade saved without a kind takes the kind of the teacher\'s one graded lesson of the day', async () => {
  const rauf = await login('raliyev');
  const elvin = await login('emammadov');
  const saved = await oldGrade(rauf, 1, 7);
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.json.note.lessonType, 'Seminar');

  // The colleague's kollokvium of the same platoon and day is another cell: saved, not answered with
  // Rauf's record and not refused.
  const same = await newGrade(elvin, 1, 7, 'Kollokvium');
  assert.equal(same.status, 201, same.text);
  assert.equal(same.json.createdById, 't-elvin');
  const other = await newGrade(elvin, 2, 9, 'Kollokvium');
  assert.equal(other.status, 201, other.text);
  assert.deepEqual(gradesOf(1), ['Kollokvium:7:t-elvin', 'Seminar:7:t-rauf']);
});

test('a mark saved without a kind takes the kind of the teacher\'s one graded lesson of the day', async () => {
  const elvin = await login('emammadov');
  const saved = await oldMark(elvin, 1, 'qayıb');
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.json.lessonType, 'Kollokvium');
  // Rauf's seminar mark of the same day is a cell of its own.
  const rauf = await login('raliyev');
  assert.equal((await oldMark(rauf, 1, 'iştirak edir')).status, 201);
  assert.deepEqual(marksOf(1), ['Kollokvium:qayıb:t-elvin', 'Seminar:iştirak edir:t-rauf']);
});

test('with two graded lessons of the teacher on one day a kind-less save keeps the old reading', async () => {
  const rauf = await login('raliyev');
  const grade = await oldGrade(rauf, 1, 6, BUSY_DAY);
  assert.equal(grade.status, 201, grade.text);
  assert.equal(grade.json.note?.lessonType, undefined, 'the grade stays kind-less: it stands for either lesson');
  const mark = await oldMark(rauf, 1, 'iştirak edir', BUSY_DAY);
  assert.equal(mark.status, 201, mark.text);
  assert.equal(mark.json.lessonType, 'Seminar');
  // The repeated kind-less save finds its own approved record: nothing to change.
  const again = await oldGrade(rauf, 1, 6, BUSY_DAY);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.id, grade.json.id);
});

test('a colleague\'s approved record is not handed out as the answer to a repeated save', async () => {
  // A kind-less approved grade of Rauf's from before the upgrade.
  db().grades.push({
    id: 'g-legacy', studentId: 1, grade: 7, subject: SUBJECT, date: DAY, courseId: '2', teamId: '1', note: { ...LOCK },
    lockedAt: LOCK.lockedAt, createdById: 't-rauf', createdByUsername: 'raliyev', teacher: 'raliyev',
  });
  const elvin = await login('emammadov');
  const same = await newGrade(elvin, 1, 7, 'Kollokvium');
  assert.equal(same.status, 403, same.text);
  const rauf = await login('raliyev');
  const own = await oldGrade(rauf, 1, 7);
  assert.equal(own.status, 200, own.text);
  assert.equal(own.json.id, 'g-legacy');
});
