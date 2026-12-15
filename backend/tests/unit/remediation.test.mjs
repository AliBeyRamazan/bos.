import { test, beforeEach, afterEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createFakePostgres } from './fake-postgres.mjs';
import { startApp, stopApp, call, login, db } from './helpers.mjs';
import { safeLogPath } from '../../dist/middleware/logging.js';

beforeEach(() => startApp());
afterEach(() => mock.restoreAll());
after(stopApp);

test('CSV export neutralizes imported formulas while preserving numeric cells', async () => {
  const token = await login('admin');
  const updated = await call('/students/1', { method: 'PUT', token, body: { name: '=1+1', surname: '+2+2' } });
  assert.equal(updated.status, 200, updated.text);
  const response = await call('/statistics/export/csv', { token });
  assert.equal(response.status, 200, response.text);
  assert.ok(response.text.includes("'=1+1"));
  assert.ok(response.text.includes("'+2+2"));
  const { csvEscape } = await import('../../dist/services/statistics.js');
  assert.equal(csvEscape(-12), '-12');
  assert.equal(csvEscape('  =1+1'), "'  =1+1");
  assert.equal(csvEscape('normal'), 'normal');
});

test('access logs drop search parameters', async () => {
  assert.equal(safeLogPath('/api/students/search?q=private-search&email=user@example.az'), '/api/students/search');
  const logs = [];
  mock.method(console, 'info', (...items) => logs.push(items));
  await call('/students/search?q=private-search', { token: await login('admin') });
  assert.ok(!JSON.stringify(logs).includes('private-search'));
});

test('audit dates include the Baku midnight boundary and summaries reflect the selected history', async () => {
  const token = await login('admin');
  db().auditLog = [{ id: 'midnight', at: '2026-10-14T21:00:00.000Z', actorId: 'admin-1', actorName: 'Admin', actorUsername: 'admin', actorRole: 'admin', category: 'Qiymətlər', action: 'Changed', target: 'Cadet', method: 'PUT', path: '/api/grades/1', status: 200, changes: [], details: [{ label: 'Comment', value: 'Searchable detail' }] }];
  const response = await call('/audit?from=2026-10-15&to=2026-10-15&q=searchable', { token });
  assert.equal(response.json.total, 1);
  assert.equal(response.json.summary.successful, 1);
  assert.equal((await call('/audit?from=2026-10-16&to=2026-10-15', { token })).status, 400);
});

test('the database lock rejects a second process regardless of its declared replica count', async () => {
  const database = createFakePostgres();
  const open = () => database.lockSession();
  const first = await import('../../dist/database/instanceLock.js');
  const second = await import('../../dist/database/instanceLock.js?second-process');
  try {
    await first.acquireInstanceLock(open);
    await assert.rejects(second.acquireInstanceLock(open), /Another backend/);
    await first.releaseInstanceLock();
    await second.acquireInstanceLock(open);
  } finally { await first.releaseInstanceLock(); await second.releaseInstanceLock(); }
});

test('a stale database snapshot fails its revision check instead of overwriting newer state', async () => {
  const database = createFakePostgres();
  const real = await import('../../dist/database/init.js?postgres-revision-test');
  real.setConnectionFactory(() => database.connect(), () => database.lockSession());
  try {
    await real.initializeDatabase();
    // Another process committed meanwhile.
    database.committed.appState.revision += 1;
    const committed = database.committed.appState.stateJson;
    await assert.rejects(real.updateDatabase((state) => { state.requests.push({ id: 'stale' }); }), /revision conflict/);
    assert.equal(database.committed.appState.stateJson, committed);
    assert.throws(() => real.getDatabase(), /revision conflict/);
  } finally { await real.closeDatabase(); real.setConnectionFactory(null); }
});

test('administrators can set a unique normalized email', async () => {
  const token = await login('admin');
  let response = await call('/admin/teachers/t-rauf', { method: 'PUT', token, body: { email: 'Rauf@Example.AZ' } });
  assert.equal(response.status, 200);
  assert.equal(db().teachers['t-rauf'].email, 'rauf@example.az');
  response = await call('/admin/teachers/t-rauf', { method: 'PUT', token, body: { email: 'new@example.az' } });
  assert.equal(response.status, 200);
  response = await call('/admin/teachers/t-elvin', { method: 'PUT', token, body: { email: 'NEW@example.az' } });
  assert.equal(response.status, 400);
  assert.equal(db().teachers['t-elvin'].email, undefined);
  response = await call('/admin/teachers/t-rauf', { method: 'PUT', token, body: { email: null } });
  assert.equal(response.status, 200);
  assert.equal(db().teachers['t-rauf'].email, undefined);
});

