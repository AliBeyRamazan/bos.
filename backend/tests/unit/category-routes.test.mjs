import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { PASSWORD, call, db, login, startApp, stopApp } from './helpers.mjs';
import { requireDataCategory } from '../../dist/middleware/accessControl.js';
import { applyAcademySettings } from '../../dist/services/academySettings.js';
import { sessionStore } from '../../dist/security/sessionStore.js';

beforeEach(async () => {
  await startApp();
});
after(stopApp);

test('requireDataCategory enforces anonymous and Role Token ID policies', () => {
  const guard = requireDataCategory('ACCOUNTS');
  const headers = {};
  let statusCode = 0;
  let nextCalled = false;
  const res = {
    setHeader(k, v) { headers[k] = v; },
    status(code) { statusCode = code; return this; },
    json() { return this; },
  };

  guard({}, res, () => { nextCalled = true; });
  assert.equal(statusCode, 401);
  assert.equal(headers['X-Data-Category'], 'ACCOUNTS');
  assert.equal(nextCalled, false);

  statusCode = 0;
  guard({ teacher: { id: 't-rauf' } }, res, () => { nextCalled = true; });
  assert.equal(statusCode, 403);
  assert.equal(nextCalled, false);

  guard({ teacher: { id: 'admin-1', roleTokenId: 'RT_SYSADMIN' } }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});

test('v1 categories 1-8 enforce isolation, DTO filtering, and Role Token IDs', async () => {
  db().students[0].familyStatus = 'Tam ailə';
  db().students[0].guardian = 'Ata';
  db().students[0].familyNote = 'Xüsusi qeyd';
  db().studentNotes = [{ id: 'note-1', studentId: 1, text: 'Nizam-intizam əla', createdAt: '2026-10-05T10:00:00Z' }];

  const pub = await call('/v1/categories/public-meta');
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get('x-data-category'), 'PUBLIC_META');

  const loginRes = await call('/v1/categories/auth-sessions/login', {
    method: 'POST',
    body: { userNumber: 'admin', password: PASSWORD },
  });
  assert.equal(loginRes.status, 200);
  const rotated = await call('/v1/categories/auth-sessions/rotate', { method: 'POST', token: loginRes.json.token });
  assert.equal(rotated.status, 200);
  const admin = rotated.json.token;
  assert.equal((await call('/v1/categories/auth-sessions/session', { token: admin })).status, 200);

  const inspector = await login('inspektor2');
  const teacher = await login('raliyev');

  const accounts = await call('/v1/categories/accounts', { token: admin });
  assert.equal(accounts.status, 200);
  assert.ok(accounts.json.records.every((r) => r.password === undefined && Boolean(r.roleTokenId)));
  assert.equal((await call('/v1/categories/accounts', { token: teacher })).status, 403);
  assert.equal((await call('/v1/categories/accounts', { token: inspector })).status, 403);

  const catalog = await call('/v1/categories/catalog', { token: teacher });
  assert.equal(catalog.status, 200);
  assert.ok(catalog.json.kafedras.length >= 1 && catalog.json.subjects.length >= 1);
  assert.equal((await call('/v1/categories/schedule', { token: teacher })).status, 200);

  const cadets = await call('/v1/categories/cadets', { token: admin });
  assert.equal(cadets.status, 200);
  assert.ok(cadets.json.every((s) => s.familyStatus === undefined && s.guardian === undefined));
  const cadetsScoped = await call('/v1/categories/cadets?course=2&team=1', { token: inspector });
  assert.equal(cadetsScoped.status, 200);
  assert.ok(cadetsScoped.json.every((s) => Number(s.course) === 2 && Number(s.team) === 1));

  const family = await call('/v1/categories/cadets-family', { token: admin });
  assert.equal(family.status, 200);
  assert.equal(family.json.familyRecords.length, 1);
  assert.equal(family.json.notes.length, 1);
  assert.equal((await call('/v1/categories/cadets-family/1/notes', { token: inspector })).status, 200);
  assert.equal((await call('/v1/categories/cadets-family', { token: teacher })).status, 403);

  assert.equal((await call('/v1/categories/grades', { token: teacher })).status, 200);
  assert.equal((await call('/v1/categories/auth-sessions/logout', { method: 'POST', token: admin })).status, 204);
});

