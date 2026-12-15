import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, seedState, startApp, stopApp } from './helpers.mjs';

// The server keeps the journal's rules itself: a saved lesson is locked at the server's time, a
// grade belongs to a cadet who was there, the lesson's kind is the timetable's, and a whole lesson
// is saved at once or not at all.
const SUBJECT = 'Cinayət hüququ';
const DAY = '2026-10-13';
const LECTURE_DAY = '2026-10-14';

function state() {
  const seeded = seedState();
  const row = (id, kind, date, team = 1) => ({
    id, course: 2, team, date, startTime: '09:00', endTime: '10:20', subject: SUBJECT, teacher: 'Rauf Əliyev', topic: '', room: '101', lessonKind: kind,
  });
  seeded.schedule.push(row('sem-13', 'seminar', DAY), row('lec-14', 'lecture', LECTURE_DAY));
  return seeded;
}

beforeEach(async () => {
  await startApp(state());
});

after(stopApp);

const saveLesson = (token, body) => call('/journal/lesson', { method: 'POST', token, body: { subject: SUBJECT, date: DAY, lessonKind: 'seminar', ...body } });
const errorOf = (response) => response.json?.error?.message ?? response.json?.error;
const cellOf = (studentId, date = DAY) => ({
  grades: db().grades.filter((item) => item.studentId === studentId && item.date === date),
  marks: db().attendance.filter((item) => item.studentId === studentId && item.date === date),
});

test('a lesson rejects non-scalar identifiers, grades and attendance statuses before writing any cadet', async () => {
  const token = await login('raliyev');
  const invalid = [
    { studentId: true, grade: 7 }, { studentId: [1], grade: 7 }, { studentId: {}, grade: 7 },
    { studentId: 1, grade: false }, { studentId: 1, grade: [7] }, { studentId: 1, grade: {} },
    { studentId: 1, grade: 7, status: ['iştirak edir'] }, { studentId: 1, grade: 7, status: { toString: 'iştirak edir' } },
  ];
  for (const entry of invalid) {
    const before = structuredClone({ grades: db().grades, attendance: db().attendance });
    const reply = await saveLesson(token, { entries: [{ studentId: 2, status: 'iştirak edir', grade: 8 }, { status: 'iştirak edir', ...entry }] });
    assert.equal(reply.status, 400, JSON.stringify({ entry, body: reply.json }));
    assert.deepEqual({ grades: db().grades, attendance: db().attendance }, before);
  }
});

test('a whitespace-only lesson grade stays blank rather than becoming a zero', async () => {
  const reply = await saveLesson(await login('raliyev'), { entries: [{ studentId: 1, status: 'iştirak edir', grade: ' \t ' }] });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(cellOf(1).grades.length, 0);
  assert.equal(cellOf(1).marks[0].status, 'iştirak edir');
});

test('legacy numeric strings and an explicit zero remain valid lesson grades', async () => {
  const reply = await saveLesson(await login('raliyev'), { entries: [{ studentId: '1', status: 'iştirak edir', grade: '8' }, { studentId: '2', status: 'iştirak edir', grade: 0 }] });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(cellOf(1).grades[0].grade, 8);
  assert.equal(cellOf(2).grades[0].grade, 0);
});

test('a whole lesson is saved and locked at once; a repeat changes nothing, a change is refused', async () => {
  const rauf = await login('raliyev');
  const entries = [{ studentId: 1, status: 'iştirak edir', grade: 8 }, { studentId: 2, status: 'qayıb', grade: null }];
  const saved = await saveLesson(rauf, { entries });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual([saved.json.saved, saved.json.unchanged], [2, 0]);
  assert.equal(cellOf(1).grades[0].grade, 8);
  assert.equal(cellOf(1).grades[0].note.lessonType, 'Seminar');
  assert.ok(cellOf(1).grades[0].lockedAt && cellOf(1).marks[0].lockedAt && cellOf(2).marks[0].lockedAt);
  assert.equal(cellOf(2).grades.length, 0);

  const again = await saveLesson(rauf, { entries });
  assert.deepEqual([again.status, again.json.saved, again.json.unchanged], [200, 0, 2]);

  // One locked cadet changed: nothing of the lesson is written, and the answer names them.
  const changed = await saveLesson(rauf, { entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }, { studentId: 2, status: 'iştirak edir', grade: 7 }] });
  assert.equal(changed.status, 423, changed.text);
  assert.deepEqual(changed.json.error.details, ['Rzayev Tural', 'Abbasov Murad']);
  assert.equal(cellOf(1).grades[0].grade, 8);
  assert.equal(cellOf(2).marks[0].status, 'qayıb');
});

