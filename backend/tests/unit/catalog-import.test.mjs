// Kafedras, subjects and platoons from the electronic timetable: only what is missing is added, all
// of it or nothing, the same file twice adds nothing, and a removed platoon does not come back.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(() => startApp());
after(stopApp);

const body = (extra = {}) => ({
  kafedras: ['Cinayət hüququ kafedrası', 'Hərbi kafedrası'],
  subjects: [
    { name: 'Cinayət hüququ', kafedra: 'Hərbi kafedrası' },
    { name: 'Atəş hazırlığı', kafedra: 'Hərbi kafedrası' },
    { name: 'Atəş hazırlığı [İT]', kafedra: 'hərbi kafedrası' },
  ],
  teams: [{ course: 1, team: 1 }, { course: 1, team: 2 }],
  ...extra,
});

test('the check tells what is new and what the journal has; a bad row refuses the whole import', async () => {
  const token = await login('admin');
  const checked = await call('/admin/catalog/import/check', { method: 'POST', token, body: body() });
  assert.equal(checked.status, 200, checked.text);
  assert.deepEqual(checked.json.problems, []);
  assert.deepEqual(checked.json.kafedras, [{ name: 'Cinayət hüququ kafedrası', exists: true }, { name: 'Hərbi kafedrası', exists: false }]);
  assert.deepEqual(checked.json.subjects[0], { name: 'Cinayət hüququ', kafedra: 'Cinayət hüququ kafedrası', exists: 'Cinayət hüququ kafedrası' }, 'an existing subject stays in its kafedra');
  assert.deepEqual(checked.json.teams, [{ course: 1, team: 1, exists: true }, { course: 1, team: 2, exists: false }]);

  const bad = body({ subjects: [...body().subjects, { name: 'Naməlum fənn', kafedra: 'Yox kafedrası' }], teams: [{ course: 7, team: 1 }] });
  const report = await call('/admin/catalog/import/check', { method: 'POST', token, body: bad });
  assert.equal(report.json.problems.length, 2);
  assert.match(report.json.problems[0], /Naməlum fənn: kafedra tapılmadı/);
  assert.match(report.json.problems[1], /Kurs 1-4/);
  const kafedrasBefore = db().kafedras.length;
  const refused = await call('/admin/catalog/import', { method: 'POST', token, body: bad });
  assert.equal(refused.status, 400);
  assert.equal(db().kafedras.length, kafedrasBefore, 'nothing is written');
  assert.equal(db().subjects.length, 2);
});

test('the import adds only what is missing, with codes; the same file again adds nothing', async () => {
  const token = await login('admin');
  const imported = await call('/admin/catalog/import', { method: 'POST', token, body: body() });
  assert.equal(imported.status, 201, imported.text);
  assert.deepEqual(imported.json, { kafedras: ['Hərbi kafedrası'], subjects: 2, teams: 1 });
  const subject = db().subjects.find((item) => item.name === 'Atəş hazırlığı');
  assert.equal(subject.kafedra, 'Hərbi kafedrası');
  assert.equal(subject.code, 'AH');
  assert.equal(db().subjects.find((item) => item.name === 'Atəş hazırlığı [İT]').code, 'AH-İT');
  assert.equal(db().subjects.find((item) => item.name === 'Cinayət hüququ').kafedra, 'Cinayət hüququ kafedrası', 'not moved');
  assert.deepEqual(db().courseLifecycle.teamsByCourse['1'], [1, 2]);
  const meta = await call('/students/meta', { token });
  assert.deepEqual(meta.json.teamsByCourse.find((item) => item.course === 1).teams, [1, 2]);

  const again = await call('/admin/catalog/import', { method: 'POST', token, body: body() });
  assert.equal(again.status, 200);
  assert.deepEqual(again.json, { kafedras: [], subjects: 0, teams: 0 });
  assert.equal(db().subjects.length, 4);
});

test('a platoon leadership removed is not brought back', async () => {
  const token = await login('admin');
  db().courseLifecycle.removedTeamsByCourse = { 2: [3] };
  const checked = await call('/admin/catalog/import/check', { method: 'POST', token, body: { kafedras: [], subjects: [], teams: [{ course: 2, team: 3 }] } });
  assert.equal(checked.status, 200, checked.text);
  assert.deepEqual(checked.json.teams, [{ course: 2, team: 3, exists: false, removed: true }]);
  const imported = await call('/admin/catalog/import', { method: 'POST', token, body: { kafedras: [], subjects: [], teams: [{ course: 2, team: 3 }] } });
  assert.deepEqual(imported.json, { kafedras: [], subjects: 0, teams: 0 });
  assert.deepEqual(db().courseLifecycle.teamsByCourse['2'], [1, 2]);
});

test('platoons need the cadets\' right; teachers have none of it', async () => {
  const teacher = await login('raliyev');
  assert.equal((await call('/admin/catalog/import/check', { method: 'POST', token: teacher, body: body() })).status, 403);
  db().teachers['admin-1'].rights = { 'management.catalog': 'edit', 'management.students': 'view', 'management.overview': 'view' };
  const token = await login('admin');
  const refused = await call('/admin/catalog/import', { method: 'POST', token, body: body() });
  assert.equal(refused.status, 403);
  assert.match(refused.json.error.message, /Kursantlar və taqımlar/);
  const catalogOnly = await call('/admin/catalog/import', { method: 'POST', token, body: body({ teams: [{ course: 1, team: 1 }] }) });
  assert.equal(catalogOnly.status, 201, catalogOnly.text);
  assert.equal(catalogOnly.json.teams, 0);
});
