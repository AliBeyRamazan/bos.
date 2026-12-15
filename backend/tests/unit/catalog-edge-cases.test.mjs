import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { renameKafedraEverywhere } from '../../dist/services/catalog.js';
beforeEach(() => startApp());
after(stopApp);

test('renaming a kafedra follows active, graduate and deleted snapshots without changing unrelated data', () => {
  const state = db();
  state.archivedStudents.push({ id: 90, kafedra: 'General' });
  state.deletedArchive.push({ data: { kafedra: { name: 'General' }, students: [{ kafedra: 'General' }], subjects: [{ kafedra: 'General' }] } });
  renameKafedraEverywhere(state, 'General', 'Yeni kafedra');
  assert.equal(state.teachers['admin-1'].kafedra, 'Yeni kafedra');
  assert.ok(state.students.every((student) => student.kafedra === 'Yeni kafedra'));
  assert.equal(state.archivedStudents[0].kafedra, 'Yeni kafedra');
  const archived = state.deletedArchive[0].data;
  assert.equal(archived.kafedra.name, 'Yeni kafedra');
  assert.equal(archived.students[0].kafedra, 'Yeni kafedra');
  assert.equal(archived.subjects[0].kafedra, 'Yeni kafedra');
  assert.equal(state.teachers['t-rauf'].kafedra, 'Cinayət hüququ kafedrası');
});

test('catalog rejects oversized lists, malformed names and invalid teams before writing any entry', async () => {
  const token = await login('admin'); const before = structuredClone({ kafedras: db().kafedras, subjects: db().subjects });
  for (const body of [
    { kafedras: Array(101).fill('Kafedra') }, { subjects: Array(501).fill({ name: 'Fənn', kafedra: 'General' }) }, { teams: Array(401).fill({ course: 2, team: 1 }) },
    { kafedras: [''] }, { subjects: [{ name: 'x', kafedra: 'General' }] }, { teams: [{ course: 2, team: 51 }] },
  ]) {
    const reply = await call('/admin/catalog/import', { method: 'POST', token, body });
    assert.equal(reply.status, 400, reply.text);
    assert.deepEqual({ kafedras: db().kafedras, subjects: db().subjects }, before);
  }
});

test('catalog deduplicates repeated input and generates unique codes for names with the same initials', async () => {
  const reply = await call('/admin/catalog/import', { method: 'POST', token: await login('admin'), body: {
    kafedras: ['General', 'General'], subjects: [{ name: 'Yeni Fənn', kafedra: 'General' }, { name: 'Yeni Fənn', kafedra: 'General' }, { name: 'Yaşıl Fənn', kafedra: 'General' }], teams: [{ course: 2, team: 1 }, { course: 2, team: 1 }],
  } });
  assert.equal(reply.status, 201, reply.text); assert.equal(reply.json.subjects, 2);
  assert.deepEqual(db().subjects.filter((item) => /Fənn/.test(item.name)).map((item) => item.code).sort(), ['YF', 'YF2']);
});
