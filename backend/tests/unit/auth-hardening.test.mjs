import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { call, db, startApp, stopApp, PASSWORD } from './helpers.mjs';
import { issueSessionToken } from '../../dist/security/tokenEngine.js';
import { sessionStore } from '../../dist/security/sessionStore.js';

beforeEach(async () => {
  await startApp();
});
after(stopApp);

const SECRET = process.env.JWT_SECRET;
const PAYLOAD = { id: 't-rauf', username: 'raliyev', roleTokenId: 'RT_TEACHER', authVersion: 1, tokenId: 'forged-token-1' };
const PROTECTED = '/auth/profile';
const statusOf = async (token) => (await call(PROTECTED, { token })).status;
const base64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

const mintToken = (payload, options) => issueSessionToken(payload, options).token;

test('tokens that are expired, malformed, unsigned, legacy JWT, unpersisted, or tampered are refused', async () => {
  const issuedControl = await sessionStore.issue(db().teachers['t-rauf'], { expiresInSeconds: 3600 });
  assert.equal(await statusOf(issuedControl.token), 200, 'the control: a valid persisted proprietary token');
  assert.equal(await statusOf(mintToken(PAYLOAD, { expiresInSeconds: 3600 })), 401, 'unpersisted tokenId fails closed');
  assert.equal(await statusOf(mintToken(PAYLOAD, { expiresInSeconds: -10 })), 401, 'expired');
  assert.equal(await statusOf(jwt.sign(PAYLOAD, SECRET, { algorithm: 'HS256', expiresIn: '1h' })), 401, 'standard HS256 JWT is rejected by proprietary engine');
  assert.equal(await statusOf(jwt.sign(PAYLOAD, 'another-secret-0123456789abcdef0123456789', { expiresIn: '1h' })), 401, 'another key');
  assert.equal(await statusOf(`${base64({ alg: 'none', typ: 'JWT' })}.${base64({ ...PAYLOAD, exp: 9999999999 })}.`), 401, 'alg none');
  assert.equal(await statusOf('not.a.jwt'), 401, 'malformed');
  assert.equal(await statusOf('x'), 401, 'garbage');
  const good = mintToken(PAYLOAD, { expiresInSeconds: 3600 });
  assert.equal(await statusOf(`${good.slice(0, -4)}AAAA`), 401, 'a tampered MAC');
  const parts = good.split('.');
  const flippedEnvelope = `${parts[2].slice(0, -2)}${parts[2].endsWith('A') ? 'BB' : 'AA'}`;
  assert.equal(await statusOf(`${parts[0]}.${parts[1]}.${flippedEnvelope}.${parts[3]}`), 401, 'a tampered encrypted envelope');
  assert.equal(await statusOf(jwt.sign(PAYLOAD, SECRET, { algorithm: 'HS512', expiresIn: '1h' })), 401, 'HS512');
  assert.equal(await statusOf(jwt.sign(PAYLOAD, SECRET, { algorithm: 'HS384', expiresIn: '1h' })), 401, 'HS384');
});

test('a token of a removed account, mismatched roleTokenId, or older authVersion is refused', async () => {
  assert.equal(await statusOf(mintToken({ ...PAYLOAD, id: 'nobody' }, { expiresInSeconds: 3600 })), 401);
  assert.equal(await statusOf(mintToken({ ...PAYLOAD, authVersion: 7 }, { expiresInSeconds: 3600 })), 401);
  assert.equal(await statusOf(mintToken({ ...PAYLOAD, roleTokenId: 'RT_ADMIN' }, { expiresInSeconds: 3600 })), 401, 'role spoofing rejected');
});

test('the account id is not a login name: only the username signs in', async () => {
  const byId = await call('/auth/login', { method: 'POST', body: { userNumber: 't-rauf', password: PASSWORD } });
  const unknown = await call('/auth/login', { method: 'POST', body: { userNumber: 'yoxdur', password: PASSWORD } });
  assert.equal(byId.status, 401);
  assert.equal(byId.json.error.message, unknown.json.error.message, 'the same answer as for an unknown user');
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } })).status, 200);
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'RALIYEV', password: PASSWORD } })).status, 200, 'letter case still does not matter');
});

test('failures by the username and by the id count against one account', async () => {
  // Five wrong passwords block this address for that account whichever spelling was typed; the
  // id is no second counter with five more tries.
  for (const name of ['raliyev', 'RALIYEV', 'raliyev', 'Raliyev', 'raliyev']) {
    assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: name, password: 'Sehv123!' } })).status, 401);
  }
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } })).status, 429, 'blocked after five');
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 't-rauf', password: 'Sehv123!' } })).status, 401, 'the id is not an account name');
  assert.ok(db().teachers['t-rauf'], 'the account itself is untouched');
});
