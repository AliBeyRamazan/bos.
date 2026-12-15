import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, forgetTokens, login, startApp, stopApp } from './helpers.mjs';

const { passwordProblem } = await import('../../dist/utils/passwordPolicy.js');

beforeEach(async () => {
  await startApp();
});
after(stopApp);

// The password rule is the Academy leadership's: the application asks for a password and nothing more.
test('any non-empty password is accepted; only an empty one and one over the 72 bytes bcrypt reads are refused', () => {
  for (const password of ['1', 'a', ' ', '   ', '12345678', 'parol', 'admin123', 'AZ00123', 'ə', 'Şifrə ilə giriş', 'qwerty', 'x'.repeat(72)]) {
    assert.equal(passwordProblem(password), null, JSON.stringify(password));
  }
  assert.match(passwordProblem(''), /boş ola bilməz/);
  assert.match(passwordProblem(undefined), /boş ola bilməz/);
  assert.match(passwordProblem(12345), /boş ola bilməz/, 'not text');
  // bcrypt would silently ignore what follows the 72nd byte: such a password is refused, not cut.
  assert.match(passwordProblem('x'.repeat(73)), /72 bayt/);
  assert.equal(passwordProblem('ə'.repeat(36)), null, '36 two-byte letters are 72 bytes');
  assert.match(passwordProblem('ə'.repeat(37)), /72 bayt/);
});

const newAccount = (password) => ({ username: 'AZ09999', password, name: 'Test', surname: 'Müəllim', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası' });

test('leadership can issue a one-character password, and its owner signs in with it', async () => {
  const admin = await login('admin');
  assert.equal((await call('/admin/teachers', { method: 'POST', token: admin, body: newAccount('') })).status, 400, 'empty');
  const created = await call('/admin/teachers', { method: 'POST', token: admin, body: newAccount('7') });
  assert.equal(created.status, 201, created.text);
  const signedIn = await call('/auth/login', { method: 'POST', body: { userNumber: 'AZ09999', password: '7' } });
  assert.equal(signedIn.status, 200, signedIn.text);
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'AZ09999', password: '8' } })).status, 401);
  // Stored as a bcrypt hash, never as the text.
  assert.match(db().teachers[created.json.id].password, /^\$2[aby]\$10\$/);
  assert.ok(!JSON.stringify(db().teachers[created.json.id]).includes('"7"'));
});

test('leadership can change a password to a short one, spaces and Unicode included; an empty one keeps the old', async () => {
  const admin = await login('admin');
  const id = (await call('/admin/teachers', { method: 'POST', token: admin, body: newAccount('Başlanğıc') })).json.id;
  for (const password of ['ab', ' ', 'şə']) {
    const changed = await call(`/admin/teachers/${id}`, { method: 'PUT', token: admin, body: { password } });
    assert.equal(changed.status, 200, `${JSON.stringify(password)}: ${changed.text}`);
    const signedIn = await call('/auth/login', { method: 'POST', body: { userNumber: 'AZ09999', password } });
    assert.equal(signedIn.status, 200, `${JSON.stringify(password)} signs in: ${signedIn.text}`);
  }
  assert.equal((await call(`/admin/teachers/${id}`, { method: 'PUT', token: admin, body: { password: 'x'.repeat(73) } })).status, 400, 'over 72 bytes');
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'AZ09999', password: 'şə' } })).status, 200, 'the refused change left the password as it was');
});

test('the accounts that exist keep signing in with their old passwords', async () => {
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Parol123!' } })).status, 200);
});

test('a short password is still guarded against guessing: five wrong ones block the address', async () => {
  const admin = await login('admin');
  await call('/admin/teachers', { method: 'POST', token: admin, body: newAccount('5') });
  for (const guess of ['1', '2', '3', '4', '6']) {
    assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'AZ09999', password: guess } })).status, 401);
  }
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'AZ09999', password: '5' } })).status, 429, 'even the right one waits');
});

