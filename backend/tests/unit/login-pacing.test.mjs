import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { call, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await startApp();
});
after(() => {
  mock.timers.reset();
  return stopApp();
});

const attempt = (address, password = 'Sehv-Parol-1', user = 'raliyev') =>
  call('/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': address }, body: { userNumber: user, password } });
const right = (address, user = 'raliyev') => attempt(address, 'Parol123!', user);
const spread = async (count, from = 0) => {
  for (let i = 0; i < count; i += 1) {
    if (from + i >= 10) mock.timers.tick(10_100);
    assert.equal((await attempt(`10.2.${Math.floor((from + i) / 200)}.${(from + i) % 200}`)).status, 401);
  }
};

test('after ten failures from many addresses the next attempt waits, and the answer is immediate with Retry-After', async () => {
  await spread(10);
  const started = process.hrtime.bigint();
  const held = await attempt('10.9.9.9');
  assert.equal(held.status, 429);
  assert.ok(Number(held.headers.get('retry-after')) >= 1 && Number(held.headers.get('retry-after')) <= 10);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1500, 'nothing sleeps in the handler');
});

test('the pause grows 1, 2, 4, 8 s and stops at 10 s; held requests are not counted', async () => {
  await spread(10);
  const waits = [];
  for (let step = 0; step < 6; step += 1) {
    const held = await attempt('10.9.9.9', 'Parol123!');
    assert.equal(held.status, 429);
    const seconds = Number(held.headers.get('retry-after'));
    waits.push(seconds);
    // Hammering while held does not lengthen the wait.
    for (let i = 0; i < 5; i += 1) assert.equal((await attempt(`10.8.0.${i}`, 'Parol123!')).status, 429);
    mock.timers.tick(seconds * 1000 + 1);
    assert.equal((await attempt(`10.7.${step}.1`)).status, 401, 'a wrong password after the wait is a failure again');
  }
  assert.deepEqual(waits.slice(0, 5), [1, 2, 4, 8, 10]);
  assert.ok(waits.every((seconds) => seconds <= 10), 'capped at ten seconds');
});

test('a right password from a new address gets in once the pause is over, and normal mode is back', async () => {
  await spread(12);
  assert.equal((await right('10.9.9.9')).status, 429);
  mock.timers.tick(10_100);
  assert.equal((await right('10.9.9.9')).status, 200);
  // Failures start from zero again: five wrong ones are needed to reach the per-address limit.
  for (let i = 0; i < 4; i += 1) assert.equal((await attempt('10.9.9.8')).status, 401);
  assert.equal((await right('10.9.9.7')).status, 200);
});

test('an address the owner signed in from before is not held by the account gate', async () => {
  assert.equal((await right('192.168.5.5')).status, 200);
  await spread(30);
  assert.equal((await right('10.9.9.9')).status, 429, 'a stranger with the right password still waits');
  assert.equal((await right('192.168.5.5')).status, 200, 'the usual computer is not locked out by strangers');
});

test('a trusted address is still held by its own pair limit', async () => {
  assert.equal((await right('192.168.5.5')).status, 200);
  for (let i = 0; i < 5; i += 1) assert.equal((await attempt('192.168.5.5')).status, 401);
  assert.equal((await right('192.168.5.5')).status, 429);
});

test('the gate answers the same for an unknown login', async () => {
  for (let i = 0; i < 10; i += 1) await attempt(`10.3.0.${i}`, 'Sehv-Parol-1', 'yoxdur');
  const held = await attempt('10.9.9.9', 'Sehv-Parol-1', 'yoxdur');
  assert.equal(held.status, 429);
  assert.ok(held.headers.get('retry-after'));
});

test('a campaign against one account does not touch the others', async () => {
  await spread(40);
  assert.equal((await right('10.9.9.9', 'emammadov')).status === 429, false);
});

test('the leadership is told once at the start and once at fifty failures, not on every attempt', async () => {
  const { db } = await import('./helpers.mjs');
  for (let i = 0; i < 60; i += 1) {
    await attempt(`10.4.${Math.floor(i / 200)}.${i % 200}`);
    mock.timers.tick(10_100);
  }
  await new Promise((resolve) => setImmediate(resolve));
  const notes = db().auditLog.filter((entry) => entry.action.startsWith('Bir hesaba çox ünvandan') || entry.action.startsWith('Hesaba uğursuz giriş'));
  assert.equal(notes.length, 2);
});