test('the lesson save checks every entry before writing any', async () => {
  const rauf = await login('raliyev');
  const present = { studentId: 1, status: 'iştirak edir', grade: 6 };
  assert.match(errorOf(await saveLesson(rauf, { entries: [present, { studentId: 2, status: 'qayıb', grade: 5 }] })), /iştirak etməyən/);
  assert.equal((await saveLesson(rauf, { lessonKind: 'lecture', date: LECTURE_DAY, entries: [present] })).status, 400, 'a lecture has no grades');
  assert.equal((await saveLesson(rauf, { lessonKind: 'practice', entries: [present] })).status, 403, 'no practice that day');
  assert.equal((await saveLesson(rauf, { date: '2099-01-01', entries: [present] })).status, 400);
  assert.equal((await saveLesson(rauf, { entries: [present, present] })).status, 400, 'a cadet twice');
  assert.equal((await saveLesson(rauf, { entries: [{ studentId: 3, status: 'qayıb', grade: null }] })).status, 403, 'platoon 2 has no seminar that day');
  assert.equal((await saveLesson(await login('emammadov'), { entries: [present] })).status, 403, 'not his lesson');
  assert.equal(cellOf(1).grades.length + cellOf(1).marks.length + cellOf(2).marks.length, 0);

  const lecture = await saveLesson(rauf, { lessonKind: 'lecture', date: LECTURE_DAY, entries: [{ studentId: 1, status: 'qayıb', grade: null }] });
  assert.equal(lecture.status, 200, lecture.text);
  assert.equal(cellOf(1, LECTURE_DAY).marks[0].lessonType, 'Mühazirə');
});

test('the single-record routes lock at the server\'s time and keep the cell consistent', async () => {
  const rauf = await login('raliyev');
  // The client's lock time is not believed, and a save without one is locked all the same.
  const grade = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 1, grade: 6, subject: SUBJECT, date: DAY, note: { entryType: 'regular', lessonType: 'Seminar', lockedAt: '1999-01-01' } } });
  assert.equal(grade.status, 201, grade.text);
  assert.ok(grade.json.lockedAt > '2020', 'locked now');
  assert.equal(grade.json.note.lockedAt, undefined);
  assert.equal((await call(`/grades/${grade.json.id}`, { method: 'PUT', token: rauf, body: { grade: 10 } })).status, 423);

  // No grades of another kind beside the saved seminar.
  for (const lessonType of ['Təcrübə', 'Kollokvium']) {
    const extra = await call('/grades', { method: 'POST', token: rauf, body: { studentId: 1, grade: 10, subject: SUBJECT, date: DAY, note: { entryType: 'regular', lessonType } } });
    assert.equal(extra.status, 403, `${lessonType}: ${extra.text}`);
  }
  // An absent cadet takes no grade, and a cadet with a grade is not marked absent.
  assert.equal((await call('/attendance', { method: 'POST', token: rauf, body: { studentId: 2, status: 'qayıb', subject: SUBJECT, date: DAY, lessonType: 'Seminar' } })).status, 201);
  assert.equal((await call('/grades', { method: 'POST', token: rauf, body: { studentId: 2, grade: 9, subject: SUBJECT, date: DAY, note: { entryType: 'regular', lessonType: 'Seminar' } } })).status, 409);
  assert.equal(cellOf(1).grades.length, 1);
  assert.equal(cellOf(2).grades.length, 0);
});

test('a kollokvium may be held in a seminar\'s slot while the day has no seminar records', async () => {
  const rauf = await login('raliyev');
  const kollokvium = await saveLesson(rauf, { lessonKind: 'kollokvium', entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }] });
  assert.equal(kollokvium.status, 200, kollokvium.text);
  assert.equal(cellOf(1).grades[0].note.lessonType, 'Kollokvium');
  // The timetable's own seminar stays open beside it, in cells of its own.
  const seminar = await saveLesson(rauf, { entries: [{ studentId: 2, status: 'iştirak edir', grade: 5 }] });
  assert.equal(seminar.status, 200, seminar.text);
  // But once seminar records exist a second kollokvium cadet cannot be added.
  db().grades = db().grades.filter((item) => item.note?.lessonType !== 'Kollokvium');
  db().attendance = db().attendance.filter((item) => item.lessonType !== 'Kollokvium');
  assert.equal((await saveLesson(rauf, { lessonKind: 'kollokvium', entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }] })).status, 403);
});

test('a free work\'s score is the sum of ten answers or a total, and stays open to its author', async () => {
  const rauf = await login('raliyev');
  const post = (body) => call('/grades', { method: 'POST', token: rauf, body: { studentId: 1, subject: SUBJECT, date: DAY, ...body } });
  assert.equal((await post({ grade: 2, note: { entryType: 'free-work', answers: [1], totalScore: 1 } })).status, 400, 'ten answers');
  assert.equal((await post({ grade: 9, note: { entryType: 'free-work', answers: [1, 1, 1, 0, 0, 0, 0, 0, 0, 0] } })).status, 400, 'grade is the sum');
  assert.equal((await post({ grade: 12, note: { entryType: 'free-work' } })).status, 400);
  const total = await post({ grade: 7, note: { entryType: 'free-work', totalScore: 10 } });
  assert.equal(total.status, 201, total.text);
  assert.equal(total.json.note.totalScore, 7, 'the server counts the score');
  assert.equal(total.json.lockedAt, undefined);
  const edited = await call(`/grades/${total.json.id}`, { method: 'PUT', token: rauf, body: { grade: 3, note: { entryType: 'free-work', answers: [1, 1, 1, 0, 0, 0, 0, 0, 0, 0] } } });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(edited.json.note.totalScore, 3);
});

