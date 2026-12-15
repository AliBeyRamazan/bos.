import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { idleLimitMs } from '../../dist/security/sessionStore.js';
beforeEach(() => startApp()); after(stopApp);
const publish = () => { db().settings = { notice: { announcement: { show: true, text: 'INTERNAL_STAFF_NOTICE', roles: ['admin', 'inspector', 'teacher'] } } }; };

test('public settings hide staff announcements after session inactivity while keeping public branding available', async (context) => {
  const token = await login('raliyev'); publish();
  const active = await call('/settings', { token }); assert.equal(active.status, 200); assert.equal(active.json.settings.notice.announcement.text, 'INTERNAL_STAFF_NOTICE');
  const now = Date.now(); context.mock.method(Date, 'now', () => now + idleLimitMs('teacher') + 1000);
  const expired = await call('/settings', { token }); assert.equal(expired.status, 200); assert.ok(expired.json.settings.branding);
  assert.equal(expired.json.settings.notice.announcement.show, false); assert.equal(expired.json.settings.notice.announcement.text, '');
  assert.equal((await call('/auth/profile', { token })).status, 401);
});

test('maintenance mode does not expose staff announcements to a signed-out ordinary teacher', async () => {
  const token = await login('raliyev'); publish(); db().settings.notice.maintenance = true;
  const reply = await call('/settings', { token }); assert.equal(reply.status, 200);
  assert.equal(reply.json.settings.notice.announcement.text, ''); assert.equal((await call('/auth/profile', { token })).status, 401);
});
