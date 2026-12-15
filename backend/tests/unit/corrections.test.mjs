import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { G, call, db, login, seedState, startApp, stopApp } from './helpers.mjs';

// Correction requests (Düzəliş sorğusu): a request names the kind of lesson it is about and sets the
// whole journal cell of the cadet when it is approved.
const SUBJECT = 'Cinayət hüququ';
const DAY = '2026-10-12';
const LECTURE_DAY = '2026-10-13';
const FUTURE_DAY = '2027-02-01';
const LOCK = { submittedAt: `${DAY}T10:00:00.000Z`, lockedAt: `${DAY}T10:00:00.000Z` };

// Rauf reads a lecture to platoons 1 and 2 and holds a seminar for platoon 1 on the same day; the
// next day he has only the lecture.
function state() {
  const seeded = seedState();
  const row = (id, team, kind, startTime, date = DAY) => ({
    id, course: 2, team, date, startTime, endTime: '', subject: SUBJECT, teacher: 'Rauf Əliyev', topic: '', room: '101', lessonKind: kind,
  });
  seeded.schedule.push(
    row('lec-1', 1, 'lecture', '09:00'),
    row('lec-2', 2, 'lecture', '09:00'),
    row('sem-1', 1, 'seminar', '12:10'),
    row('lec-only', 1, 'lecture', '09:00', LECTURE_DAY),
    row('future', 1, 'seminar', '09:00', FUTURE_DAY),
  );
  return seeded;
}

beforeEach(async () => {
  await startApp(state());
});

after(stopApp);

const saveGrade = (token, studentId, grade) =>
  call('/grades', { method: 'POST', token, body: { studentId, grade, subject: SUBJECT, date: DAY, note: { entryType: 'regular', lessonType: 'Seminar', ...LOCK } } });
const saveMark = (token, studentId, status, lessonType = 'Seminar', date = DAY) =>
  call('/attendance', { method: 'POST', token, body: { studentId, status, subject: SUBJECT, date, lessonType, ...LOCK } });
const correction = (overrides = {}) => ({
  teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: DAY,
  message: 'Səhv qeyd olunub, düzəliş lazımdır', requestType: 'grade-edit', studentId: 1, changeField: 'cell', lessonType: 'Seminar',
  ...overrides,
});
const file = (token, body) => call('/requests', { method: 'POST', token, body });
const approve = async (id) => call(`/requests/${id}`, { method: 'PUT', token: await login('inspektor2'), body: { status: 'Tesdiqlendi' } });
// The cell of a cadet on a day: "kind:value" of its grades and marks, and whether they are locked.
const gradesOf = (studentId, date = DAY) =>
  db().grades.filter((item) => item.studentId === studentId && item.date === date).map((item) => `${item.note?.lessonType}:${item.grade}:${item.lockedAt ? 'locked' : 'open'}`).sort();
const marksOf = (studentId, date = DAY) =>
  db().attendance.filter((item) => item.studentId === studentId && item.date === date).map((item) => `${item.lessonType}:${item.status}:${item.lockedAt ? 'locked' : 'open'}`).sort();

test('a correction changes the lesson kind it names: the lecture, not the seminar of the same day', async () => {
  const rauf = await login('raliyev');
  assert.equal((await saveMark(rauf, 1, 'iştirak edir', 'Seminar')).status, 201);
  assert.equal((await saveMark(rauf, 1, 'qayıb', 'Mühazirə')).status, 201);

  const lecture = await file(rauf, correction({ lessonType: 'Mühazirə', currentValue: 'qayıb', proposedValue: 'xəstə' }));
  assert.equal(lecture.status, 201, lecture.text);
  assert.equal(lecture.json.lessonType, 'Mühazirə');
  assert.equal((await approve(lecture.json.id)).status, 200);
  assert.deepEqual(marksOf(1), ['Mühazirə:xəstə:locked', 'Seminar:iştirak edir:locked']);

  const seminar = await file(rauf, correction({ currentValue: 'iştirak edir', proposedValue: 'qayıb' }));
  assert.equal(seminar.status, 201, seminar.text);
  assert.equal((await approve(seminar.json.id)).status, 200);
  assert.deepEqual(marksOf(1), ['Mühazirə:xəstə:locked', 'Seminar:qayıb:locked']);
  assert.deepEqual(gradesOf(1), [], 'a lecture correction never creates a grade');
});