test('repeated simultaneous saves of one lesson create each mark once', async () => {
  const token = await login('raliyev');
  const entries = [{ studentId: 1, status: 'iştirak edir', grade: 8 }, { studentId: 2, status: 'qayıb', grade: null }];
  const replies = await Promise.all(Array.from({ length: 8 }, () => saveLesson(token, { entries })));
  assert.ok(replies.every((reply) => reply.status === 200), replies.map((reply) => reply.text).join('\n'));
  assert.equal(replies.reduce((total, reply) => total + reply.json.saved, 0), 2);
  assert.equal(cellOf(1).grades.length, 1);
  assert.equal(cellOf(1).marks.length, 1);
  assert.equal(cellOf(2).marks.length, 1);
  assert.equal(cellOf(2).grades.length, 0);
});

test('two co-teachers with conflicting whole-lesson saves have one complete winner', async () => {
  const seeded = state();
  seeded.schedule.find((row) => row.id === 'sem-13').teacher = 'Rauf Əliyev / Elvin Məmmədov';
  await startApp(seeded);
  const attempts = [
    { login: 'raliyev', id: 't-rauf', entries: [{ studentId: 1, status: 'iştirak edir', grade: 8 }, { studentId: 2, status: 'qayıb', grade: null }] },
    { login: 'emammadov', id: 't-elvin', entries: [{ studentId: 1, status: 'iştirak edir', grade: 2 }, { studentId: 2, status: 'iştirak edir', grade: 7 }] },
  ];
  const tokens = await Promise.all(attempts.map((attempt) => login(attempt.login)));
  const replies = await Promise.all(attempts.map((attempt, index) => saveLesson(tokens[index], { entries: attempt.entries })));
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 423]);
  const winner = attempts[replies.findIndex((reply) => reply.status === 200)];
  for (const entry of winner.entries) {
    const cell = cellOf(entry.studentId);
    assert.equal(cell.marks.length, 1);
    assert.equal(cell.marks[0].status, entry.status);
    assert.equal(cell.marks[0].createdById, winner.id);
    assert.ok(cell.marks[0].lockedAt);
    assert.deepEqual(cell.grades.map((grade) => grade.grade), entry.grade === null ? [] : [entry.grade]);
  }
});

test('a foreign or missing cadet at the end of a batch cannot partially save the first cadet', async () => {
  const token = await login('raliyev');
  const before = structuredClone({ grades: db().grades, attendance: db().attendance });
  for (const [studentId, expected] of [[4, 403], [999999, 404]]) {
    const reply = await saveLesson(token, { entries: [{ studentId: 1, status: 'iştirak edir', grade: 6 }, { studentId, status: 'qayıb', grade: null }] });
    assert.equal(reply.status, expected, reply.text);
    assert.deepEqual({ grades: db().grades, attendance: db().attendance }, before);
  }
});

test('zero and an empty grade stay different through submission and an identical retry', async () => {
  const token = await login('raliyev');
  const entries = [{ studentId: 1, status: 'iştirak edir', grade: 0 }, { studentId: 2, status: 'iştirak edir', grade: null }];
  const saved = await saveLesson(token, { entries });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(cellOf(1).grades.map((grade) => grade.grade), [0]);
  assert.equal(cellOf(2).grades.length, 0);
  assert.equal(cellOf(2).marks[0].status, 'iştirak edir');
  const retry = await saveLesson(token, { entries });
  assert.deepEqual([retry.status, retry.json.saved, retry.json.unchanged], [200, 0, 2]);
});

for (const count of [400, 401]) {
  test(`a joint lecture ${count === 400 ? 'accepts 400 cadets' : 'rejects 401 cadets without saving a partial roster'}`, async () => {
    const seeded = state();
    const cadets = Array.from({ length: count }, (_, index) => ({ id: 1000 + index, name: `Kursant${index}`, surname: 'Sınaq', course: 2, team: 1 + index % 4, studentNumber: `AZ${40000 + index}` }));
    seeded.students.push(...cadets);
    for (const team of [2, 3, 4]) seeded.schedule.push({ ...seeded.schedule.find((row) => row.id === 'lec-14'), id: `lecture-team-${team}`, team });
    await startApp(seeded);
    const before = structuredClone(db().attendance);
    const saved = await saveLesson(await login('raliyev'), { date: LECTURE_DAY, lessonKind: 'lecture', entries: cadets.map((cadet) => ({ studentId: cadet.id, status: 'iştirak edir', grade: null })) });
    assert.equal(saved.status, count === 400 ? 200 : 400, saved.text);
    if (count === 400) {
      const marks = db().attendance.filter((record) => record.date === LECTURE_DAY);
      assert.equal(marks.length, 400);
      assert.equal(new Set(marks.map((record) => record.studentId)).size, 400);
      assert.ok(marks.every((record) => record.lockedAt && record.lessonType === 'Mühazirə'));
    } else assert.deepEqual(db().attendance, before);
  });
}
