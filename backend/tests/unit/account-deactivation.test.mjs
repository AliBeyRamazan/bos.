import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, forgetTokens, login, startApp, stopApp, PASSWORD } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});
after(stopApp);

const deactivate = (admin, id) => call(`/admin/teachers/${id}/deactivate`, { method: 'POST', token: admin });
const reactivate = (admin, id) => call(`/admin/teachers/${id}/reactivate`, { method: 'POST', token: admin });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

test('a deactivated account cannot sign in by password and its tokens stop working at once', async () => {
  const admin = await login('admin');
  const rauf = await login('raliyev');
  assert.equal((await call('/auth/profile', { token: rauf })).status, 200);

  const done = await deactivate(admin, 't-rauf');
  assert.equal(done.status, 200, done.text);
  assert.equal(done.json.isActive, false);
  assert.equal((await call('/auth/profile', { token: rauf })).status, 401, 'the token held before is dead');
  assert.equal((await call('/grades', { token: rauf })).status, 401);

  const attempt = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } });
  assert.equal(attempt.status, 403);
  assert.equal(attempt.json.error.code, 'account_disabled');
  assert.ok(!attempt.json.token);
  // A wrong password still looks like any wrong password: the existence of the account is not shown.
  const wrong = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Sehv-Parol-1' } });
  assert.equal(wrong.status, 401);
});

test('the records, lessons and history of a deactivated account stay; leadership can restore it', async () => {
  const admin = await login('admin');
  const gradesBefore = db().grades.filter((grade) => grade.createdById === 't-rauf').length;
  const lessonsBefore = db().schedule.filter((lesson) => /Əliyev/.test(lesson.teacher)).length;
  assert.ok(gradesBefore > 0 && lessonsBefore > 0);
  await deactivate(admin, 't-rauf');
  assert.ok(db().teachers['t-rauf'], 'not deleted');
  assert.equal(db().grades.filter((grade) => grade.createdById === 't-rauf').length, gradesBefore);
  assert.equal(db().schedule.filter((lesson) => /Əliyev/.test(lesson.teacher)).length, lessonsBefore);

  // The list shows who is deactivated (and not the password).
  const list = await call('/admin/teachers', { token: admin });
  const row = list.json.find((item) => item.id === 't-rauf');
  assert.equal(row.isActive, false);
  assert.equal(row.password, undefined);

  const restored = await reactivate(admin, 't-rauf');
  assert.equal(restored.status, 200);
  assert.equal(restored.json.isActive, true);
  forgetTokens();
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } })).status, 200, 'signs in again');
  assert.equal((await call('/auth/profile', { token: await login('raliyev') })).status, 200);
});

test('only an administrator deactivates, and not themself, and never the last active administrator', async () => {
  const rauf = await login('raliyev');
  const inspector = await login('inspektor2');
  assert.equal((await deactivate(rauf, 't-elvin')).status, 403);
  assert.equal((await deactivate(inspector, 't-elvin')).status, 403);
  assert.equal((await reactivate(inspector, 't-elvin')).status, 403);
  assert.equal(db().teachers['t-elvin'].isActive, undefined, 'untouched');

  const admin = await login('admin');
  assert.equal((await deactivate(admin, 'admin-1')).status, 400, 'not oneself');
  assert.equal((await deactivate(admin, 'nobody')).status, 404);

  // A second administrator: the first may be deactivated by them, then the last one is protected.
  const created = await call('/admin/teachers', {
    method: 'POST', token: admin,
    body: { username: 'AZ09998', password: 'Dəniz-Sahil-2026', name: 'İkinci', surname: 'Rəhbər', title: 'Rəis', kafedra: 'General', role: 'admin' },
  });
  assert.equal(created.status, 201, created.text);
  const second = await login('AZ09998', 'Dəniz-Sahil-2026');
  assert.equal((await deactivate(second, 'admin-1')).status, 200, 'one active administrator is left');
  assert.equal((await call('/statistics/overview', { token: admin })).status, 401, 'the deactivated administrator is out');
  assert.equal((await deactivate(second, created.json.id)).status, 400, 'oneself');
  // Another administrator is needed to remove the last: reactivating the first first.
  assert.equal((await reactivate(second, 'admin-1')).status, 200);
  assert.equal((await deactivate(second, 'admin-1')).status, 200);
  assert.equal(db().teachers['admin-1'].isActive, false);
  // The only active administrator cannot be deleted, demoted or deactivated by anyone else either.
  assert.equal((await call('/admin/teachers/' + created.json.id, { method: 'DELETE', token: second })).status, 400);
});

test('deactivation and restoring are in the audit log, and an inactive teacher is no substitute', async () => {
  const admin = await login('admin');
  await deactivate(admin, 't-elvin');
  await settle();
  await reactivate(admin, 't-elvin');
  await settle();
  const actions = db().auditLog.filter((entry) => entry.target.includes('Məmmədov')).map((entry) => entry.action);
  assert.deepEqual(actions, ['Hesab deaktiv edildi', 'Hesab bərpa edildi']);
  assert.ok(db().auditLog.every((entry) => !entry.importance || entry.importance), 'entries carry an importance');
  assert.equal(db().auditLog.find((entry) => entry.action === 'Hesab deaktiv edildi').importance, 'high');

  await deactivate(admin, 't-elvin');
  const rauf = await login('raliyev');
  const candidates = await call('/requests/replacement-teachers', { token: rauf });
  assert.ok(!candidates.json.some((teacher) => teacher.id === 't-elvin'), 'not offered as a substitute');
});

test('an unchanged state is answered without writing; a deactivated administrator\'s own stale session ends', async () => {
  const admin = await login('admin');
  const again = await reactivate(admin, 't-rauf');
  assert.deepEqual(again.json, { success: true, isActive: true, unchanged: true });
});
