// Moving cadets between platoons at once, and the cadets per platoon for leadership's platoon grid.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(() => startApp());
after(stopApp);

test('the meta tells how many cadets each platoon has', async () => {
  const response = await call('/students/meta', { token: await login('admin') });
  const counts = response.json.activeCountsByTeam;
  assert.deepEqual(counts.find((item) => item.course === 2 && item.team === 1), { course: 2, team: 1, count: 2 });
  assert.deepEqual(counts.find((item) => item.course === 2 && item.team === 2), { course: 2, team: 2, count: 1 });
});

test('cadets move to another platoon together; their grades keep the platoon they were given in', async () => {
  const token = await login('admin');
  const gradeBefore = db().grades.find((grade) => grade.studentId === 1);
  const response = await call('/students/move', { method: 'POST', token, body: { ids: [1, 2], course: 2, team: 2 } });
  assert.equal(response.status, 200, response.text);
  assert.deepEqual(response.json, { moved: 2, platoonSize: 3 });
  assert.deepEqual(db().students.filter((student) => student.team === 2 && student.course === 2).map((student) => student.id).sort(), [1, 2, 3]);
  assert.equal(db().grades.find((grade) => grade.id === gradeBefore.id).teamId, gradeBefore.teamId, 'the grade stays where it was given');
  const audit = await call('/audit?q=köçürüldü', { token });
  assert.equal(audit.json.total, 1);
});

test('a move is refused to a platoon that does not exist, and to inspectors (İdarəetmə is leadership\'s)', async () => {
  const admin = await login('admin');
  assert.equal((await call('/students/move', { method: 'POST', token: admin, body: { ids: [1], course: 2, team: 40 } })).status, 400);
  assert.equal((await call('/students/move', { method: 'POST', token: admin, body: { ids: [999], course: 2, team: 2 } })).status, 404);
  const own = await login('inspektor2');
  assert.equal((await call('/students/move', { method: 'POST', token: own, body: { ids: [1], course: 2, team: 2 } })).status, 403, 'not even within their own course');
  assert.equal((await call('/students/move', { method: 'POST', token: admin, body: { ids: [1], course: 2, team: 2 } })).status, 200);
});
