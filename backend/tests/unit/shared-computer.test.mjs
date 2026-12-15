import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, login, startApp, stopApp } from './helpers.mjs';

// One classroom computer, two teachers in a row.
beforeEach(async () => {
  await startApp();
});
after(stopApp);

test('the first teacher\'s token stops working when they sign out; the next teacher sees only their own', async () => {
  const first = await login('raliyev');
  assert.equal((await call('/auth/profile', { token: first })).json.username, 'raliyev');
  assert.equal((await call('/auth/logout', { method: 'POST', token: first })).status, 204);
  assert.equal((await call('/auth/profile', { token: first })).status, 401, 'signed out means signed out');
  assert.equal((await call('/grades', { token: first })).status, 401);

  const second = await login('emammadov');
  const profile = await call('/auth/profile', { token: second });
  assert.equal(profile.json.username, 'emammadov');
  // The first teacher's records are not in the second one's answers.
  const grades = (await call('/grades', { token: second })).json;
  const rows = Array.isArray(grades) ? grades : grades.grades || grades.items || [];
  assert.ok(rows.every((row) => row.createdById !== 't-rauf'), 'no record of the first teacher');
});

test('no API answer may be kept by the browser or a proxy', async () => {
  const token = await login('raliyev');
  for (const path of ['/auth/profile', '/grades', '/students', '/auth/session']) {
    const answer = await call(path, { token });
    assert.equal(answer.headers.get('cache-control'), 'no-store', path);
  }
  const refused = await call('/grades');
  assert.equal(refused.status, 401);
  assert.equal(refused.headers.get('cache-control'), 'no-store');
});
