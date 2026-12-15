import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { call, forgetTokens, login, startApp, stopApp } from './helpers.mjs';

const { sessionStore } = await import('../../dist/security/sessionStore.js');

const MINUTE = 60_000;
const ACTIVE = { 'X-User-Activity': '1' };

beforeEach(async () => {
  await startApp();
  sessionStore.reset();
  forgetTokens();
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
});
afterEach(() => mock.timers.reset());
after(stopApp);

const later = (minutes) => mock.timers.tick(minutes * MINUTE);
const profile = (token, headers = {}) => call('/auth/profile', { token, headers });

test('a user idle longer than the limit of their role is refused: 30 minutes for leadership, 60 for teachers', async () => {
  const admin = await login('admin');
  const inspector = await login('inspektor2');
  const teacher = await login('raliyev');
  later(29);
  for (const token of [admin, inspector, teacher]) assert.equal((await profile(token)).status, 200);
  later(2); // 31 minutes
  for (const token of [admin, inspector]) {
    const refused = await profile(token);
    assert.equal(refused.status, 401);
    assert.equal(refused.json.error.code, 'session_idle');
  }
  assert.equal((await profile(teacher)).status, 200, 'a teacher has an hour');
  later(30); // 61 minutes
  assert.equal((await profile(teacher)).status, 401);
});

test('a request that carries no sign of user activity does not keep the session alive', async () => {
  const admin = await login('admin');
  later(20);
  assert.equal((await profile(admin)).status, 200, 'a background request is answered');
  later(20); // 40 minutes since the sign-in, 20 since that request
  assert.equal((await profile(admin)).status, 401, 'but it did not extend the session');
});

test('a request that says the user is active extends the session, and the keepalive does too', async () => {
  const admin = await login('admin');
  later(20);
  assert.equal((await profile(admin, ACTIVE)).status, 200);
  later(25); // 45 minutes since the sign-in, 25 since the activity
  const kept = await call('/auth/session/keepalive', { method: 'POST', token: admin });
  assert.equal(kept.status, 200);
  assert.equal(kept.json.idleLimitSeconds, 1800);
  assert.ok(kept.json.remainingSeconds > 1790 && kept.json.remainingSeconds <= 1800, `remaining ${kept.json.remainingSeconds}`);
  later(29);
  assert.equal((await profile(admin)).status, 200);
  later(2);
  assert.equal((await profile(admin)).status, 401);
});

test('an expired session cannot be revived by a direct API request, with or without the activity header', async () => {
  const admin = await login('admin');
  later(31);
  assert.equal((await profile(admin, ACTIVE)).status, 401);
  assert.equal((await call('/auth/session/keepalive', { method: 'POST', token: admin })).status, 401);
  later(1);
  assert.equal((await profile(admin, ACTIVE)).status, 401, 'it stays ended');
  assert.equal((await login('admin').then(() => true)), true, 'signing in again starts a fresh session');
});

test('the session ends after eight hours whatever the activity', async () => {
  const admin = await login('admin');
  for (let step = 0; step < 15; step += 1) {
    later(30);
    assert.equal((await call('/auth/session/keepalive', { method: 'POST', token: admin })).status, 200, `at ${(step + 1) * 30} minutes`);
  }
  const status = await call('/auth/session', { token: admin });
  assert.ok(status.json.remainingSeconds <= 30 * 60, 'the absolute limit is what is left now');
  later(31); // 8 hours 1 minute
  assert.equal((await call('/auth/session/keepalive', { method: 'POST', token: admin })).status, 401);
});

test('the sign-in answer names the limits; the status endpoint reports the time left', async () => {
  const response = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Parol123!' } });
  assert.equal(response.status, 200);
  assert.equal(response.json.session.idleLimitSeconds, 3600);
  const remaining = Date.parse(response.json.session.expiresAt) - Date.now();
  assert.ok(remaining > 7.9 * 60 * MINUTE && remaining <= 8 * 60 * MINUTE, 'eight hours');
  later(10);
  const status = await call('/auth/session', { token: response.json.token });
  assert.ok(status.json.remainingSeconds > 49 * 60 && status.json.remainingSeconds <= 50 * 60);
});

test('after a server restart a session counts from when its token was issued, not from the restart', async () => {
  const admin = await login('admin');
  later(20);
  assert.equal((await profile(admin, ACTIVE)).status, 200);
  sessionStore.clearIdleCache(); // the server's memory of last activity is gone
  later(15); // 35 minutes after the sign-in
  assert.equal((await profile(admin)).status, 401, 'issued 35 minutes ago, past the limit');
  const teacher = await login('raliyev');
  sessionStore.clearIdleCache();
  later(20);
  assert.equal((await profile(teacher)).status, 200, 'a teacher issued 20 minutes ago is within the hour');
});

test('signing out ends the session at once', async () => {
  const admin = await login('admin');
  assert.equal((await call('/auth/logout', { method: 'POST', token: admin })).status, 204);
  assert.equal((await profile(admin)).status, 401);
});

test('the paths a page needs before sign-in are not behind the session check', async () => {
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'yoxdur', password: 'Sehv-Parol-1' } })).status, 401);
  assert.equal((await call('/health')).status, 200);
});
