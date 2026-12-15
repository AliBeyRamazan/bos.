import assert from 'node:assert/strict';
import { register } from 'node:module';
import { after, beforeEach, test } from 'node:test';
register('./fault-db-hooks.mjs', import.meta.url);
const { setDatabaseFault } = await import('./fault-database.mjs');
const { db, startApp, stopApp, PASSWORD } = await import('./helpers.mjs');
const auth = await import('../../dist/services/auth.js');
const { sessionStore } = await import('../../dist/security/sessionStore.js');
beforeEach(() => { setDatabaseFault(null); return startApp(); }); after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, send() { return this; } });

test('login validates its own input and clears legacy failure counters on successful authentication', async () => {
  for (const body of [{}, { userNumber: ' ', password: PASSWORD }, { userNumber: 'admin', password: null }]) {
    const res = response(); await auth.login({ body }, res); assert.equal(res.statusCode, 400);
  }
  db().teachers['t-rauf'].failedLoginAttempts = 4; db().teachers['t-rauf'].lockedUntil = '2000-01-01T00:00:00Z';
  const res = response(); await auth.login({ body: { userNumber: 'raliyev', password: PASSWORD }, ip: '127.0.0.1' }, res);
  assert.equal(res.statusCode, 200); assert.ok(res.body.token); assert.equal(db().teachers['t-rauf'].failedLoginAttempts, 0); assert.equal(db().teachers['t-rauf'].lockedUntil, null);
});

test('the authentication counter budget prunes expired accounts without blocking fresh attempts', async (context) => {
  let now = Date.now(); context.mock.method(Date, 'now', () => now);
  for (let index = 0; index < 2501; index++) {
    const id = `counter-${index}`; db().teachers[id] = { ...db().teachers['t-rauf'], id, username: id };
    const res = response(); await auth.login({ body: { userNumber: id, password: 'wrong' }, ip: `192.0.2.${index % 200}` }, res);
    assert.equal(res.statusCode, 401);
  }
  now += 24 * 60 * 60 * 1000;
  const res = response(); await auth.login({ body: { userNumber: 'counter-0', password: 'wrong' }, ip: '192.0.2.0' }, res);
  assert.equal(res.statusCode, 401);
});

test('logout revokes the session in SessionStore without touching db.revokedTokens and reports a failed revocation safely', async (context) => {
  const issued = await sessionStore.issue(db().teachers['t-rauf']);
  const req = { teacher: { id: 't-rauf', tokenId: issued.claims.tokenId, iat: issued.claims.iat, exp: issued.claims.exp } };
  const res = response();
  await auth.logout(req, res);
  assert.equal(res.statusCode, 204);
  assert.equal((await sessionStore.findRecord(issued.claims.tokenId))?.revokedReason, 'logout');
  assert.equal((db().revokedTokens || []).length, 0);

  context.mock.method(console, 'error', () => {});
  context.mock.method(sessionStore, 'revoke', async () => { throw new Error('private storage failure'); });
  const failed = response();
  await auth.logout(req, failed);
  assert.equal(failed.statusCode, 500);
  assert.ok(!JSON.stringify(failed.body).includes('private storage'));
});

test('profile service rejects missing and removed accounts', () => {
  for (const [teacher, expected] of [[undefined, 401], [{ id: 'removed' }, 404]]) {
    const res = response(); auth.getProfile({ teacher }, res); assert.equal(res.statusCode, expected); assert.ok(res.body.error);
  }
});