test('v1 categories 9-17 enforce isolation, unified DB request log queries, and Role Token IDs', async () => {
  db().clubs = [{ id: 'club-1', name: 'Şahmat', active: true, courses: [1, 2], members: [], sessions: [] }];
  const admin = await login('admin');
  const inspector = await login('inspektor2');
  const teacher = await login('raliyev');

  assert.equal((await call('/v1/categories/attendance', { token: teacher })).status, 200);
  const journalSave = await call('/v1/categories/journal/lesson', {
    method: 'POST',
    token: teacher,
    body: { subject: 'Cinayət hüququ', date: '2026-10-05', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }] },
  });
  assert.equal(journalSave.status, 200, journalSave.text);
  assert.equal(journalSave.headers.get('x-data-category'), 'JOURNAL');

  assert.equal((await call('/v1/categories/exams/configs', { token: admin })).status, 200);
  assert.equal((await call('/v1/categories/exams/scoreboard?course=2&team=1&subject=Cinay%C9%99t%20h%C3%BCququ', { token: inspector })).status, 200);
  assert.equal((await call('/v1/categories/exams/teacher-scoreboard?course=2&team=1&subject=Cinay%C9%99t%20h%C3%BCququ', { token: teacher })).status, 200);

  assert.equal((await call('/v1/categories/clubs', { token: admin })).status, 200);
  assert.equal((await call('/v1/categories/clubs', { token: inspector })).status, 403);
  assert.equal((await call('/v1/categories/requests', { token: teacher })).status, 200);

  assert.equal((await call('/v1/categories/archive/deleted', { token: inspector })).status, 200);
  assert.equal((await call('/v1/categories/archive/students', { token: admin })).status, 200);
  assert.equal((await call('/v1/categories/archive/deleted', { token: teacher })).status, 403);

  assert.equal((await call('/v1/categories/analytics/overview', { token: admin })).status, 200);
  assert.equal((await call('/v1/categories/analytics/statistics', { token: inspector })).status, 200);
  assert.equal((await call('/v1/categories/analytics/statistics', { token: teacher })).status, 403);

  assert.equal((await call('/v1/categories/audit/changes', { token: admin })).status, 200);
  assert.equal((await call('/v1/categories/audit/alerts', { token: teacher })).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const apiLogs = await call('/v1/categories/audit/api-requests?category=ATTENDANCE&roleTokenId=RT_TEACHER&actorId=t-rauf&limit=10&offset=0', { token: admin });
  assert.equal(apiLogs.status, 200);
  assert.ok(apiLogs.json.count >= 1);
  assert.equal((await call('/v1/categories/audit/api-requests', { token: admin })).status, 200);
  assert.equal((await call('/v1/categories/audit/api-requests', { token: teacher })).status, 403);

  assert.equal((await call('/v1/categories/system/info', { token: admin })).status, 200);
  const cls = await call('/v1/categories/system/classification', { token: admin });
  assert.equal(cls.status, 200);
  assert.equal(cls.json.totalCategories, 17);
  assert.equal((await call('/v1/categories/system/info', { token: teacher })).status, 403);
});

test('maintenance-mode logout works on both /auth/logout and /v1/categories/auth-sessions/logout, and /statistics authenticates once', async (t) => {
  const legacyTeacher = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } });
  const v1Teacher = await call('/v1/categories/auth-sessions/login', { method: 'POST', body: { userNumber: 'emammadov', password: PASSWORD } });
  assert.equal(legacyTeacher.status, 200);
  assert.equal(v1Teacher.status, 200);

  db().settings = { notice: { maintenance: true, maintenanceText: 'Texniki iş gedir' } };
  applyAcademySettings(db().settings);
  try {
    // Normal endpoints remain blocked during maintenance
    assert.equal((await call('/auth/me', { token: legacyTeacher.json.token })).status, 401);
    assert.equal((await call('/v1/categories/auth-sessions/me', { token: v1Teacher.json.token })).status, 401);

    // Explicit authMiddlewareAllowMaintenance allows logout on BOTH routes
    assert.equal((await call('/auth/logout', { method: 'POST', token: legacyTeacher.json.token })).status, 204);
    assert.equal((await call('/v1/categories/auth-sessions/logout', { method: 'POST', token: v1Teacher.json.token })).status, 204);
  } finally {
    db().settings = {};
    applyAcademySettings(db().settings);
  }

  // /api/statistics/* authenticates exactly once per request and still enforces role isolation
  const inspector = await login('inspektor2');
  const teacher = await login('raliyev');
  let authCalls = 0;
  const originalAuthenticate = sessionStore.authenticate;
  t.mock.method(sessionStore, 'authenticate', (...args) => {
    authCalls += 1;
    return originalAuthenticate(...args);
  });
  const okStats = await call('/statistics/dashboard-summary', { token: inspector });
  assert.equal(okStats.status, 200);
  assert.equal(authCalls, 1, 'statistics route must run authMiddleware only once');

  authCalls = 0;
  const blockedTeacher = await call('/statistics/dashboard-summary', { token: teacher });
  assert.equal(blockedTeacher.status, 403);
  assert.equal(authCalls, 1, 'blocked statistics route must also authenticate only once');
});
