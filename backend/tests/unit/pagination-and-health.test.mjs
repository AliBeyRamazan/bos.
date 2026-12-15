import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, login, startApp, stopApp } from './helpers.mjs';
import { createFakePostgres } from './fake-postgres.mjs';
import { createV1HealthHandler } from '../../dist/app.js';
import { validateStartupEnvironment } from '../../dist/config/env.js';
import { applyPaginationHeaders, paginate, paginateRows } from '../../dist/utils/pagination.js';

beforeEach(async () => {
  await startApp();
});
after(stopApp);

test('standard pagination supports page/limit, offset/limit, totalPages, headers, and enforces max limit caps', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: i + 1 }));
  const headers = {};
  const res = { setHeader(k, v) { headers[k] = v; } };

  const page2 = paginateRows(rows, { page: '2', limit: '5' }, { enforceDefault: true });
  applyPaginationHeaders(res, page2.pagination);
  assert.deepEqual(page2.pagination, { page: 2, limit: 5, total: 12, totalPages: 3 });
  assert.deepEqual(page2.records.map((r) => r.id), [6, 7, 8, 9, 10]);
  assert.equal(headers['X-Total-Count'], '12');
  assert.equal(headers['X-Page'], '2');
  assert.equal(headers['X-Limit'], '5');
  assert.equal(headers['X-Total-Pages'], '3');

  const capped = paginateRows(rows, { limit: '99999' }, { enforceDefault: true, maxLimit: 10 });
  assert.equal(capped.pagination.limit, 10);
  assert.equal(capped.records.length, 10);

  const sliced = paginate({ query: { page: '2', limit: '2' } }, res, rows);
  assert.deepEqual(sliced.map((r) => r.id), [3, 4]);
  const enforced = paginate({ query: {} }, res, rows, { enforceDefault: true, defaultLimit: 4, maxLimit: 10 });
  assert.equal(enforced.length, 4);

  const admin = await login('admin');
  const gradesPage = await call('/grades?page=2&limit=2', { token: admin });
  assert.equal(gradesPage.status, 200);
  assert.equal(gradesPage.json.length, 2);
  assert.equal(gradesPage.headers.get('x-page'), '2');
  assert.equal(gradesPage.headers.get('x-limit'), '2');
  assert.equal(gradesPage.headers.get('x-total-count'), '4');
  assert.equal(gradesPage.headers.get('x-total-pages'), '2');

  const accountsPage = await call('/v1/categories/accounts?page=1&limit=2', { token: admin });
  assert.equal(accountsPage.status, 200);
  assert.equal(accountsPage.json.records.length, 2);
  assert.equal(accountsPage.json.pagination.page, 1);
  assert.equal(accountsPage.json.pagination.limit, 2);
  assert.ok(accountsPage.json.pagination.total >= 5);
  assert.ok(accountsPage.json.pagination.totalPages >= 3);

  const auditPage = await call('/audit?page=1&limit=5', { token: admin });
  assert.equal(auditPage.status, 200);
  assert.equal(auditPage.json.pagination.page, 1);
  assert.equal(auditPage.json.pagination.limit, 5);
});

test('GET /api/v1/health reports memory, connected PostgreSQL (200), and degraded DB (503) without leaking secrets', async () => {
  const memRes = await call('/v1/health');
  assert.equal(memRes.status, 200);
  assert.equal(memRes.json.status, 'ok');
  assert.equal(memRes.json.database.status, 'memory');
  assert.equal(memRes.headers.get('x-data-category'), 'PUBLIC_META');

  const fake = createFakePostgres();
  const pgHandler = createV1HealthHandler(() => ({
    async query(sql, vals) {
      const conn = await fake.connect();
      try { return await conn.query(sql, vals); } finally { conn.release(); }
    },
  }));

  let status = 200;
  let body = null;
  const mockRes = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await pgHandler({}, mockRes);
  assert.equal(status, 200);
  assert.equal(body.database.status, 'connected');

  status = 200;
  body = null;
  const failingHandler = createV1HealthHandler(() => ({
    async query() { throw new Error('ECONNREFUSED secret://creds'); },
  }));
  await failingHandler({}, mockRes);
  assert.equal(status, 503);
  assert.equal(body.status, 'degraded');
  assert.equal(body.database.status, 'unavailable');
  assert.ok(!JSON.stringify(body).includes('secret'));
});

test('validateStartupEnvironment passes on valid config and fails fast on missing or invalid env settings', () => {
  const valid = {
    jwtSecret: 'a'.repeat(48),
    port: 5000,
    backendInstanceCount: 1,
    databaseUrl: 'postgresql://user:pass@127.0.0.1:5432/jurnal',
  };
  assert.deepEqual(validateStartupEnvironment(valid), { ok: true, port: 5000 });
  assert.throws(() => validateStartupEnvironment({ ...valid, jwtSecret: 'short' }), /32 bytes/);
  assert.throws(() => validateStartupEnvironment({ ...valid, port: 99999 }), /Invalid PORT/);
  assert.throws(() => validateStartupEnvironment({ ...valid, backendInstanceCount: 2 }), /exactly one backend/);
  assert.throws(() => validateStartupEnvironment({ ...valid, databaseUrl: '', pgHost: '', pgDatabase: '', pgUser: '' }), /Missing PostgreSQL config/);
});
