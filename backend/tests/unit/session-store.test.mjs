// Behavioral test suite for the deep Session Store module and its internal PG / memory adapter seam.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createFakePostgres } from './fake-postgres.mjs';
import { PASSWORD, call, db, startApp, stopApp } from './helpers.mjs';
import {
  createMemorySessionAdapter,
  createPostgresSessionAdapter,
  createSessionStore,
  sessionStore,
} from '../../dist/security/sessionStore.js';
import { issueSessionToken } from '../../dist/security/tokenEngine.js';
import { applyAcademySettings } from '../../dist/services/academySettings.js';

const pgInit = await import('../../dist/database/init.js?real-pg-runner');

beforeEach(async () => {
  await startApp();
});
after(stopApp);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('SessionStore exercises full issue/authenticate/touch/rotate/revoke lifecycle across memory and Postgres adapters', async () => {
  const fake = createFakePostgres();
  pgInit.setConnectionFactory(fake.connect, fake.lockSession);
  const runner = pgInit.getQueryRunner();
  assert.ok(runner);
  assert.strictEqual(pgInit.getQueryRunner(), runner, 'getQueryRunner returns a module-level singleton');

  try {
    for (const [label, adapter] of [
      ['memory', createMemorySessionAdapter()],
      ['postgres', createPostgresSessionAdapter(runner)],
    ]) {
      let now = Date.parse('2026-12-01T08:00:00.000Z');
      const store = createSessionStore({ adapter, now: () => now });
      const teacher = db().teachers['t-rauf'];
      const issued = await store.issue(teacher, { clientIp: '10.0.0.5', nowMs: now });

      assert.ok(issued.token.startsWith('ejt.v1.'), label);
      const persisted = await store.findRecord(issued.claims.tokenId);
      assert.ok(persisted, label);
      assert.equal(persisted.userId, teacher.id, label);
      assert.equal(persisted.clientIp, '10.0.0.5', label);
      assert.notEqual(persisted.tokenHash, issued.token, label);

      // Authenticate and touch updates persisted lastActiveAt
      now += 10 * 60_000;
      const auth = await store.authenticate(`Bearer ${issued.token}`, {
        fromHeader: true,
        touchActivity: true,
        nowMs: now,
      });
      assert.equal(auth.ok, true, label);
      assert.equal(auth.session.roleTokenId, 'RT_TEACHER', label);
      assert.equal((await store.findRecord(issued.claims.tokenId))?.lastActiveAt, new Date(now).toISOString(), label);

      // Rotate revokes old token once and issues a new valid token
      now += 5 * 60_000;
      const rotated = await store.rotate(issued.claims, teacher, { clientIp: '10.0.0.5', nowMs: now });
      assert.notEqual(rotated.claims.tokenId, issued.claims.tokenId, label);
      assert.equal((await store.findRecord(issued.claims.tokenId))?.revokedReason, 'rotated', label);
      assert.deepEqual(await store.authenticate(issued.token, { nowMs: now }), { ok: false, reason: 'invalid' }, label);
      assert.equal((await store.authenticate(rotated.token, { nowMs: now })).ok, true, label);

      now += 60_000;
      await store.revoke(rotated.claims, 'logout', { nowMs: now });
      assert.equal((await store.findRecord(rotated.claims.tokenId))?.revokedReason, 'logout', label);
      assert.deepEqual(await store.authenticate(rotated.token, { nowMs: now }), { ok: false, reason: 'invalid' }, label);
      assert.equal((db().revokedTokens || []).length, 0, `${label}: revocation stays in session store only`);

      const s1 = await store.issue(teacher, { nowMs: now });
      const s2 = await store.issue(teacher, { nowMs: now });
      await store.revokeUser(teacher.id, 'password_changed', { nowMs: now + 1000 });
      assert.equal((await store.findRecord(s1.claims.tokenId))?.revokedReason, 'password_changed', label);
      assert.equal((await store.findRecord(s2.claims.tokenId))?.revokedReason, 'password_changed', label);
      assert.deepEqual(await store.authenticate(s1.token, { nowMs: now + 1000 }), { ok: false, reason: 'invalid' }, label);
      assert.deepEqual(await store.authenticate(s2.token, { nowMs: now + 1000 }), { ok: false, reason: 'invalid' }, label);
    }
  } finally {
    pgInit.setConnectionFactory(null, null);
  }
});

