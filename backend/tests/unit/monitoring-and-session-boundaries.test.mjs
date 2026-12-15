import assert from 'node:assert/strict';
import express from 'express';
import { after, beforeEach, test } from 'node:test';
import { db, startApp, stopApp } from './helpers.mjs';
import { loginLimiter } from '../../dist/middleware/rateLimiter.js';
import { auditLogger } from '../../dist/middleware/logging.js';
import { getMetrics, logClientEvent } from '../../dist/services/monitoring.js';
import { createSessionStore } from '../../dist/security/sessionStore.js';
import { getStatistics, getTeacherActivityStatistics } from '../../dist/services/statistics.js';
import { getExamCommission } from '../../dist/services/referenceData.js';
import { getWeeklyReport } from '../../dist/services/weeklyReport.js';
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
beforeEach(() => startApp());
after(stopApp);

test('monitoring returns counters and recovers from a failed response serialization', () => {
  const res = response(); getMetrics({}, res);
  assert.ok(res.body.metrics); assert.ok(res.body.suspicious);
  let first = true; const failed = response(); const original = failed.json;
  failed.json = function(value) { if (first) { first = false; throw new Error('serialization failed'); } return original.call(this, value); };
  const old = console.error; console.error = () => {};
  try { getMetrics({}, failed); } finally { console.error = old; }
  assert.equal(failed.statusCode, 500); assert.ok(failed.body.error);
});

test('client events enforce a message, use the requested severity and handle a logging failure', () => {
  const records = []; const originals = [console.info, console.warn, console.error];
  console.info = (...args) => records.push(['info', ...args]);
  console.warn = (...args) => records.push(['warn', ...args]);
  console.error = (...args) => records.push(['error', ...args]);
  try {
    const bad = response(); logClientEvent({ body: {} }, bad); assert.equal(bad.statusCode, 400);
    for (const level of ['WARN', 'error', 'info', 'unknown']) {
      const res = response(); logClientEvent({ body: { message: 'Test event', level }, teacher: { id: 't-rauf' }, socket: { remoteAddress: '127.0.0.1' }, headers: {} }, res);
      assert.equal(res.statusCode, 202); assert.equal(records.at(-1)[0], level === 'WARN' ? 'warn' : level === 'error' ? 'error' : 'info');
    }
    console.warn = () => { throw new Error('log sink unavailable'); };
    const failed = response(); logClientEvent({ body: { message: 'Test', level: 'warn' }, socket: {}, headers: {} }, failed);
    assert.equal(failed.statusCode, 500); assert.ok(failed.body.error);
  } finally { [console.info, console.warn, console.error] = originals; }
});

test('audit logging truncates long plain values and skips read-only requests', () => {
  let record; let finish; let calls = 0; const original = console.info; console.info = (...args) => { record = args[1]; };
  try {
    const res = { ...response(), on(event, callback) { assert.equal(event, 'finish'); finish = callback; } };
    auditLogger({ method: 'GET' }, res, () => calls++); assert.equal(calls, 1); assert.equal(finish, undefined);
    auditLogger({ method: 'POST', body: { detail: 'x'.repeat(700) }, originalUrl: '/api/test?secret=hidden' }, res, () => calls++); finish();
    assert.equal(calls, 2); assert.equal(record.body.detail, 'x'.repeat(500) + '...[truncated]'); assert.equal(record.path, '/api/test');
  } finally { console.info = original; }
});

test('failed-login limiter counts failures, skips server faults and successful attempts, and returns an Azerbaijani 429', async () => {
  const app = express(); app.use(loginLimiter); app.get('/', (req, res) => res.sendStatus(Number(req.query.status) || 401));
  const server = await new Promise((resolve) => { const started = app.listen(0, '127.0.0.1', () => resolve(started)); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    for (let index = 0; index < 5; index++) for (const status of [200, 503]) assert.equal((await fetch(url + '?status=' + status)).status, status);
    for (let index = 0; index < 50; index++) assert.equal((await fetch(url)).status, 401);
    const limited = await fetch(url); assert.equal(limited.status, 429); assert.ok(Number(limited.headers.get('Retry-After')) > 0);
    const body = await limited.json(); assert.match(body.error, /Çox sayda uğursuz/); assert.equal(body.retryAfter, '10 dəqiqə');
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('session pruning removes expired sessions at capacity and keeps live sessions', async () => {
  let now = 1_000_000;
  const store = createSessionStore({ now: () => now, maxIdleEntries: 10 });
  const teacher = db().teachers['t-rauf'];
  const other = db().teachers['t-elvin'];
  const expiredTokens = [];
  for (let index = 0; index < 10; index++) {
    expiredTokens.push(await store.issue(teacher, { nowMs: now, tokenId: `expired-${index}`, expiresInSeconds: 7200 }));
  }
  now += 61 * 60_000;
  await store.issue(other, { nowMs: now, tokenId: 'live', expiresInSeconds: 7200 });
  assert.deepEqual([...store.activeUsers(() => 'teacher', now).keys()], [other.id]);
  // A pruned token is checked by its original issue time, never rejuvenated.
  assert.deepEqual(await store.authenticate(expiredTokens[1].token, { nowMs: now }), { ok: false, reason: 'idle' });
});

test('leadership reporting services reject a teacher even when called without route middleware', () => {
  for (const handler of [getStatistics, getTeacherActivityStatistics, getExamCommission, getWeeklyReport]) {
    const res = response(); handler({ teacher: db().teachers['t-rauf'], query: {} }, res);
    assert.equal(res.statusCode, 403, handler.name); assert.ok(res.body.error);
  }
});