test('an approved correction sets the whole cell: a grade means present and graded, a status means no grade', async () => {
  const rauf = await login('raliyev');
  // Cadet 1 was graded 7 and present; cadet 2 was absent.
  assert.equal((await saveGrade(rauf, 1, 7)).status, 201);
  assert.equal((await saveMark(rauf, 1, 'iştirak edir')).status, 201);
  assert.equal((await saveMark(rauf, 2, 'qayıb')).status, 201);

  const absent = await file(rauf, correction({ studentId: 1, currentValue: '7', proposedValue: 'qayıb' }));
  const graded = await file(rauf, correction({ studentId: 2, currentValue: 'qayıb', proposedValue: '8' }));
  assert.equal(absent.status, 201, absent.text);
  assert.equal(graded.status, 201, graded.text);
  assert.equal((await approve(absent.json.id)).status, 200);
  assert.equal((await approve(graded.json.id)).status, 200);
  assert.deepEqual(gradesOf(1), [], 'the slipped grade of an absent cadet goes');
  assert.deepEqual(marksOf(1), ['Seminar:qayıb:locked']);
  assert.deepEqual(gradesOf(2), ['Seminar:8:locked']);
  assert.deepEqual(marksOf(2), ['Seminar:iştirak edir:locked'], 'a graded cadet was present');

  // The older one-field form follows the same rule: present without a grade.
  const present = await file(rauf, correction({ studentId: 2, changeField: 'attendance', currentValue: 'iştirak edir', proposedValue: 'iştirak edir' }));
  assert.equal(present.status, 201, present.text);
  assert.equal((await approve(present.json.id)).status, 200);
  assert.deepEqual(gradesOf(2), []);
  assert.deepEqual(marksOf(2), ['Seminar:iştirak edir:locked']);
});

test('a lecture correction takes attendance statuses only; without a kind, a lecture-only day means the lecture', async () => {
  const rauf = await login('raliyev');
  const grade = await file(rauf, correction({ lessonType: 'Mühazirə', proposedValue: '8' }));
  assert.equal(grade.status, 400, grade.text);
  assert.match(grade.json.error.message, /Mühazirədə qiymət yazılmır/);

  assert.equal((await saveMark(rauf, 1, 'qayıb', 'Mühazirə', LECTURE_DAY)).status, 201);
  const older = await file(rauf, correction({ date: LECTURE_DAY, lessonType: undefined, changeField: 'attendance', proposedValue: 'xəstə' }));
  assert.equal(older.status, 201, older.text);
  assert.equal(older.json.lessonType, 'Mühazirə');
  assert.equal((await approve(older.json.id)).status, 200);
  assert.deepEqual(marksOf(1, LECTURE_DAY), ['Mühazirə:xəstə:locked']);
  assert.deepEqual(gradesOf(1, LECTURE_DAY), []);

  const olderGrade = await file(rauf, correction({ date: LECTURE_DAY, lessonType: undefined, changeField: 'grade', proposedValue: '8' }));
  assert.equal(olderGrade.status, 400, olderGrade.text);
});

test('a correction may name any past lesson of the teacher, but not a future one or free work', async () => {
  const rauf = await login('raliyev');
  const past = await file(rauf, correction({ date: '2026-10-05', proposedValue: '9' }));
  assert.equal(past.status, 201, past.text);
  assert.equal((await approve(past.json.id)).status, 200);
  assert.equal(db().grades.find((item) => item.id === G['g-1']).grade, 9);

  const future = await file(rauf, correction({ date: FUTURE_DAY, proposedValue: '9' }));
  assert.equal(future.status, 400, future.text);
  assert.match(future.json.error.message, /keçirilməmiş/);
  const freeWork = await file(rauf, correction({ date: 'Serbest isler', proposedValue: '9' }));
  assert.equal(freeWork.status, 400, freeWork.text);
  assert.equal(freeWork.json.error.message, 'Sərbəst işlər üçün düzəliş sorğusu göndərilmir; balı jurnalda dəyişin.');
  const notHis = await file(rauf, correction({ date: '2026-10-09', proposedValue: '9' }));
  assert.equal(notHis.status, 403, notHis.text);
});

test('the new value is checked when the request is filed, and the quota ignores the subject spelling', async () => {
  const rauf = await login('raliyev');
  const wrong = [
    { proposedValue: '11' },
    { proposedValue: 'gəlib' },
    { proposedValue: '' },
    { proposedValue: undefined },
    { changeField: 'attendance', proposedValue: '5' },
    { changeField: 'grade', proposedValue: 'qayıb' },
    { changeField: 'bal', proposedValue: '5' },
    { changeField: undefined, proposedValue: '5' },
    { lessonType: 'Konsert', proposedValue: '5' },
  ];
  for (const fields of wrong) {
    const response = await file(rauf, correction(fields));
    assert.equal(response.status, 400, `${JSON.stringify(fields)}: ${response.text}`);
  }
  assert.equal(db().requests.length, 0);

  assert.equal((await saveMark(rauf, 2, 'iştirak edir')).status, 201);
  const inspector = await login('inspektor2');
  for (let index = 0; index < 25; index += 1) {
    const created = await file(rauf, correction({ proposedValue: '5' }));
    assert.equal(created.status, 201, created.text);
    // A cell has one pending correction at a time: each is answered before the next one.
    assert.equal((await call(`/requests/${created.json.id}`, { method: 'PUT', token: inspector, body: { status: 'Reddedildi' } })).status, 200);
  }
  const spaced = await file(rauf, correction({ subject: 'Cinayət  hüququ', proposedValue: '5' }));
  assert.equal(spaced.status, 429, spaced.text);
  assert.ok(db().requests.every((item) => item.subject === SUBJECT), 'stored under the schedule\'s spelling');
});

