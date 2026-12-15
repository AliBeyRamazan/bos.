import assert from 'node:assert/strict';
import { createHmac, hkdfSync } from 'node:crypto';
import { after, beforeEach, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { PASSWORD, call, db, login, startApp, stopApp } from './helpers.mjs';
import {
  extractBearerToken,
  hashSessionToken,
  inspectSessionToken,
  issueSessionToken,
  parseExpirySeconds,
  timingSafeHashEquals,
  verifySessionToken,
} from '../../dist/security/tokenEngine.js';
import { sessionStore } from '../../dist/security/sessionStore.js';
import { rotateSession } from '../../dist/services/auth.js';

beforeEach(async () => {
  await startApp();
});
after(stopApp);

test('proprietary tokenEngine issues opaque encrypted tokens and rejects tampering', () => {
  assert.equal(parseExpirySeconds(120), 120);
  assert.equal(parseExpirySeconds('15m'), 900);
  assert.equal(parseExpirySeconds('2d'), 172800);
  assert.equal(parseExpirySeconds('45s'), 45);
  assert.equal(parseExpirySeconds('bad-format'), 8 * 3600);

  const issued = issueSessionToken({ id: 't-rauf', username: 'raliyev', roleTokenId: 'RT_TEACHER', authVersion: 2 });
  assert.ok(issued.token.startsWith('ejt.v1.'));
  assert.equal(jwt.decode(issued.token), null, 'proprietary encrypted token is opaque to jwt.decode');
  assert.equal(issued.tokenHash, hashSessionToken(issued.token));
  assert.equal(timingSafeHashEquals(issued.tokenHash, hashSessionToken(issued.token)), true);
  assert.equal(timingSafeHashEquals(issued.tokenHash, 'short'), false);
  assert.equal(timingSafeHashEquals('', ''), false);

  const verified = verifySessionToken(issued.token);
  assert.equal(verified?.id, 't-rauf');
  assert.equal(verified?.roleTokenId, 'RT_TEACHER');
  assert.equal(verified?.authVersion, 2);
  assert.equal(inspectSessionToken(issued.token)?.tokenId, issued.claims.tokenId);

  assert.equal(verifySessionToken(null), null);
  assert.equal(verifySessionToken('only.two'), null);
  assert.equal(verifySessionToken('ejt.v9.abc.def'), null);
  assert.equal(verifySessionToken('jwt.v1.abc.def'), null);
  const parts = issued.token.split('.');
  assert.equal(verifySessionToken(`${parts[0]}.${parts[1]}.${parts[2]}.AAAA`), null);
  assert.equal(verifySessionToken(`${parts[0]}.${parts[1]}.AA.${parts[3]}`), null);

  // Valid MAC over a corrupted AES-GCM ciphertext hits decipher catch branch
  const macKey = Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(`${process.env.JWT_SECRET}:${process.env.TOKEN_PEPPER || ''}`, 'utf8'),
      Buffer.from('elektron-jurnal-session-engine:v1', 'utf8'),
      Buffer.from('ej-token-mac:v1', 'utf8'),
      32
    )
  );
  const badEnvelope = Buffer.alloc(40, 7).toString('base64url');
  const validMacOverBadCipher = createHmac('sha256', macKey).update(`ejt.v1.${badEnvelope}`, 'utf8').digest('base64url');
  assert.equal(verifySessionToken(`ejt.v1.${badEnvelope}.${validMacOverBadCipher}`), null);

  // Encrypted token carrying invalid claim fields is rejected after decryption
  const invalidClaimToken = issueSessionToken({ id: '', username: 'raliyev', roleTokenId: 'RT_TEACHER' }).token;
  assert.equal(verifySessionToken(invalidClaimToken), null);

  const expired = issueSessionToken({ id: 't-rauf', username: 'raliyev', roleTokenId: 'RT_TEACHER' }, { expiresInSeconds: -5 });
  assert.equal(verifySessionToken(expired.token), null);
  assert.equal(inspectSessionToken(expired.token)?.id, 't-rauf');

  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken('Bearer   '), null);
  assert.equal(extractBearerToken(`Bearer ${issued.token}`), issued.token);
  assert.equal(sessionStore.inspect('not-valid'), null);
});

test('login binds Role Token IDs, persists hashed sessions, and rotates tokens with old-token revocation', async () => {
  const adminRes = await call('/auth/login', { method: 'POST', body: { userNumber: 'admin', password: PASSWORD } });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.json.teacher.roleTokenId, 'RT_SYSADMIN');
  assert.equal(adminRes.json.session.roleTokenId, 'RT_SYSADMIN');
  assert.ok(adminRes.json.token.startsWith('ejt.v1.'));

  const stored = await sessionStore.findRecord(adminRes.json.session.tokenId);
  assert.ok(stored);
  assert.equal(stored.roleTokenId, 'RT_SYSADMIN');
  assert.notEqual(stored.tokenHash, adminRes.json.token);
  assert.equal(stored.tokenHash, hashSessionToken(adminRes.json.token));

  const rotated = await call('/auth/session/rotate', { method: 'POST', token: adminRes.json.token });
  assert.equal(rotated.status, 200, rotated.text);
  assert.notEqual(rotated.json.token, adminRes.json.token);
  assert.equal((await call('/auth/profile', { token: adminRes.json.token })).status, 401);
  assert.equal((await call('/auth/profile', { token: rotated.json.token })).json.roleTokenId, 'RT_SYSADMIN');

  const oldStored = await sessionStore.findRecord(adminRes.json.session.tokenId);
  assert.equal(oldStored?.revokedReason, 'rotated');

  const sessionCheck = await call('/auth/session', { token: rotated.json.token, headers: { 'X-User-Activity': '1' } });
  assert.equal(sessionCheck.status, 200);
  assert.equal(sessionCheck.json.roleTokenId, 'RT_SYSADMIN');

  assert.equal((await call('/auth/profile', { token: await login('inspektor2') })).json.roleTokenId, 'RT_INSPECTOR');
  assert.equal((await call('/auth/profile', { token: await login('raliyev') })).json.roleTokenId, 'RT_TEACHER');
});

test('authMiddleware rejects revoked sessions and rotateSession guards missing/deactivated users', async () => {
  const token = await login('raliyev');
  const claims = sessionStore.inspect(token);
  await sessionStore.revoke(claims, 'manual_security_revocation');
  assert.equal((await call('/auth/profile', { token })).status, 401);

  let capturedStatus = 0;
  const mockRes = { status(code) { capturedStatus = code; return this; }, json() { return this; } };
  await rotateSession({}, mockRes);
  assert.equal(capturedStatus, 401);
  db().teachers['t-rauf'].isActive = false;
  await rotateSession({ teacher: { id: 't-rauf' } }, mockRes);
  assert.equal(capturedStatus, 401);
});
