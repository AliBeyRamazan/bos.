// Leadership's account management: accounts from a file (checked first, then all or none), the day
// of each account's last sign-in, and ending another account's sessions.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
const { flushSignIns } = await import('../../dist/services/accountActivity.js');

beforeEach(() => startApp());
after(stopApp);

const row = (extra = {}) => ({ username: 'AZ70001', password: 'Bir-parol-1', name: 'Kənan', surname: 'Məmmədli', kafedra: 'General', ...extra });

test('a file of accounts is checked row by row before anything is written', async () => {
  const token = await login('admin');
  const response = await call('/admin/teachers/import/check', { method: 'POST', token, body: { rows: [
    row(),
    row({ username: 'az70001', name: 'Fuad', surname: 'Əliyev' }),
    row({ username: 'raliyev', name: 'Orxan', surname: 'Səfərov' }),
    row({ username: 'AZ70004', name: 'Rauf', surname: 'Əliyev' }),
    row({ username: 'AZ70005', name: 'Nail', surname: 'Qasımov', kafedra: 'Yeni kafedra' }),
    row({ username: 'AZ70006', name: 'Anar', surname: 'Hüseynov', role: 'inspector' }),
    row({ username: 'AZ70007', name: 'Elçin', surname: 'Babayev', password: '' }),
  ] } });
  assert.equal(response.status, 200);
  const errors = response.json.rows.map((item) => item.errors.join(' | '));
  assert.equal(errors[0], '');
  assert.match(errors[1], /faylda təkrarlanır \(1-ci sətir\)/, 'the login differs only in case');
  assert.match(errors[2], /artıq sistemdə var/);
  assert.match(errors[3], /Bu ad və soyadla müəllim artıq var/);
  assert.match(errors[4], /Kafedra tapılmadı: Yeni kafedra/);
  assert.match(errors[5], /İnspektor üçün kurs/);
  assert.notEqual(errors[6], '', 'an empty password is refused');
  const withKafedras = await call('/admin/teachers/import/check', { method: 'POST', token, body: { rows: [row({ kafedra: 'Yeni kafedra' })], createKafedras: true } });
  assert.deepEqual(withKafedras.json.rows[0], { index: 0, errors: [], newKafedra: 'Yeni kafedra' });
  assert.equal(Object.values(db().teachers).filter((teacher) => teacher.username === 'AZ70001').length, 0, 'a check writes nothing');
});

test('an import writes every row or none, makes the missing kafedras, and the accounts sign in', async () => {
  const token = await login('admin');
  const before = Object.keys(db().teachers).length;
  const refused = await call('/admin/teachers/import', { method: 'POST', token, body: { rows: [row(), row({ username: 'raliyev', name: 'Orxan', surname: 'Səfərov' })] } });
  assert.equal(refused.status, 400);
  assert.equal(Object.keys(db().teachers).length, before, 'a file with a bad row adds nobody');

  const rows = [
    row({ kafedra: 'Hərbi hazırlıq kafedrası', email: 'kenan@example.az', phone: '+994 50 123 45 67' }),
    row({ username: 'AZ70002', name: 'Leyla', surname: 'Kərimova', kafedra: 'Hərbi hazırlıq kafedrası' }),
    row({ username: 'AZ70003', name: 'Samir', surname: 'Nəbiyev', role: 'inspector', assignedCourses: [{ course: 2, team: 0 }] }),
  ];
  const imported = await call('/admin/teachers/import', { method: 'POST', token, body: { rows, createKafedras: true } });
  assert.equal(imported.status, 201, imported.text);
  assert.deepEqual(imported.json, { created: 3, kafedrasCreated: ['Hərbi hazırlıq kafedrası'] });
  assert.equal(Object.keys(db().teachers).length, before + 3);
  assert.ok(db().kafedras.some((item) => item.name === 'Hərbi hazırlıq kafedrası'));
  const inspector = Object.values(db().teachers).find((teacher) => teacher.username === 'AZ70003');
  assert.equal(inspector.isInspector, true);
  assert.deepEqual(inspector.assignedCourses, [{ course: 2, team: 0 }]);
  assert.notEqual(inspector.password, 'Bir-parol-1', 'the password is stored as a hash');
  const signIn = await call('/auth/login', { method: 'POST', body: { userNumber: 'AZ70002', password: 'Bir-parol-1' } });
  assert.equal(signIn.status, 200);
  const audit = await call('/audit?q=fayldan', { token });
  assert.equal(audit.json.total, 1, 'the import is in the audit log once; its check is not');
});

test('the day of the last sign-in is kept, written once a day', async () => {
  const token = await login('admin');
  delete db().teachers['t-rauf'].lastLoginAt;
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Parol123!' } })).status, 200);
  // Written with the other sign-ins of those seconds.
  await flushSignIns();
  const first = db().teachers['t-rauf'].lastLoginAt;
  assert.ok(first, 'recorded at the sign-in');
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Parol123!' } })).status, 200);
  await flushSignIns();
  assert.equal(db().teachers['t-rauf'].lastLoginAt, first, 'the same day is not written again');
  const listed = (await call('/admin/teachers', { token })).json.find((teacher) => teacher.id === 't-rauf');
  assert.equal(listed.lastLoginAt, first);
});

test('an administrator ends another account\'s sessions, not their own', async () => {
  const admin = await login('admin');
  const teacher = (await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Parol123!' } })).json.token;
  assert.equal((await call('/auth/profile', { token: teacher })).status, 200);
  assert.equal((await call('/admin/teachers/t-rauf/sessions/end', { method: 'POST', token: admin })).status, 200);
  assert.equal((await call('/auth/profile', { token: teacher })).status, 401, 'the token stopped working');
  assert.equal((await call('/admin/teachers/admin-1/sessions/end', { method: 'POST', token: admin })).status, 400);
});

test('the overview tells who is signed in now and the recent failed sign-ins', async () => {
  const admin = await login('admin');
  await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Parol123!' } });
  await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'yanlış' } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const response = await call('/admin/overview', { token: admin });
  assert.equal(response.status, 200);
  assert.ok(response.json.online.some((user) => user.username === 'raliyev' && user.role === 'teacher'));
  assert.ok(response.json.online.some((user) => user.username === 'admin'));
  assert.equal(response.json.failedLogins[0].login, 'raliyev');
  assert.match(response.json.failedLogins[0].account, /Əliyev/);
  assert.ok(response.json.failedLast24h >= 1);
  assert.equal((await call('/admin/overview', { token: await login('inspektor2') })).status, 403);
});
