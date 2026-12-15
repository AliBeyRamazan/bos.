// The checks of the former console scripts (delete-put-security, http-method-security,
// mass-assignment, method-confusion, options-info-disclosure, schedule-validation), now as real
// assertions against the shared test app.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, beforeEach, test } from 'node:test';
import { G, apiBaseUrl, call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

// fetch refuses TRACE, so it goes through the plain http client.
async function rawStatus(method, path) {
  const base = new URL(apiBaseUrl());
  return new Promise((resolve, reject) => {
    const request = http.request({ host: base.hostname, port: base.port, path: `${base.pathname}${path}`, method }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
    request.end();
  });
}

const UUID = 'bbbbbbbb-0000-4000-8000-000000000001';

test('changing and deleting records needs a signed-in user', async () => {
  const attempts = [
    ['DELETE', '/students/1'],
    ['DELETE', `/grades/${G['g-1']}`],
    ['DELETE', `/attendance/${UUID}`],
    ['DELETE', `/schedule/${UUID}`],
    ['PUT', '/students/1', { name: 'Hacker' }],
    ['PUT', `/grades/${G['g-1']}`, { grade: 10 }],
    ['PUT', `/schedule/${UUID}`, { room: '1' }],
    ['POST', '/students', { name: 'Ad', surname: 'Soyad', course: 1, team: 1, studentNumber: 'AZ10001' }],
  ];
  for (const [method, path, body] of attempts) {
    const response = await call(path, { method, body });
    assert.equal(response.status, 401, `${method} ${path}`);
  }
  assert.equal(db().students.length, 4);
  assert.equal(db().grades.find((item) => item.id === G['g-1']).grade, 8);
});

test('a teacher cannot change cadets, the schedule or accounts', async () => {
  const rauf = await login('raliyev');
  assert.equal((await call('/students/1', { method: 'PUT', token: rauf, body: { name: 'Dəyişdi' } })).status, 403);
  assert.equal((await call('/students/1', { method: 'DELETE', token: rauf })).status, 403);
  assert.equal((await call('/admin/teachers/t-rauf', { method: 'PUT', token: rauf, body: { isAdmin: true } })).status, 403);
  assert.equal(db().teachers['t-rauf'].isAdmin, false);
});

test('unknown and privilege fields are refused instead of stored', async () => {
  const admin = await login('admin');
  const student = (overrides) => ({ name: 'Elşad', surname: 'Talıblı', course: 1, team: 1, studentNumber: 'AZ10099', ...overrides });
  for (const extra of [{ id: 77 }, { kafedra: 'Başqa' }, { createdAt: '2020-01-01' }, { isAdmin: true }]) {
    const response = await call('/students', { method: 'POST', token: admin, body: student(extra) });
    assert.equal(response.status, 400, JSON.stringify(extra));
  }
  assert.equal((await call('/students', { method: 'POST', token: admin, body: student({ course: 9 }) })).status, 400);
  assert.equal((await call('/students', { method: 'POST', token: admin, body: student({ course: 'bir' }) })).status, 400);
  assert.equal((await call('/students', { method: 'POST', token: admin, body: { name: 'Tək' } })).status, 400);
  assert.equal((await call('/students/1', { method: 'PUT', token: admin, body: { kafedra: 'Başqa' } })).status, 400);

  for (const extra of [{ status: 'active' }, { permissions: ['all'] }, { authVersion: 9 }]) {
    const response = await call('/admin/teachers/t-rauf', { method: 'PUT', token: admin, body: { title: 'Baş müəllim', ...extra } });
    assert.equal(response.status, 400, JSON.stringify(extra));
  }
  // System fields are dropped silently: the request goes through, the field does not.
  db().teachers['t-rauf'].failedLoginAttempts = 3;
  const system = await call('/admin/teachers/t-rauf', { method: 'PUT', token: admin, body: { title: 'Baş müəllim', failedLoginAttempts: 0, id: 'admin-1' } });
  assert.equal(system.status, 200, system.text);
  assert.equal(db().teachers['t-rauf'].failedLoginAttempts, 3);
  assert.equal(db().teachers['t-rauf'].id, 't-rauf');
  // A proper admin change goes through.
  const ok = await call('/admin/teachers/t-rauf', { method: 'PUT', token: admin, body: { title: 'Baş müəllim' } });
  assert.equal(ok.status, 200, ok.text);
});

test('the HTTP method cannot be swapped or bent', async () => {
  const admin = await login('admin');
  for (const header of ['X-HTTP-Method-Override', 'X-HTTP-Method', 'X-Method-Override']) {
    const response = await call('/students', { method: 'POST', token: admin, headers: { [header]: 'DELETE' }, body: {} });
    assert.equal(response.status, 400, header);
  }
  const patch = await call('/students/1', { method: 'PATCH', token: admin, body: {} });
  assert.ok([400, 405].includes(patch.status), `PATCH: ${patch.status}`);
  assert.ok([400, 405].includes(await rawStatus('TRACE', '/students')), 'TRACE');
  // Read-only endpoints do not accept writes.
  assert.ok([404, 405].includes((await call('/auth/profile', { method: 'POST', token: admin })).status));
  assert.ok([404, 405].includes((await call('/statistics', { method: 'POST', token: admin, body: {} })).status));
  assert.ok([404, 405].includes((await call('/auth/login', { method: 'GET' })).status));
  assert.ok([200, 204].includes((await call('/health', { method: 'HEAD' })).status));
});

test('OPTIONS answers a preflight without revealing the server', async () => {
  const response = await call('/students', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5174', 'Access-Control-Request-Method': 'POST' },
  });
  assert.ok([200, 204].includes(response.status), String(response.status));
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal(response.headers.get('server'), null);
  const methods = String(response.headers.get('access-control-allow-methods') || '');
  assert.ok(!/TRACE|CONNECT|PATCH/.test(methods), methods);
  assert.equal(response.text, '');
});
