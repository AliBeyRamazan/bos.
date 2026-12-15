import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const cyberClub = {
  name: 'Kiber klub',
  description: 'Kibercinayətkarlığın araşdırılması',
  leaderId: 't-rauf',
  capacity: 2,
  courses: [2, 3],
  requirements: ['Orta bal 60-dan yuxarı', '  Orta bal 60-dan yuxarı  ', ''],
  skills: ['Rəqəmsal izlərin toplanması'],
  meetingTime: 'Çərşənbə, 16:00',
};

test('leadership creates a club; the lists are cleaned and the name must be unique', async () => {
  const admin = await login('admin');
  const created = await call('/clubs', { method: 'POST', token: admin, body: cyberClub });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.name, 'Kiber klub');
  assert.equal(created.json.leaderName, 'Rauf Əliyev');
  assert.deepEqual(created.json.requirements, ['Orta bal 60-dan yuxarı'], 'empty and repeated lines are dropped');
  assert.equal(created.json.active, true);
  assert.equal(created.json.memberCount, 0);

  const again = await call('/clubs', { method: 'POST', token: admin, body: { ...cyberClub, name: 'kiber  KLUB' } });
  assert.equal(again.status, 400);
  assert.match(again.json.error.message, /artıq var/);

  const wrongCourse = await call('/clubs', { method: 'POST', token: admin, body: { ...cyberClub, name: 'Başqa', courses: [7] } });
  assert.equal(wrongCourse.status, 400);
  const extraField = await call('/clubs', { method: 'POST', token: admin, body: { ...cyberClub, name: 'Üçüncü', members: [1] } });
  assert.equal(extraField.status, 400, 'members are changed only through the member routes');

  const list = await call('/clubs', { token: admin });
  assert.equal(list.status, 200);
  assert.equal(list.json.length, 1);
  assert.equal(db().clubs.length, 1);
});

test('clubs are closed to inspectors and teachers', async () => {
  for (const username of ['inspektor2', 'raliyev']) {
    const token = await login(username);
    assert.equal((await call('/clubs', { token })).status, 403);
    assert.equal((await call('/clubs', { method: 'POST', token, body: cyberClub })).status, 403);
  }
});

test('cadets join within the allowed courses and the free places; leaving frees a place', async () => {
  const admin = await login('admin');
  const club = (await call('/clubs', { method: 'POST', token: admin, body: cyberClub })).json;
  const join = (studentId, entryScore) => call(`/clubs/${club.id}/members`, { method: 'POST', token: admin, body: entryScore === undefined ? { studentId } : { studentId, entryScore } });

  const first = await join(1, 86.5);
  assert.equal(first.status, 201, first.text);
  assert.equal(first.json.members[0].surname, 'Rzayev');
  assert.equal(first.json.members[0].entryScore, 86.5);
  assert.equal((await join(1)).status, 409, 'a member cannot join twice');
  assert.equal((await join(2, 101)).status, 400, 'the entry score is out of 100');
  assert.equal((await join(4)).status, 201, 'a 3rd-course cadet may join');
  const full = await join(2);
  assert.equal(full.status, 409);
  assert.match(full.json.error.message, /boş yer/);

  // Fewer places than members is refused; leaving frees a place.
  const shrink = await call(`/clubs/${club.id}`, { method: 'PUT', token: admin, body: { ...cyberClub, capacity: 1 } });
  assert.equal(shrink.status, 400);
  const left = await call(`/clubs/${club.id}/members/4`, { method: 'DELETE', token: admin });
  assert.equal(left.status, 200, left.text);
  assert.equal(left.json.memberCount, 1);
  assert.equal((await join(2)).status, 201);

  // A course outside the club's courses is refused, and so is any cadet once the club is inactive.
  const firstCourse = await call(`/clubs/${club.id}`, { method: 'PUT', token: admin, body: { ...cyberClub, capacity: 5, courses: [3] } });
  assert.equal(firstCourse.status, 200, firstCourse.text);
  const outside = await join(3);
  assert.equal(outside.status, 409);
  assert.match(outside.json.error.message, /3-cü kurs/);
  await call(`/clubs/${club.id}`, { method: 'PUT', token: admin, body: { ...cyberClub, capacity: 5, courses: [], active: false } });
  assert.equal((await join(3)).status, 409);
});

test('a deleted club is gone, and the changes appear in the audit log', async () => {
  const admin = await login('admin');
  const club = (await call('/clubs', { method: 'POST', token: admin, body: cyberClub })).json;
  await call(`/clubs/${club.id}/members`, { method: 'POST', token: admin, body: { studentId: 1 } });
  const removed = await call(`/clubs/${club.id}`, { method: 'DELETE', token: admin });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(db().clubs.length, 0);
  assert.equal((await call(`/clubs/${club.id}`, { method: 'DELETE', token: admin })).status, 404);

  const actions = db().auditLog.filter((entry) => entry.category === 'Dərnəklər').map((entry) => entry.action);
  assert.ok(actions.includes('Dərnək yaradıldı'), actions.join(', '));
  assert.ok(actions.includes('Kursant dərnəyə qəbul edildi'), actions.join(', '));
  assert.ok(actions.includes('Dərnək silindi'), actions.join(', '));
});
