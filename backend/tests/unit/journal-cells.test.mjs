import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, seedState, startApp, stopApp } from './helpers.mjs';

// Journal cells: one grade and one mark per cadet, subject, day and lesson kind.
const SUBJECT = 'Cinayət hüququ';
const DAY = '2026-10-13';
const LECTURE_DAY = '2026-10-14';
const FUTURE_DAY = '2027-02-01';
const LOCK = { submittedAt: `${DAY}T10:00:00.000Z`, lockedAt: `${DAY}T10:00:00.000Z` };

// On 13.10 Rauf holds the seminar and Elvin the kollokvium of the same subject for platoon 1; on
// 14.10 Rauf has a lecture only.
function state() {
  const seeded = seedState();
  const row = (id, kind, teacher, startTime, date = DAY) => ({
    id, course: 2, team: 1, date, startTime, endTime: '', subject: SUBJECT, teacher, topic: '', room: '101', lessonKind: kind,
  });
  seeded.schedule.push(
    row('sem-13', 'seminar', 'Rauf Əliyev', '09:00'),
    row('kol-13', 'kollokvium', 'Elvin Məmmədov', '10:30'),
    row('lec-14', 'lecture', 'Rauf Əliyev', '09:00', LECTURE_DAY),
    row('future', 'seminar', 'Rauf Əliyev', '09:00', FUTURE_DAY),
  );
  return seeded;
}

beforeEach(async () => {
  await startApp(state());
});

after(stopApp);

const postGrade = (token, body) => call('/grades', { method: 'POST', token, body: { subject: SUBJECT, date: DAY, ...body } });
const postMark = (token, body) => call('/attendance', { method: 'POST', token, body: { subject: SUBJECT, date: DAY, ...body } });
const saveGrade = (token, studentId, grade, lessonType = 'Seminar') => postGrade(token, { studentId, grade, note: { entryType: 'regular', lessonType, ...LOCK } });
const saveMark = (token, studentId, status, lessonType = 'Seminar') => postMark(token, { studentId, status, lessonType, ...LOCK });
const gradesOf = (studentId) => db().grades.filter((item) => item.studentId === studentId && item.date === DAY);
const marksOf = (studentId) => db().attendance.filter((item) => item.studentId === studentId && item.date === DAY);

test('saving the same approved value again succeeds; a different value is still locked', async () => {
  const rauf = await login('raliyev');
  const first = await saveGrade(rauf, 1, 7);
  assert.equal(first.status, 201, first.text);
  const again = await saveGrade(rauf, 1, 7);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.id, first.json.id);
  const other = await saveGrade(rauf, 1, 8);
  assert.equal(other.status, 423, other.text);
  assert.equal(gradesOf(1).length, 1);

  const mark = await saveMark(rauf, 1, 'iştirak edir');
  assert.equal(mark.status, 201, mark.text);
  const sameMark = await saveMark(rauf, 1, 'iştirak edir');
  assert.equal(sameMark.status, 200, sameMark.text);
  assert.equal(sameMark.json.id, mark.json.id);
  assert.equal((await saveMark(rauf, 1, 'qayıb')).status, 423);
  assert.equal(marksOf(1).length, 1);
});

test('a saved day cannot get hidden extra grades or marks through the API', async () => {
  const rauf = await login('raliyev');
  assert.equal((await saveGrade(rauf, 1, 4)).status, 201);
  for (const note of [{ entryType: 'Regular' }, { entryType: 'seminar' }, { entryType: 'kollokvium' }, { lessonType: 'Konsert' }]) {
    const response = await postGrade(rauf, { studentId: 1, grade: 10, note });
    assert.equal(response.status, 400, `${JSON.stringify(note)}: ${response.text}`);
  }
  // Another spelling of the subject is the same cell.
  assert.equal((await postGrade(rauf, { studentId: 1, grade: 10, subject: 'cinayət  hüququ' })).status, 423);
  assert.equal((await postGrade(rauf, { studentId: 1, grade: 4, subject: 'cinayət hüququ' })).status, 200);
  assert.equal(gradesOf(1).length, 1);
  // A new cell is stored under the schedule's spelling.
  const lower = await postGrade(rauf, { studentId: 2, grade: 6, subject: 'cinayət hüququ', note: { lessonType: 'Seminar' } });
  assert.equal(lower.status, 201, lower.text);
  assert.equal(lower.json.subject, SUBJECT);
  const listed = await call(`/grades?date=${DAY}&subject=${encodeURIComponent('CINAYƏT HÜQUQU')}`, { token: rauf });
  assert.equal(listed.json.length, 2, 'the journal asks by the subject in any spelling');

  // Whole numbers only; no dates after today; a kind that has no lesson that day.
  assert.equal((await postGrade(rauf, { studentId: 2, grade: 7.37 })).status, 400);
  assert.equal((await postGrade(rauf, { studentId: 1, grade: 7, date: FUTURE_DAY })).status, 400);
  assert.equal((await postMark(rauf, { studentId: 1, status: 'qayıb', date: FUTURE_DAY, lessonType: 'Seminar' })).status, 400);
  assert.equal((await saveMark(rauf, 1, 'qayıb', 'Mühazirə')).status, 403, 'no lecture that day');
  assert.equal((await postGrade(rauf, { studentId: 1, grade: 7, date: LECTURE_DAY })).status, 403, 'a lecture has no grades');
  assert.equal((await postMark(rauf, { studentId: 1, status: 'qayıb', date: LECTURE_DAY, lessonType: 'Seminar' })).status, 403, 'no seminar that day');
  assert.equal((await postMark(rauf, { studentId: 1, status: 'qayıb', date: LECTURE_DAY, lessonType: 'Mühazirə' })).status, 201);

  // An inspector only reads the journal: a correction goes through a request.
  const inspector = await login('inspektor2');
  assert.equal((await postGrade(inspector, { studentId: 1, grade: 5 })).status, 403);
  assert.equal(gradesOf(1)[0].grade, 4);
});

