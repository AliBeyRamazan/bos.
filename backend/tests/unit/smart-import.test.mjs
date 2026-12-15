import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const subjectId = () => db().subjects.find((subject) => subject.name === 'Cinayət hüququ').id;

test('an imported "gəlmədi" is kept apart from the scores, and a later score replaces it', async () => {
  const admin = await login('admin');
  await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [10] } });
  const save = (entries) => call('/exams/results', {
    method: 'PUT',
    token: admin,
    body: { type: 'midterm', course: 2, team: 1, subject: 'Cinayət hüququ', sequence: 1, date: '2026-10-01', source: 'import', entries },
  });
  const first = await save([{ studentId: 1, absent: true }, { studentId: 2, score: 8.6 }]);
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.absent, 1);
  assert.equal(first.json.saved, 1);
  assert.equal(db().examAbsences.length, 1);
  assert.equal(db().examResults.filter((result) => Number(result.studentId) === 1).length, 0, 'no score for the absent cadet');

  // The same file again adds nothing; a cadet with a score is not marked absent.
  const again = await save([{ studentId: 1, absent: true }, { studentId: 2, absent: true }]);
  assert.equal(again.json.absent, 0);
  assert.equal(db().examAbsences.length, 1);

  // A score saved later replaces the note.
  assert.equal((await save([{ studentId: 1, score: 7 }])).status, 200);
  assert.equal(db().examAbsences.length, 0);
});

test('a midterm timetable imports into the calendar, per course, subject and stage', async () => {
  const admin = await login('admin');
  const events = [
    { course: 2, subject: 'Mülki hüquq-1', sequence: 1, date: '2026-10-27', time: '15:30–17:55', topics: '1-7' },
    { course: 2, subject: 'Mülki hüquq-1', sequence: 2, date: '2026-12-15', time: '15:30–17:55', topics: '1-14' },
    { course: 3, subject: 'Kriminalistika', sequence: 1, date: '2026-11-03', time: '', topics: '' },
  ];
  const imported = await call('/schedule/calendar/midterms', { method: 'POST', token: admin, body: { events } });
  assert.equal(imported.status, 200, imported.text);
  assert.equal(imported.json.total, 3);

  const calendar = await call('/schedule/calendar', { token: admin });
  const midterms = calendar.json.events.filter((event) => event.kind === 'araliq_imtahani' && event.subject);
  assert.deepEqual(midterms.map((event) => [event.start, event.courses, event.subject, event.sequence]), [
    ['2026-10-27', [2], 'Mülki hüquq-1', 1],
    ['2026-11-03', [3], 'Kriminalistika', 1],
    ['2026-12-15', [2], 'Mülki hüquq-1', 2],
  ]);
  assert.match(midterms[0].name, /Mülki hüquq-1 \(1-ci mərhələ, mövzular 1-7\)/);

  // A new version of the timetable replaces the stage, it does not add a second one.
  const moved = await call('/schedule/calendar/midterms', { method: 'POST', token: admin, body: { events: [{ ...events[0], date: '2026-10-28' }] } });
  assert.equal(moved.json.replaced, 1);
  const after = (await call('/schedule/calendar', { token: admin })).json.events.filter((event) => event.subject === 'Mülki hüquq-1');
  assert.deepEqual(after.map((event) => [event.start, event.sequence]), [['2026-10-28', 1], ['2026-12-15', 2]]);

  // Inspectors import only their courses; teachers not at all; a bad line is refused whole.
  const inspector = await login('inspektor2');
  assert.equal((await call('/schedule/calendar/midterms', { method: 'POST', token: inspector, body: { events: [events[0]] } })).status, 200);
  assert.equal((await call('/schedule/calendar/midterms', { method: 'POST', token: inspector, body: { events: [events[2]] } })).status, 403);
  assert.equal((await call('/schedule/calendar/midterms', { method: 'POST', token: await login('raliyev'), body: { events } })).status, 403);
  assert.equal((await call('/schedule/calendar/midterms', { method: 'POST', token: admin, body: { events: [{ ...events[0], date: '27.10.2026' }] } })).status, 400);

  // The import is in the audit log.
  assert.ok(db().auditLog.some((entry) => entry.action === 'Aralıq yoxlamaların cədvəli fayldan idxal edildi'));
});