test('SessionStore serializes concurrent issue/touch/revoke writes without pending-write races or double-revocation', async () => {
  const base = createMemorySessionAdapter();
  const events = [];
  const saveGate = deferred();
  let saveCalls = 0;
  let revokeCalls = 0;
  let revokeUserCalls = 0;

  const spyAdapter = {
    async save(record) {
      saveCalls += 1;
      events.push(`save:start:${record.tokenId}`);
      if (saveCalls === 1) await saveGate.promise;
      await base.save(record);
      events.push(`save:end:${record.tokenId}`);
    },
    find(tokenId) {
      return base.find(tokenId);
    },
    async touch(tokenId, atIso) {
      events.push(`touch:${tokenId}`);
      await base.touch(tokenId, atIso);
    },
    async revoke(tokenId, reason, atIso) {
      revokeCalls += 1;
      events.push(`revoke:${tokenId}:${reason}`);
      await base.revoke(tokenId, reason, atIso);
    },
    async revokeUser(userId, reason, atIso) {
      revokeUserCalls += 1;
      events.push(`revokeUser:${userId}:${reason}`);
      await base.revokeUser(userId, reason, atIso);
    },
    reset() {
      base.reset();
    },
  };

  const now = Date.parse('2026-12-01T10:00:00.000Z');
  const store = createSessionStore({ adapter: spyAdapter, now: () => now });
  const teacher = db().teachers['t-rauf'];
  const tokenId = 'race-tok-1';

  // Start issue (blocks inside adapter.save)
  const issuePromise = store.issue(teacher, { tokenId, nowMs: now });
  // Concurrently touch and revoke the same tokenId before save completes
  const touchPromise = store.touch({ id: teacher.id, tokenId }, { nowMs: now + 1000 });
  const revokePromise = store.revoke({ id: teacher.id, tokenId }, 'logout', {
    nowMs: now + 2000,
  });

  // Release the initial save and await all operations
  saveGate.resolve();
  const [issued] = await Promise.all([issuePromise, touchPromise, revokePromise]);

  // Strict causal ordering: save finished before touch, touch finished before revoke
  assert.deepEqual(events, [
    `save:start:${tokenId}`,
    `save:end:${tokenId}`,
    `touch:${tokenId}`,
    `revoke:${tokenId}:logout`,
  ]);
  // Revocation persisted cleanly and executed exactly once (no double-revocation)
  assert.equal(revokeCalls, 1);
  assert.equal((await store.findRecord(tokenId))?.revokedReason, 'logout');
  assert.deepEqual(await store.authenticate(issued.token, { nowMs: now + 3000 }), { ok: false, reason: 'invalid' });

  // Single revokeUser call per user revocation (no double-revocation)
  await store.issue(teacher, { tokenId: 'tok-user-a', nowMs: now + 4000 });
  await store.revokeUser(teacher.id, 'admin_forced_end', { nowMs: now + 5000 });
  assert.equal(revokeUserCalls, 1);
});

test('SessionStore rejects tampered persisted records (hash mismatch, expired row, wrong userId) and handles idle/restart/maintenance', async () => {
  let now = Date.parse('2026-12-01T12:00:00.000Z');
  const adapter = createMemorySessionAdapter();
  const store = createSessionStore({ adapter, now: () => now });
  const teacher = db().teachers['t-rauf'];
  const admin = db().teachers['admin-1'];

  assert.deepEqual(await store.authenticate(undefined, { fromHeader: true }), { ok: false, reason: 'missing' });

  // Hash mismatch in persisted record
  const issuedHash = await store.issue(teacher, { nowMs: now });
  await adapter.save({ ...issuedHash.record, tokenHash: 'tampered-hash' });
  assert.deepEqual(await store.authenticate(issuedHash.token, { nowMs: now }), { ok: false, reason: 'invalid' });

  // Expired persisted record
  const issuedExp = await store.issue(teacher, { nowMs: now });
  await adapter.save({ ...issuedExp.record, expiresAt: new Date(now - 1000).toISOString() });
  assert.deepEqual(await store.authenticate(issuedExp.token, { nowMs: now }), { ok: false, reason: 'invalid' });

  // Persisted record bound to another userId
  const issuedWrongUser = await store.issue(teacher, { nowMs: now });
  await adapter.save({ ...issuedWrongUser.record, userId: 't-elvin' });
  assert.deepEqual(await store.authenticate(issuedWrongUser.token, { nowMs: now }), { ok: false, reason: 'invalid' });

  // Idle expiry + clearIdleCache restart semantics (admin idle limit = 30m)
  const adminSession = await store.issue(admin, { nowMs: now });
  now += 20 * 60_000;
  await store.touch(adminSession.claims, { nowMs: now });
  assert.equal((await store.authenticate(adminSession.token, { nowMs: now })).ok, true);
  // Simulate restart: in-memory idle cache cleared, falls back to iat (now 35m ago -> idle expired)
  store.clearIdleCache();
  now += 15 * 60_000;
  assert.deepEqual(await store.authenticate(adminSession.token, { nowMs: now }), { ok: false, reason: 'idle' });

  // Maintenance mode blocks non-sysadmin unless allowMaintenance is set
  const teacherSession = await store.issue(teacher, { nowMs: now });
  db().settings = { notice: { maintenance: true, maintenanceText: 'Texniki iş gedir' } };
  applyAcademySettings(db().settings);
  try {
    const blocked = await store.authenticate(teacherSession.token, { nowMs: now });
    assert.deepEqual(blocked, { ok: false, reason: 'maintenance', message: 'Texniki iş gedir' });
    const allowedForLogout = await store.authenticate(teacherSession.token, { nowMs: now, allowMaintenance: true });
    assert.equal(allowedForLogout.ok, true);
  } finally {
    applyAcademySettings({});
  }
});