test('a correction is for a saved journal: an unfilled lesson is refused until the teacher saves it', async () => {
  const rauf = await login('raliyev');
  const unfilled = await file(rauf, correction({ proposedValue: '6' }));
  assert.equal(unfilled.status, 400, unfilled.text);
  assert.equal(unfilled.json.error.message, 'Bu dərsin jurnalı hələ doldurulmayıb; dərsi «Jurnalı aç» ilə açıb yadda saxlayın');
  const lecture = await file(rauf, correction({ lessonType: 'Mühazirə', proposedValue: 'xəstə' }));
  assert.equal(lecture.status, 400, lecture.text);
  assert.equal(db().requests.length, 0);

  // The seminar's journal is saved: its corrections go through, the lecture's of the same day still not.
  assert.equal((await saveMark(rauf, 2, 'qayıb')).status, 201);
  const seminar = await file(rauf, correction({ studentId: 2, currentValue: 'qayıb', proposedValue: 'xəstə' }));
  assert.equal(seminar.status, 201, seminar.text);
  const stillUnfilled = await file(rauf, correction({ lessonType: 'Mühazirə', proposedValue: 'xəstə' }));
  assert.equal(stillUnfilled.status, 400, stillUnfilled.text);
  // A request without a kind (an older client) means the graded lesson, which is saved.
  const older = await file(rauf, correction({ lessonType: undefined, changeField: 'attendance', proposedValue: 'xəstə' }));
  assert.equal(older.status, 201, older.text);
});

test('a pending request older than lesson kinds about a lecture-only day changes the lecture mark', async () => {
  const rauf = await login('raliyev');
  assert.equal((await saveMark(rauf, 1, 'qayıb', 'Mühazirə', LECTURE_DAY)).status, 201);
  const legacy = (id, extra) => ({
    id, status: 'Gozlemede', requestType: 'grade-edit', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: LECTURE_DAY,
    studentId: 1, teacherName: 'Rauf Əliyev', message: 'köhnə sorğu', createdById: 't-rauf', createdByUsername: 'raliyev', ...extra,
  });
  db().requests.push(legacy(11, { changeField: 'attendance', currentValue: 'qayıb', proposedValue: 'xəstə' }));
  const approved = await approve(11);
  assert.equal(approved.status, 200, approved.text);
  assert.deepEqual(marksOf(1, LECTURE_DAY), ['Mühazirə:xəstə:locked'], 'no seminar mark appears on a day without a seminar');
  assert.deepEqual(gradesOf(1, LECTURE_DAY), []);

  // A grade cannot be written into a lecture, whatever an old request says.
  db().requests.push(legacy(12, { changeField: 'grade', proposedValue: '8' }));
  const refused = await approve(12);
  assert.equal(refused.status, 400, refused.text);
  assert.deepEqual(marksOf(1, LECTURE_DAY), ['Mühazirə:xəstə:locked']);
});

test('a request older than lesson kinds is applied to the graded lesson of that day', async () => {
  const rauf = await login('raliyev');
  assert.equal((await saveMark(rauf, 1, 'qayıb', 'Mühazirə')).status, 201);
  assert.equal((await saveMark(rauf, 1, 'qayıb', 'Seminar')).status, 201);
  db().requests.push({
    id: 7, status: 'Gozlemede', requestType: 'grade-edit', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: DAY,
    studentId: 1, changeField: 'attendance', proposedValue: 'xəstə', teacherName: 'Rauf Əliyev', message: 'köhnə sorğu', createdById: 't-rauf', createdByUsername: 'raliyev',
  });
  const approved = await approve(7);
  assert.equal(approved.status, 200, approved.text);
  assert.deepEqual(marksOf(1), ['Mühazirə:qayıb:locked', 'Seminar:xəstə:locked']);
});

test('a correction that cannot be applied is not approved and unlocks nothing; a request without a cadet still unlocks the lesson', async () => {
  const grade = db().grades.find((item) => item.id === G['g-1']);
  grade.lockedAt = '2026-10-05T12:00:00.000Z';
  const request = (id, extra) => ({
    id, status: 'Gozlemede', requestType: 'grade-edit', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: '2026-10-05',
    teacherName: 'Rauf Əliyev', message: 'köhnə sorğu', createdById: 't-rauf', createdByUsername: 'raliyev', ...extra,
  });
  db().requests.push(request(8, { studentId: 1, changeField: 'grade', proposedValue: 'çox yaxşı' }));
  const refused = await approve(8);
  assert.equal(refused.status, 400, refused.text);
  assert.equal(db().requests.find((item) => item.id === 8).status, 'Gozlemede');
  assert.ok(grade.lockedAt, 'nothing was unlocked');

  db().requests.push(request(9, {}));
  const unlocked = await approve(9);
  assert.equal(unlocked.status, 200, unlocked.text);
  assert.equal(unlocked.json.unlockedGradeCount, 1);
  assert.ok(!grade.lockedAt);
});
