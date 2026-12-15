import assert from 'node:assert/strict';
import pg from 'pg';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { closePool } from '../../dist/database/postgres.js';

beforeEach(() => startApp());
after(async () => { await stopApp(); await closePool(); });

test('root describes the service and database health reports required tables and releases every borrowed connection', async (context) => {
  const root = await fetch((await import('./helpers.mjs')).apiBaseUrl().replace(/\/api$/, '/'));
  assert.equal(root.status, 200); assert.equal((await root.json()).status, 'running');
  let released = 0;
  context.mock.method(pg.Pool.prototype, 'connect', async () => ({
    query: async (sql) => ({ rows: sql.includes('information_schema') ? [{ name: 'app_state' }, { name: 'journal_records' }, {}] : [{ version: '18', database: 'isolated', user: 'test', size: '1 MB' }] }),
    release() { released++; },
  }));
  const reply = await call('/health/db', { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.ok, true); assert.equal(reply.json.database, 'postgresql');
  assert.deepEqual(reply.json.requiredTables, ['app_state', 'journal_records', 'auth_sessions', 'api_request_logs', 'security_audit_logs']);
  assert.equal(reply.json.name, 'isolated'); assert.equal(released, 1);
});

test('database health hides failures and releases the connection even when its query throws', async (context) => {
  let released = 0;
  context.mock.method(pg.Pool.prototype, 'connect', async () => ({ query: async () => { throw new Error('PRIVATE_QUERY_ERROR'); }, release() { released++; } }));
  context.mock.method(console, 'error', () => {});
  const reply = await call('/health/db', { token: await login('admin') });
  assert.equal(reply.status, 500); assert.ok(!reply.text.includes('PRIVATE_QUERY_ERROR')); assert.equal(released, 1);
});

test('upload filters refuse unsafe schedule names and incompatible MIME types before importing records', async () => {
  const token = await login('admin'); const before = structuredClone(db().schedule);
  for (const [name, type] of [['<unsafe>.json', 'application/json'], ['data.exe', 'application/json'], ['data.json', 'text/html']]) {
    const form = new FormData(); form.append('file', new Blob(['[]'], { type }), name);
    const reply = await call('/schedule/upload', { method: 'POST', token, body: form });
    assert.equal(reply.status, 400, reply.text); assert.deepEqual(db().schedule, before);
  }
});