test('POST /api/auth/session/keepalive updates persisted auth_sessions.lastActiveAt without missed touches', async () => {
  const loginRes = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } });
  assert.equal(loginRes.status, 200);
  const tokenId = loginRes.json.session.tokenId;
  const before = (await sessionStore.findRecord(tokenId))?.lastActiveAt;
  assert.ok(before);

  await new Promise((resolve) => setTimeout(resolve, 25));
  const keepalive = await call('/auth/session/keepalive', { method: 'POST', token: loginRes.json.token });
  assert.equal(keepalive.status, 200);
  const afterTouch = (await sessionStore.findRecord(tokenId))?.lastActiveAt;
  assert.ok(afterTouch);
  assert.ok(Date.parse(afterTouch) > Date.parse(before), `expected lastActiveAt to advance (${before} -> ${afterTouch})`);
});

test('SessionStore fails closed on unknown tokenId, rejects demoted roleTokenIds, issues before revoking on rotate, and isolates revokeUser queues', async () => {
  const now = Date.parse('2026-12-01T14:00:00.000Z');
  const adapter = createMemorySessionAdapter();
  const store = createSessionStore({ adapter, now: () => now });
  const teacher = db().teachers['t-rauf'];
  const admin = db().teachers['admin-1'];

  // 1. Fail closed: validly encrypted token never persisted in auth_sessions is rejected.
  const unpersisted = issueSessionToken(
    { id: teacher.id, username: teacher.username, roleTokenId: 'RT_TEACHER', authVersion: 1 },
    { nowMs: now, expiresInSeconds: 3600 }
  );
  assert.deepEqual(await store.authenticate(unpersisted.token, { nowMs: now }), { ok: false, reason: 'invalid' });

  // 2. Exact roleTokenId enforcement: demoting RT_SYSADMIN -> RT_ADMIN rejects stale token.
  db().teachers['admin-2'] = { ...admin, id: 'admin-2', username: 'admin2', systemAdmin: true };
  admin.systemAdmin = true;
  const sysSession = await store.issue(admin, { nowMs: now });
  assert.equal((await store.authenticate(sysSession.token, { nowMs: now })).ok, true);
  admin.systemAdmin = false;
  assert.deepEqual(await store.authenticate(sysSession.token, { nowMs: now }), { ok: false, reason: 'invalid' });

  // 3. Exact roleTokenId enforcement: demoting RT_SENIOR_TEACHER -> RT_TEACHER rejects stale token.
  teacher.isSeniorTeacher = true;
  const seniorSession = await store.issue(teacher, { nowMs: now });
  assert.equal((await store.authenticate(seniorSession.token, { nowMs: now })).ok, true);
  teacher.isSeniorTeacher = false;
  assert.deepEqual(await store.authenticate(seniorSession.token, { nowMs: now }), { ok: false, reason: 'invalid' });

  // 4. rotate() issues before revoking: a save failure never strands the user's current session.
  const base = createMemorySessionAdapter();
  let failSave = false;
  const flakyAdapter = {
    async save(record) {
      if (failSave) throw new Error('db write unavailable');
      return base.save(record);
    },
    find: (id) => base.find(id),
    touch: (id, iso) => base.touch(id, iso),
    revoke: (id, reason, iso) => base.revoke(id, reason, iso),
    revokeUser: (uid, reason, iso) => base.revokeUser(uid, reason, iso),
    reset: () => base.reset(),
  };
  const flakyStore = createSessionStore({ adapter: flakyAdapter, now: () => now });
  const active = await flakyStore.issue(teacher, { nowMs: now });
  failSave = true;
  await assert.rejects(() => flakyStore.rotate(active.claims, teacher, { nowMs: now }), /db write unavailable/);
  failSave = false;
  assert.equal((await flakyStore.findRecord(active.claims.tokenId))?.revokedAt, null);
  assert.equal((await flakyStore.authenticate(active.token, { nowMs: now })).ok, true);

  // 5. revokeUser(userA) does NOT stall on unrelated userB's in-flight save queue.
  const otherBase = createMemorySessionAdapter();
  const userBGate = deferred();
  const isolatedAdapter = {
    async save(record) {
      if (record.userId === 't-elvin') await userBGate.promise;
      return otherBase.save(record);
    },
    find: (id) => otherBase.find(id),
    touch: (id, iso) => otherBase.touch(id, iso),
    revoke: (id, reason, iso) => otherBase.revoke(id, reason, iso),
    revokeUser: (uid, reason, iso) => otherBase.revokeUser(uid, reason, iso),
    reset: () => otherBase.reset(),
  };
  const isoStore = createSessionStore({ adapter: isolatedAdapter, now: () => now });
  const raufSession = await isoStore.issue(teacher, { nowMs: now });
  const elvinSave = isoStore.issue(db().teachers['t-elvin'], { nowMs: now });
  await isoStore.revokeUser(teacher.id, 'forced_logout', { nowMs: now + 1000 });
  assert.equal((await isoStore.findRecord(raufSession.claims.tokenId))?.revokedReason, 'forced_logout');
  userBGate.resolve();
  await elvinSave;
});
