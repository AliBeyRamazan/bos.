import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createFakePostgres } from './fake-postgres.mjs';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { cloneDatabase, emptyDatabase } from '../../dist/database/state.js';
import {
  listApiRequestLogs,
  recordApiRequestLog,
  recordApiRequestLogInMemory,
  resetMemoryApiRequestLogs,
} from '../../dist/database/repositories/index.js';
import { sessionStore } from '../../dist/security/sessionStore.js';
import {
  projectAccounts,
  projectCatalog,
  projectPublicMeta,
} from '../../dist/security/dataProjection.js';
import {
  projectCadetFamilyRecord,
  projectCadetRecord,
} from '../../dist/services/cadetProjection.js';
import { apiRequestLogMiddleware, createApiRequestLogMiddleware } from '../../dist/middleware/apiRequestLog.js';

const pgInit = await import('../../dist/database/init.js?real-pg-runner');

beforeEach(async () => {
  sessionStore.reset();
  resetMemoryApiRequestLogs();
  await startApp();
});

after(stopApp);

test('api request log repository records, filters, and bounds logs in memory and PostgreSQL', async () => {
  const sampleA = {
    requestId: 'req-a',
    requestedAt: '2026-11-26T10:00:00.000Z',
    method: 'GET',
    path: '/api/grades',
    dataCategory: 'GRADES',
    sensitivity: 'ACADEMIC_OPERATIONAL',
    actorId: 't-1',
    roleTokenId: 'RT_TEACHER',
    tokenId: 'tok-a',
    statusCode: 200,
    latencyMs: 12,
    clientIp: '127.0.0.1',
  };
  const sampleB = {
    requestId: 'req-b',
    requestedAt: '2026-11-26T10:01:00.000Z',
    method: 'GET',
    path: '/api/students',
    dataCategory: 'CADETS_CORE',
    sensitivity: 'CONFIDENTIAL_PII',
    actorId: 'a-1',
    roleTokenId: 'RT_ADMIN',
    tokenId: 'tok-b',
    statusCode: 200,
    latencyMs: 7,
    clientIp: '127.0.0.1',
  };

  await recordApiRequestLog(sampleA);
  await recordApiRequestLog(sampleB);
  const memFiltered = await listApiRequestLogs({ category: 'GRADES', actorId: 't-1', roleTokenId: 'RT_TEACHER' });
  assert.equal(memFiltered.items.length, 1);
  assert.equal(memFiltered.total, 1);
  assert.equal((await listApiRequestLogs({ actorId: 'nonexistent' })).total, 0);
  assert.equal((await listApiRequestLogs({ roleTokenId: 'RT_INSPECTOR' })).total, 0);
  const memAll = await listApiRequestLogs();
  assert.equal(memAll.items.length, 2);
  assert.equal(memAll.total, 2);
  // Real total preserved across page slices and past-end offsets
  const memPage1 = await listApiRequestLogs({ limit: 1, offset: 0 });
  assert.equal(memPage1.items.length, 1);
  assert.equal(memPage1.total, 2);
  const memPastEnd = await listApiRequestLogs({ limit: 1, offset: 5 });
  assert.equal(memPastEnd.items.length, 0);
  assert.equal(memPastEnd.total, 2);

  const fake = createFakePostgres();
  pgInit.setConnectionFactory(fake.connect, fake.lockSession);
  const runner = pgInit.getQueryRunner();
  try {
    await recordApiRequestLog(sampleA, runner);
    await recordApiRequestLog(sampleB, runner);
    const filtered = await listApiRequestLogs({ category: 'CADETS_CORE', actorId: 'a-1', roleTokenId: 'RT_ADMIN', limit: 10, offset: 0 }, runner);
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.total, 1);
    assert.equal(filtered.items[0].requestId, 'req-b');
    const pgPage1 = await listApiRequestLogs({ limit: 1, offset: 0 }, runner);
    assert.equal(pgPage1.items.length, 1);
    assert.equal(pgPage1.total, 2);
    const pgPastEnd = await listApiRequestLogs({ limit: 1, offset: 5 }, runner);
    assert.equal(pgPastEnd.items.length, 0);
    assert.equal(pgPastEnd.total, 2);
  } finally {
    pgInit.setConnectionFactory(null, null);
  }
});

