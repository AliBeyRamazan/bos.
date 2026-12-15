import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { G, call, db, login, startApp, stopApp } from './helpers.mjs';

const { assertStrongJwtSecret } = await import('../../dist/config/env.js');

beforeEach(() => startApp());
afterEach(() => mock.restoreAll());
after(stopApp);

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a change sent with odd letter case still lands in the audit log', async () => {
  const rauf = await login('raliyev');
  const changed = await call(`/Grades/${G['g-1']}`, { method: 'PUT', token: rauf, body: { grade: 4 } });
  assert.equal(changed.status, 200, changed.text);
  await settle();
  const entry = (db().auditLog || []).find((item) => item.status === 200 && /grades/i.test(item.path));
  assert.ok(entry, 'audited');
  assert.ok(entry.changes.some((change) => String(change.after) === '4'));
});

test('the server refuses a short or sample JWT signing key', () => {
  assert.throws(() => assertStrongJwtSecret('replace-with-at-least-32-random-bytes'), /sample value/);
  assert.throws(() => assertStrongJwtSecret('too-short-secret'), /32 bytes/);
  assert.equal(assertStrongJwtSecret('a'.repeat(48)), 'a'.repeat(48));
});

test('a malformed JSON body is logged without its content', async () => {
  const logged = [];
  mock.method(console, 'error', (...args) => logged.push(JSON.stringify(args)));
  const response = await call('/auth/login', { method: 'POST', body: '{"userNumber":"admin","password":"GizliParol99"' });
  assert.equal(response.status, 400);
  assert.ok(logged.length > 0);
  assert.ok(!logged.join('\n').includes('GizliParol99'));
});

test('a lost database lock is reported once and its session closed', async () => {
  const lock = await import('../../dist/database/instanceLock.js?lost-lock');
  let failures = 0;
  let ended = 0;
  let alive = true;
  lock.onInstanceLockLost(() => { failures += 1; });
  const session = {
    async query(sql) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      if (!alive) throw new Error('Connection terminated unexpectedly');
      return { rows: [{ held: true }] };
    },
    async end() { ended += 1; },
    on() {},
  };
  await lock.acquireInstanceLock(async () => session);
  await lock.assertInstanceLock();
  alive = false;
  await assert.rejects(lock.assertInstanceLock(), /Connection terminated/);
  await assert.rejects(lock.assertInstanceLock(), /not held/);
  assert.equal(failures, 1);
  assert.equal(ended, 1);
  await lock.releaseInstanceLock();
});

test('a lock check that timed out while the server was busy is asked again, not taken for a lost lock', async () => {
  const lock = await import('../../dist/database/instanceLock.js?busy-server');
  let failures = 0;
  let timeouts = 0;
  lock.onInstanceLockLost(() => { failures += 1; });
  const session = {
    async query(sql) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      if (timeouts > 0) {
        timeouts -= 1;
        throw new Error('Query read timeout');
      }
      return { rows: [{ held: true }] };
    },
    async end() {},
    on() {},
  };
  await lock.acquireInstanceLock(async () => session);
  timeouts = 2;
  await lock.assertInstanceLock();
  assert.equal(failures, 0, 'two timeouts, then the answer: the lock is held');
  timeouts = 3;
  await assert.rejects(lock.assertInstanceLock(), /timeout/);
  assert.equal(failures, 1, 'three in a row: the network is gone');
  await lock.releaseInstanceLock();
});

test('the periodic lock check skips overlapping queries and closes a lost lease once', async (context) => {
  const lock = await import('../../dist/database/instanceLock.js?periodic-check');
  const pending = Promise.withResolvers();
  const handle = { unref() {} };
  let periodic;
  let checks = 0;
  let ended = 0;
  let failures = 0;
  let cleared = false;
  const interval = globalThis.setInterval;
  const clear = globalThis.clearInterval;
  context.mock.method(globalThis, 'setInterval', (callback, delay, ...args) => {
    if (delay === 10000) { periodic = callback; return handle; }
    return interval(callback, delay, ...args);
  });
  context.mock.method(globalThis, 'clearInterval', (value) => {
    if (value === handle) { cleared = true; return; }
    return clear(value);
  });
  const session = {
    async query(sql) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      if (sql.includes('pg_advisory_unlock')) return { rows: [] };
      checks += 1;
      if (checks === 1) return pending.promise;
      throw new Error('Connection terminated unexpectedly');
    },
    async end() { ended += 1; },
  };
  lock.onInstanceLockLost(() => { failures += 1; });
  try {
    await lock.acquireInstanceLock(async () => session);
    assert.equal(typeof periodic, 'function');
    periodic();
    periodic();
    assert.equal(checks, 1, 'the previous query is still pending');
    pending.resolve({ rows: [{ held: true }] });
    await new Promise((resolve) => setImmediate(resolve));
    periodic();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(checks, 2, 'the next interval checks again after the previous answer');
    assert.equal(failures, 1);
    assert.equal(ended, 1);
    assert.equal(cleared, true);
    await assert.rejects(lock.assertInstanceLock(), /not held/);
  } finally {
    pending.resolve({ rows: [{ held: true }] });
    await lock.releaseInstanceLock();
  }
});