test('failures of one account from several addresses are noted in the leadership\'s log and block nobody', async () => {
  const { db } = await import('./helpers.mjs');
  const wrong = (address) => call('/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': address }, body: { userNumber: 'raliyev', password: 'Sehv-Parol-1' } });
  // Ten wrong passwords from five addresses (the eleventh would already meet the account's pause).
  for (const address of ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.6']) {
    for (let attempt = 0; attempt < 2; attempt += 1) assert.equal((await wrong(address)).status, 401);
  }
  await new Promise((resolve) => setTimeout(resolve, 30));
  const alerts = db().auditLog.filter((entry) => entry.action.startsWith('Bir hesaba çox ünvandan'));
  assert.equal(alerts.length, 1, 'one note for the window, not one per failure');
  assert.equal(alerts[0].importance, 'high');
  assert.match(alerts[0].target, /raliyev/);
  assert.equal(alerts[0].details.find((item) => item.label === 'Fərqli ünvan').value, '5');

  // The account is not locked: after the short pause its owner signs in, from a fifth address and from the first.
  const good = (address) => call('/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': address }, body: { userNumber: 'raliyev', password: 'Parol123!' } });
  const early = await good('10.0.0.5');
  assert.equal(early.status, 429, 'the pace gate is up for ten seconds at most');
  await new Promise((resolve) => setTimeout(resolve, 10_100));
  assert.equal((await good('10.0.0.5')).status, 200);
  assert.equal((await good('10.0.0.1')).status, 200);

  // The leadership reads it in the audit log.
  const admin = await login('admin');
  const log = await call('/audit?category=Giri%C5%9F', { token: admin });
  assert.ok(log.json.entries.some((entry) => entry.action.startsWith('Bir hesaba çox ünvandan')));
});

test('a few failures from one address, or failures on an unknown login, raise no note', async () => {
  const { db } = await import('./helpers.mjs');
  for (let attempt = 0; attempt < 4; attempt += 1) await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Sehv-Parol-1' } });
  for (const address of ['10.1.0.1', '10.1.0.2', '10.1.0.3']) {
    for (let attempt = 0; attempt < 4; attempt += 1) await call('/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': address }, body: { userNumber: 'yoxdur', password: 'Sehv-Parol-1' } });
  }
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(db().auditLog.filter((entry) => entry.action.startsWith('Bir hesaba çox ünvandan')).length, 0);
});

test('the owner changes their own password: the current one is asked, other sessions end, this one goes on', async () => {
  const elsewhere = await login('raliyev');
  forgetTokens();
  const here = await login('raliyev');
  const change = (body, token = here) => call('/auth/password', { method: 'POST', token, body });
  assert.equal((await change({ currentPassword: 'yanlış', newPassword: 'Yeni-şifrə-1' })).status, 400);
  assert.equal((await change({ currentPassword: 'Parol123!', newPassword: '' })).status, 400);
  assert.equal((await change({ currentPassword: 'Parol123!', newPassword: 'Parol123!' })).status, 400);
  const changed = await change({ currentPassword: 'Parol123!', newPassword: 'Yeni-şifrə-1' });
  assert.equal(changed.status, 200, changed.text);
  assert.ok(changed.json.token, 'a new token for this session');
  assert.equal((await call('/auth/profile', { token: elsewhere })).status, 401, 'the other computer signs in again');
  assert.equal((await call('/auth/profile', { token: changed.json.token })).status, 200);
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Parol123!' } })).status, 401);
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Yeni-şifrə-1' } })).status, 200);
  const logged = (await call('/audit?q=şifrəsini', { token: await login('admin') })).json.entries[0];
  assert.equal(logged.action, 'Öz şifrəsini dəyişdi');
  assert.ok(!JSON.stringify(logged).includes('Yeni-şifrə-1'), 'no password in the log');
});
