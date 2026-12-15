// Reference data kept on the site instead of a developer's script: the academic calendar, the rooms,
// a subject's MTP hours and the exam commission of a subject.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(() => startApp());
after(stopApp);

test('leadership keeps the academic calendar: checked, sorted, read by every screen', async () => {
  const admin = await login('admin');
  const teacher = await login('raliyev');
  const events = [
    { name: 'Novruz bayramı', start: '2027-03-20', end: '2027-03-24', courses: [], kind: 'ders_yoxdur', blocksLessons: true },
    { name: 'Andiçmə mərasimi', start: '2026-09-15', courses: [1], kind: 'andicme_merasimi' },
  ];
  assert.equal((await call('/admin/calendar', { method: 'PUT', token: teacher, body: { events } })).status, 403);
  const wrong = await call('/admin/calendar', { method: 'PUT', token: admin, body: { events: [{ name: 'Səhv', start: '2026-10-10', end: '2026-10-01' }] } });
  assert.equal(wrong.status, 400);
  assert.match(wrong.json.error.message, /Səhv.*tarix/);
  const fifth = await call('/admin/calendar', { method: 'PUT', token: admin, body: { events: [{ name: 'X', start: '2026-10-10', courses: [5] }] } });
  assert.equal(fifth.status, 400, 'there are four courses');
  const saved = await call('/admin/calendar', { method: 'PUT', token: admin, body: { events } });
  assert.equal(saved.status, 200, saved.text);
  const read = await call('/schedule/calendar', { token: teacher });
  assert.deepEqual(read.json.events.map((event) => [event.name, event.end, event.blocksLessons]), [['Andiçmə mərasimi', '2026-09-15', false], ['Novruz bayramı', '2027-03-24', true]]);
  assert.ok(db().auditLog.some((entry) => entry.action === 'Akademik təqvim dəyişdirildi'));
});

test('the rooms are kept with their kind and seats; a room named twice is refused', async () => {
  const admin = await login('admin');
  const twice = await call('/admin/rooms', { method: 'PUT', token: admin, body: { rooms: [{ name: '101', capacity: 30 }, { name: '101', capacity: 20 }] } });
  assert.equal(twice.status, 400);
  const saved = await call('/admin/rooms', { method: 'PUT', token: admin, body: { rooms: [{ name: 'E-401', kind: 'lecture', capacity: 120 }, { name: '101', kind: 'seminar', capacity: 30 }] } });
  assert.equal(saved.status, 200, saved.text);
  const rooms = (await call('/schedule/rooms', { token: admin })).json.rooms;
  assert.deepEqual(rooms.map((room) => [room.name, room.capacity]), [['101', 30], ['E-401', 120]]);
});

test('a subject\'s MTP hours are set per course; the total is never below its parts', async () => {
  const admin = await login('admin');
  const below = await call('/admin/subjects/s-ch/plan', { method: 'PUT', token: admin, body: { plan: [{ course: 2, total: 10, lecture: 20, seminar: 10 }] } });
  assert.equal(below.status, 400);
  const saved = await call('/admin/subjects/s-ch/plan', { method: 'PUT', token: admin, body: { plan: [{ course: 2, lecture: 20, seminar: 24, practice: 0, kollokvium: 2 }] } });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(db().subjects.find((subject) => subject.id === 's-ch').plan, [{ course: 2, total: 46, lecture: 20, seminar: 24, practice: 0, kollokvium: 2 }]);
  const curriculum = await call('/statistics/curriculum?course=2', { token: admin });
  assert.equal(curriculum.status, 200);
});

test('an exam commission is kept on the server for the subject, for every computer', async () => {
  const inspector = await login('inspektor2');
  const saved = await call('/exams/commission', { method: 'PUT', token: inspector, body: { subject: 'Cinayət hüququ', chair: 'Polkovnik A. Əliyev', members: ['B. Quliyev', 'C. Həsənov'], head: 'D. Məmmədov' } });
  assert.equal(saved.status, 200, saved.text);
  const admin = await login('admin');
  const read = await call(`/exams/commission?subject=${encodeURIComponent('cinayət hüququ')}`, { token: admin });
  assert.deepEqual(read.json.commission, { chair: 'Polkovnik A. Əliyev', members: ['B. Quliyev', 'C. Həsənov'], head: 'D. Məmmədov' });
  const teacher = await login('raliyev');
  assert.equal((await call('/exams/commission?subject=x', { token: teacher })).status, 403);
});
