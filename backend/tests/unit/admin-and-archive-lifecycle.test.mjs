import assert from 'node:assert/strict';
import { register } from 'node:module';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
register('./fault-db-hooks.mjs', import.meta.url);
const { setBeforeWrite } = await import('./fault-database.mjs');
const { db, call, login, startApp, stopApp } = await import('./helpers.mjs');
const admin = await import('../../dist/services/admin.js');
const { getDeletedArchiveEntry, restoreDeletedArchiveEntry } = await import('../../dist/services/deletedArchive.js');
beforeEach(() => { setBeforeWrite(null); return startApp(); }); after(stopApp); afterEach(() => mock.restoreAll());
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
const req = (id, body = {}, actor = 'admin-1') => ({ teacher: { id: actor }, params: { id }, query: {}, body });

test('a department and subject can be created, duplicate names are rejected and an empty legacy catalog is repaired', async () => {
  const token = await login('admin');
  const created = await call('/admin/kafedras', { method: 'POST', token, body: { name: 'Yeni kafedra' } });
  assert.equal(created.status, 201, created.text); assert.equal(db().kafedras.at(-1).name, 'Yeni kafedra');
  assert.equal((await call('/admin/kafedras', { method: 'POST', token, body: { name: 'Yeni kafedra' } })).status, 400);
  const subject = await call('/admin/subjects', { method: 'POST', token, body: { name: 'Yeni fənn', code: 'NEW', kafedra: 'Yeni kafedra' } });
  assert.equal(subject.status, 201, subject.text); assert.ok(db().subjects.some((row) => row.id === subject.json.id));
  db().kafedras = undefined; const res = response(); await admin.createKafedra(req('', { name: 'Bərpa' }), res);
  assert.equal(res.statusCode, 201); assert.equal(db().kafedras[0].name, 'Bərpa');
});

test('deleting a department detaches its teachers and cadets, then restoring it restores these links', async () => {
  db().students[0].kafedra = 'Cinayət hüququ kafedrası';
  const token = await login('admin'); const removed = await call('/admin/kafedras/k-ch', { method: 'DELETE', token });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(db().teachers['t-rauf'].kafedra, ''); assert.equal(db().students[0].kafedra, '');
  const entry = db().deletedArchive.at(-1);
  const restored = response(); await restoreDeletedArchiveEntry(req(entry.id), restored);
  assert.equal(restored.statusCode, 200, JSON.stringify(restored.body));
  assert.equal(db().teachers['t-rauf'].kafedra, 'Cinayət hüququ kafedrası'); assert.equal(db().students[0].kafedra, 'Cinayət hüququ kafedrası');
});

test('a restored team recovers inspector assignments but never overwrites a later department choice', async () => {
  db().teachers['insp-2'].assignedCourses = [{ course: 2, team: 1 }]; db().teachers['t-elvin'].assignedCourses = null;
  const token = await login('admin'); const removed = await call('/students/teams/2/1', { method: 'DELETE', token });
  assert.equal(removed.status, 200, removed.text);
  const entry = db().deletedArchive.at(-1);
  entry.data.inspectorAssignments.push({ teacherId: 't-rauf', course: 2, team: 1 }, { teacherId: 'missing', course: 2, team: 1 });
  const res = response(); await restoreDeletedArchiveEntry(req(entry.id), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body)); assert.deepEqual(db().teachers['insp-2'].assignedCourses, [{ course: 2, team: 1 }]);
});

test('archive restoration refuses a department created later and an entry removed by a previous writer', async () => {
  const token = await login('admin'); await call('/admin/kafedras/k-ch', { method: 'DELETE', token });
  const entry = db().deletedArchive.at(-1); db().kafedras.push({ id: 'new-copy', name: entry.data.kafedra.name });
  const conflict = response(); await restoreDeletedArchiveEntry(req(entry.id), conflict); assert.equal(conflict.statusCode, 409);
  db().kafedras.pop(); setBeforeWrite((state) => { state.deletedArchive = []; });
  const gone = response(); await restoreDeletedArchiveEntry(req(entry.id), gone); assert.equal(gone.statusCode, 404); assert.ok(!db().kafedras.some((row) => row.id === 'k-ch'));
  const absent = response(); getDeletedArchiveEntry(req('missing'), absent); assert.equal(absent.statusCode, 404);
});

test('deleting an account removes it, and the last administrator is protected', async () => {
  const res = response(); await admin.deleteTeacher(req('t-rauf'), res);
  assert.equal(res.statusCode, 200); assert.equal(db().teachers['t-rauf'], undefined);
  for (const handler of [admin.deleteTeacher, admin.deactivateTeacher]) {
    const denied = response(); await handler(req('admin-1', {}, 't-elvin'), denied); assert.equal(denied.statusCode, 400); assert.ok(db().teachers['admin-1']);
  }
});

test('account deletion and deactivation recheck the last administrator inside their write', async () => {
  for (const handler of [admin.deleteTeacher, admin.deactivateTeacher]) {
    await startApp(); db().teachers['t-elvin'].isAdmin = true;
    setBeforeWrite((state) => { state.teachers['admin-1'].isAdmin = false; });
    const res = response(); await handler(req('t-elvin'), res);
    assert.equal(res.statusCode, 400); assert.equal(db().teachers['t-elvin'].isAdmin, true); assert.notEqual(db().teachers['t-elvin'].isActive, false);
  }
});

test('account creation and edits recheck usernames after a competing writer', async () => {
  const body = { username: 'AZ00999', name: 'Yeni', surname: 'Müəllim', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası', password: 'Test123!' };
  for (const handler of [admin.createTeacher, admin.updateTeacher]) {
    await startApp(); setBeforeWrite((state) => { state.teachers['t-elvin'].username = 'AZ00999'; });
    const res = response(); await handler(req('t-rauf', body), res);
    assert.equal(res.statusCode, 400, JSON.stringify(res.body)); assert.equal(Object.values(db().teachers).filter((teacher) => teacher.username === 'AZ00999').length, 1);
  }
});
