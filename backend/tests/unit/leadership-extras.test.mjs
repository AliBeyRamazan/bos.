// The cadets' family situation, the curriculum and a teacher's plan against the timetable, rooms
// and the academic calendar, and the clubs' meetings.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, stopApp, call, login, db } from './helpers.mjs';

const errorOf = (response) => response.json?.error?.message ?? response.json?.error;

beforeEach(() => startApp());
after(stopApp);

test('the family situation is set by leadership or the course\'s inspector and never reaches teachers', async () => {
  const admin = await login('admin');
  let response = await call('/students/1/family', { method: 'PUT', token: admin, body: { familyStatus: 'ata-yoxdur', guardian: 'emi', familyNote: 'Atası vəfat edib' } });
  assert.equal(response.status, 200);
  assert.deepEqual({ status: response.json.family.status, guardian: response.json.family.guardian, note: response.json.family.note }, { status: 'ata-yoxdur', guardian: 'emi', note: 'Atası vəfat edib' });
  assert.ok(db().auditLog.some((entry) => entry.action === 'Kursantın ailə vəziyyəti qeyd edildi'));

  assert.equal((await call('/students/1/family', { method: 'PUT', token: admin, body: { familyStatus: 'bilinmir', guardian: '' } })).status, 400);
  // The inspector of course 2 may, the one of course 3 may not.
  assert.equal((await call('/students/1/family', { method: 'PUT', token: await login('inspektor2'), body: { familyStatus: 'tam', guardian: '' } })).status, 200);
  assert.equal((await call('/students/1/family', { method: 'PUT', token: await login('inspektor3'), body: { familyStatus: 'tam', guardian: '' } })).status, 403);

  const teacher = await login('raliyev');
  assert.equal((await call('/students/1/family', { method: 'PUT', token: teacher, body: { familyStatus: 'tam', guardian: '' } })).status, 403);
  const list = await call('/students?course=2&team=1', { token: teacher });
  assert.equal(list.status, 200);
  const rows = list.json.data || list.json;
  assert.ok(rows.length > 0 && rows.every((row) => !('family' in row)), 'teachers do not get the family situation');
  const managers = await call('/students?course=2&team=1', { token: admin });
  assert.ok((managers.json.data || managers.json).some((row) => row.family?.status === 'tam'));

  // Empty values clear it.
  assert.equal((await call('/students/1/family', { method: 'PUT', token: admin, body: { familyStatus: '', guardian: '', familyNote: '' } })).json.family, null);
});

test('the curriculum of one platoon and a teacher\'s plan count the timetable\'s hours', async () => {
  db().subjects.find((subject) => subject.name === 'Cinayət hüququ').plan = [{ course: 2, total: 4, lecture: 0, seminar: 4, practice: 0, kollokvium: 0 }];
  const admin = await login('admin');
  const all = await call('/statistics/curriculum?course=2', { token: admin });
  assert.equal(all.status, 200);
  const platoon = await call('/statistics/curriculum?course=2&team=1', { token: admin });
  const subject = platoon.json.subjects.find((row) => row.subject === 'Cinayət hüququ');
  assert.equal(subject.teams, 1);
  assert.equal(subject.planned.total, 4);

  const plan = await call(`/statistics/teacher-plan?teacher=${encodeURIComponent('Rauf Əliyev')}`, { token: admin });
  assert.equal(plan.status, 200);
  const row = plan.json.rows.find((item) => item.subject === 'Cinayət hüququ');
  assert.equal(row.platoons, 1);
  assert.equal(row.scheduled.total, 2, 'one seminar pair of the exact name');
  assert.equal(row.planned.total, 4, 'the MTP of the platoon he teaches');
  assert.equal((await call('/statistics/teacher-plan', { token: admin })).status, 400);
  assert.equal((await call('/statistics/teacher-plan?teacher=Rauf', { token: await login('raliyev') })).status, 403);
});

test('rooms and the calendar are read from the state; an inspector sees the events of their courses', async () => {
  db().rooms = [{ name: 'E-401', title: 'E korpusu, 401', kind: 'lecture', capacity: 100 }];
  db().calendarEvents = [
    { start: '2026-11-09', end: '2026-11-10', name: 'Dərs keçirilməyən gün', courses: [], kind: 'ders_yoxdur', blocksLessons: true },
    { start: '2026-10-12', end: '2026-10-17', name: 'Səhra təlimi', courses: [4], kind: 'sehra_telimi', blocksLessons: true },
  ];
  const rooms = await call('/schedule/rooms', { token: await login('admin') });
  assert.deepEqual(rooms.json.rooms, [{ name: 'E-401', title: 'E korpusu, 401', kind: 'lecture', capacity: 100 }]);
  const events = await call('/schedule/calendar', { token: await login('inspektor2') });
  assert.deepEqual(events.json.events.map((event) => event.name), ['Dərs keçirilməyən gün']);
  assert.equal((await call('/schedule/calendar', { token: await login('admin') })).json.events.length, 2);
});

test('a club meeting keeps its present members, and the members\' results stand beside their courses', async () => {
  const admin = await login('admin');
  const created = await call('/clubs', { method: 'POST', token: admin, body: { name: 'Kiber klub', description: '', capacity: 10, courses: [2], requirements: [], skills: [], meetingTime: 'Şənbə', active: true } });
  assert.equal(created.status, 201, errorOf(created));
  const id = created.json.id;
  await call(`/clubs/${id}/members`, { method: 'POST', token: admin, body: { studentId: 1 } });
  await call(`/clubs/${id}/members`, { method: 'POST', token: admin, body: { studentId: 2 } });
  let response = await call(`/clubs/${id}/sessions`, { method: 'POST', token: admin, body: { date: '2099-01-01', present: [1, 4] } });
  assert.equal(response.status, 200, errorOf(response));
  assert.deepEqual(response.json.sessions.map((session) => session.present), [[1]], 'only members are noted present');
  response = await call(`/clubs/${id}/sessions`, { method: 'POST', token: admin, body: { date: '2099-01-01', present: [1, 2] } });
  assert.equal(response.json.sessions.length, 1, 'the same day is replaced');
  assert.equal((await call(`/clubs/${id}/sessions`, { method: 'POST', token: admin, body: { date: 'dünən', present: [] } })).status, 400);
  const insights = await call(`/clubs/${id}/insights`, { token: admin });
  assert.equal(insights.status, 200);
  assert.equal(insights.json.members.length, 2);
  assert.equal(insights.json.summary.peers.count, 1);
});