test('category projections and cadet/profile serializers enforce allow-list redaction without leaking secrets', async () => {
  const sampleDb = cloneDatabase(emptyDatabase);
  sampleDb.settings = { academyName: 'Akademiya', siteName: 'Jurnal' };
  sampleDb.teachers = {
    t1: {
      id: 't1',
      username: 'AZ00001',
      password: 'secret-bcrypt-hash',
      loginPasswordPlain: 'secret-plain',
      failedLoginAttempts: 3,
      lockedUntil: '2026-12-01T00:00:00Z',
    },
  };
  sampleDb.students = [
    { id: 1, name: 'Kamran', surname: 'Əliyev', studentNumber: 'AZ10001', course: 1, team: 1, family: { status: 'ata-yoxdur', guardian: 'emi', note: 'Nested family note' }, secretExtra: 'drop-me' },
  ];
  sampleDb.kafedras = [{ id: 'k1', name: 'Hüquq', unexpected: 'drop' }];
  sampleDb.subjects = [{ id: 's1', name: 'Cinayət hüququ' }];
  sampleDb.rooms = [{ name: '101' }];
  sampleDb.calendarEvents = [{ start: '2026-09-15', end: '2026-09-15', name: 'And' }];

  const pub = projectPublicMeta(sampleDb, false);
  assert.equal(pub.academyName, 'Akademiya');
  const accounts = projectAccounts(sampleDb);
  assert.equal(accounts.records[0].password, undefined);
  assert.equal(accounts.records[0].loginPasswordPlain, undefined);
  assert.equal(projectCatalog(sampleDb).kafedras[0].unexpected, undefined);

  const coreCadet = projectCadetRecord(sampleDb.students[0], { includeFamily: false });
  assert.equal(coreCadet.family, undefined);
  assert.equal(coreCadet.familyStatus, undefined);
  assert.equal(coreCadet.secretExtra, undefined);
  const sensitive = projectCadetFamilyRecord(sampleDb.students[0]);
  assert.equal(sensitive.familyStatus, 'ata-yoxdur');
  assert.equal(sensitive.family.note, 'Nested family note');

  // getProfile uses the same canonical account serializer as login (strips loginPasswordPlain, failedLoginAttempts, lockedUntil)
  db().teachers['t-rauf'].loginPasswordPlain = 'plain-secret';
  db().teachers['t-rauf'].failedLoginAttempts = 4;
  db().teachers['t-rauf'].lockedUntil = '2026-12-01T00:00:00Z';
  const teacherToken = await login('raliyev');
  const profile = await call('/auth/profile', { token: teacherToken });
  assert.equal(profile.status, 200);
  assert.equal(profile.json.password, undefined);
  assert.equal(profile.json.loginPasswordPlain, undefined);
  assert.equal(profile.json.failedLoginAttempts, undefined);
  assert.equal(profile.json.lockedUntil, undefined);
});

test('apiRequestLogMiddleware logs GET/POST API requests without query strings and handles edge cases', async () => {
  const adminToken = await login('admin');
  const res = await call('/grades?studentId=2', { token: adminToken });
  assert.equal(res.status, 200);
  const badQuery = await call('/grades?studentId=2&search=secret-query', { token: adminToken });
  assert.equal(badQuery.status, 400);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const { items: logs, total } = await listApiRequestLogs({ category: 'GRADES' });
  assert.ok(logs.length >= 2 && total >= 2);
  assert.equal(logs[0].path, '/api/grades');
  assert.equal(logs[0].roleTokenId, 'RT_SYSADMIN');
  assert.ok(logs.every((entry) => !entry.path.includes('secret-query')));

  // Ring-buffer cap in memory
  recordApiRequestLogInMemory({ ...logs[0], requestId: 'cap-1' }, 1);
  const capped = await listApiRequestLogs();
  assert.equal(capped.items.length, 1);
  assert.equal(capped.total, 1);

  // Unmatched routes without req.dataCategory fall back cleanly to PUBLIC_META (no URL sniffing)
  let recordedEntry = null;
  let finishHandler = null;
  const req = { method: 'get', url: '/api/nonexistent-404-route', socket: { remoteAddress: '' } };
  const fakeRes = { statusCode: 404, on(event, fn) { if (event === 'finish') finishHandler = fn; } };
  let nextCalled = false;
  const captureMw = createApiRequestLogMiddleware(async (entry) => { recordedEntry = entry; });
  captureMw(req, fakeRes, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  finishHandler();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(recordedEntry?.dataCategory, 'PUBLIC_META');

  // Default exported middleware still executes cleanly
  let defaultFinish = null;
  apiRequestLogMiddleware({ method: 'get', url: '/api/health', socket: { remoteAddress: '' } }, { statusCode: 200, on(event, fn) { if (event === 'finish') defaultFinish = fn; } }, () => {});
  defaultFinish();

  // Rejecting sink is swallowed cleanly without crashing the server
  let failingFinish = null;
  const failingMw = createApiRequestLogMiddleware(async () => { throw new Error('disk full'); });
  failingMw(req, { statusCode: 200, on(event, fn) { if (event === 'finish') failingFinish = fn; } }, () => {});
  failingFinish();
  await new Promise((resolve) => setTimeout(resolve, 10));
});
