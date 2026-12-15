import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

test('login answers the same for an unknown user and a wrong password', async () => {
  const unknown = await call('/auth/login', { method: 'POST', body: { userNumber: 'yoxdur', password: 'Sehv123!' } });
  const wrong = await call('/auth/login', { method: 'POST', body: { userNumber: 'admin', password: 'Sehv123!' } });
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(unknown.json.error.message, wrong.json.error.message);
  assert.doesNotMatch(wrong.json.error.message, /Qalan/);
});

test('repeated failures block that address and username only, never the account itself', async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await call('/auth/login', { method: 'POST', body: { userNumber: 'admin', password: 'Sehv123!' } });
    assert.equal(response.status, 401);
  }
  const blocked = await call('/auth/login', { method: 'POST', body: { userNumber: 'admin', password: 'Parol123!' } });
  assert.equal(blocked.status, 429, 'this address is paused for this username');

  // Same behaviour for a username that does not exist: nothing to learn from the answers.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await call('/auth/login', { method: 'POST', body: { userNumber: 'yoxdur', password: 'Sehv123!' } });
  }
  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'yoxdur', password: 'Sehv123!' } })).status, 429);

  // The admin from another address still gets in (trust proxy is loopback in tests).
  const otherAddress = await call('/auth/login', {
    method: 'POST',
    headers: { 'X-Forwarded-For': '10.1.2.3' },
    body: { userNumber: 'admin', password: 'Parol123!' },
  });
  assert.equal(otherAddress.status, 200, otherAddress.text);
});

test('the database health check is for admins only', async () => {
  assert.equal((await call('/health/db')).status, 401);
  const teacher = await login('raliyev');
  assert.equal((await call('/health/db', { token: teacher })).status, 403);
  assert.equal((await call('/health')).status, 200);
});

test('oversized requests and grade notes are rejected or trimmed', async () => {
  const big = await call('/auth/login', { method: 'POST', body: { userNumber: 'admin', password: 'x'.repeat(2 * 1024 * 1024) } });
  assert.equal(big.status, 413);

  const rauf = await login('raliyev');
  const grade = await call('/grades', {
    method: 'POST',
    token: rauf,
    body: { studentId: 2, grade: 8, subject: 'Cinayət hüququ', date: '2026-10-05', note: { comment: 'a'.repeat(5000), junk: 'b'.repeat(5000), answers: Array(500).fill(1) } },
  });
  assert.equal(grade.status, 201, grade.text);
  assert.equal(grade.json.note.comment.length, 500);
  assert.equal(grade.json.note.junk, undefined);
  assert.equal(grade.json.note.answers.length, 50);
});

test('lists can be paged with limit/offset and report the total', async () => {
  const admin = await login('admin');
  const page = await call('/grades?limit=2&offset=1', { token: admin });
  assert.equal(page.status, 200);
  assert.equal(page.json.length, 2);
  assert.equal(page.headers.get('x-total-count'), '4');
  const all = await call('/grades', { token: admin });
  assert.equal(all.json.length, 4);
  assert.equal(all.headers.get('x-total-count'), null);
});

test('teachers cannot reach admin or inspector screens', async () => {
  const teacher = await login('raliyev');
  for (const path of ['/statistics', '/statistics/teacher-activity', '/students/search', '/archive/deleted', '/requests/summary', '/schedule/teachers']) {
    assert.equal((await call(path, { token: teacher })).status, 403, path);
  }
});

test('passport IDs log in regardless of letter case and stay unique', async () => {
  const admin = await login('admin');
  const created = await call('/admin/teachers', {
    method: 'POST',
    token: admin,
    body: { username: 'AZ00042', password: 'Dəniz-Sahil-2026', name: 'Pasport', surname: 'Yoxlama', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası' },
  });
  assert.equal(created.status, 201, created.text);

  const lower = await call('/auth/login', { method: 'POST', body: { userNumber: 'az00042', password: 'Dəniz-Sahil-2026' } });
  assert.equal(lower.status, 200, lower.text);
  assert.equal(lower.json.teacher.username, 'AZ00042');

  const duplicate = await call('/admin/teachers', {
    method: 'POST',
    token: admin,
    body: { username: 'az00042', password: 'Dəniz-Sahil-2026', name: 'Başqa', surname: 'Şəxs', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası' },
  });
  assert.equal(duplicate.status, 400);
  assert.match(duplicate.json.error.message, /pasport ID/);
});