test('a seminar of one teacher and a kollokvium of another on one day are separate cells', async () => {
  const rauf = await login('raliyev');
  const elvin = await login('emammadov');
  assert.equal((await saveGrade(rauf, 1, 6)).status, 201);
  assert.equal((await saveMark(rauf, 1, 'iştirak edir')).status, 201);

  const grade = await saveGrade(elvin, 1, 9, 'Kollokvium');
  assert.equal(grade.status, 201, grade.text);
  // A cadet with a grade was at the lesson: marking them sick in the same cell is refused.
  assert.equal((await saveMark(elvin, 1, 'xəstə', 'Kollokvium')).status, 409);
  const mark = await saveMark(elvin, 1, 'iştirak edir', 'Kollokvium');
  assert.equal(mark.status, 201, mark.text);
  assert.deepEqual(gradesOf(1).map((item) => `${item.note.lessonType}:${item.grade}`).sort(), ['Kollokvium:9', 'Seminar:6']);
  assert.deepEqual(marksOf(1).map((item) => `${item.lessonType}:${item.status}`).sort(), ['Kollokvium:iştirak edir', 'Seminar:iştirak edir']);

  // A grade without a kind (an older client) joins a cell that is already there instead of opening a third.
  const kindless = await postGrade(rauf, { studentId: 1, grade: 6 });
  assert.equal(kindless.status, 200, kindless.text);
  assert.equal(gradesOf(1).length, 2);

  // Each teacher is warned about their own lesson only until it is filled.
  const { unfilledLessons } = await import('../../dist/services/alerts.js');
  const { getViewerAccess } = await import('../../dist/security/accessControl.js');
  const unfilled = (teacherId) => unfilledLessons(db(), getViewerAccess(db(), teacherId), '2026-10-20').lessons.map((lesson) => lesson.id);
  assert.ok(!unfilled('t-rauf').includes('sem-13'));
  assert.ok(!unfilled('t-elvin').includes('kol-13'));
  db().grades = db().grades.filter((item) => item.note?.lessonType !== 'Kollokvium');
  db().attendance = db().attendance.filter((item) => item.lessonType !== 'Kollokvium');
  assert.ok(unfilled('t-elvin').includes('kol-13'), 'the seminar\'s records do not fill the kollokvium');
  assert.ok(!unfilled('t-rauf').includes('sem-13'));
});

test('attendance rows carry their lesson kind; an older client without one marks a seminar', async () => {
  const rauf = await login('raliyev');
  const plain = await postMark(rauf, { studentId: 1, status: 'qayıb' });
  assert.equal(plain.status, 201, plain.text);
  assert.equal(plain.json.lessonType, 'Seminar');
  const lecture = await postMark(rauf, { studentId: 1, status: 'qayıb', date: LECTURE_DAY, lessonType: 'Mühazirə' });
  assert.equal(lecture.json.lessonType, 'Mühazirə');
  // The legacy label is a seminar: the same row, and it is locked once saved.
  assert.ok(plain.json.lockedAt, 'the server locks a saved mark');
  const legacy = await postMark(rauf, { studentId: 1, status: 'qayıb', lessonType: 'Adi dərs' });
  assert.equal(legacy.status, 200, legacy.text);
  assert.equal(legacy.json.id, plain.json.id);
  assert.equal(legacy.json.lessonType, 'Seminar');
  assert.equal((await postMark(rauf, { studentId: 1, status: 'xəstə', lessonType: 'Adi dərs' })).status, 423);
  assert.equal(marksOf(1).length, 1);

  // A grade keeps its kind and entry type in the note; an absent cadet takes none.
  assert.equal((await postGrade(rauf, { studentId: 1, grade: 8, note: { entryType: 'regular', lessonType: 'Seminar' } })).status, 409);
  const grade = await postGrade(rauf, { studentId: 2, grade: 8, note: { entryType: 'regular', lessonType: 'Seminar' } });
  assert.equal(grade.status, 201, grade.text);
  assert.equal(grade.json.note.lessonType, 'Seminar');
  assert.equal(grade.json.note.entryType, 'regular');

  // An unlocked mark (from before the server locked them) moves to another kind only to a lesson
  // the teacher has that day: not to a lecture, and not to a kollokvium beside the platoon's saved
  // seminar records (a day's records are of one kind).
  const OLD = 'bbbbbbbb-0000-4000-8000-000000000099';
  db().attendance.push({ id: OLD, studentId: 3, status: 'qayıb', lessonType: 'Seminar', subject: SUBJECT, date: DAY, courseId: '2', teamId: '1', createdById: 't-rauf', createdByUsername: 'raliyev' });
  const moved = await call(`/attendance/${OLD}`, { method: 'PUT', token: rauf, body: { status: 'qayıb', lessonType: 'Mühazirə' } });
  assert.equal(moved.status, 403, moved.text);
  const kollokvium = await call(`/attendance/${OLD}`, { method: 'PUT', token: rauf, body: { status: 'qayıb', lessonType: 'Kollokvium' } });
  assert.equal(kollokvium.status, 403, kollokvium.text);
  const saved = await call(`/attendance/${OLD}`, { method: 'PUT', token: rauf, body: { status: 'xəstə' } });
  assert.equal(saved.status, 200, saved.text);
  assert.ok(saved.json.lockedAt, 'saving locks it');
});
