import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { PASSWORD, call, db, login, startApp, stopApp } from './helpers.mjs';
import { createFakePostgres } from './fake-postgres.mjs';
import { SCHEMA_STATEMENTS } from '../../dist/database/schema.js';
import {
  SECURITY_AUDIT_EVENT_TYPES,
  isSecurityAuditEventType,
  listSecurityAuditEvents,
  recordSecurityAuditEvent,
  recordSecurityAuditEventInMemory,
} from '../../dist/database/repositories/index.js';
import { classifySecurityEvent, createApiRequestLogMiddleware } from '../../dist/middleware/apiRequestLog.js';

const pgInit = await import('../../dist/database/init.js?security-audit-pg');

beforeEach(async () => { await startApp(); });
after(stopApp);

test('PostgreSQL schema enforces CHECK constraints, indexes, and security_audit_logs table + view', () => {
  const joined = SCHEMA_STATEMENTS.join('\n');
  assert.match(joined, /CREATE TABLE IF NOT EXISTS security_audit_logs/);
  assert.match(joined, /CHECK \(role_token_id IN \('RT_SYSADMIN', 'RT_ADMIN', 'RT_INSPECTOR', 'RT_SENIOR_TEACHER', 'RT_TEACHER'\)\)/);
  assert.match(joined, /CHECK \(status_code BETWEEN 100 AND 599\)/);
  assert.match(joined, /CHECK \(event_type IN \('login_success', 'login_failed', 'access_denied'/);
  assert.match(joined, /CREATE OR REPLACE VIEW journal_security_audit_logs/);
  assert.match(joined, /journal_records_updated_at_idx/);
  assert.match(joined, /THEN 'senior_teacher'/);
  assert.match(joined, /CREATE OR REPLACE VIEW journal_teachers/);
});

test('securityAuditRepository persists, filters, and caps events in memory and PostgreSQL', async () => {
  assert.equal(SECURITY_AUDIT_EVENT_TYPES.length, 7);
  assert.equal(isSecurityAuditEventType('access_denied'), true);
  assert.equal(isSecurityAuditEventType('unknown'), false);

  const ev1 = {
    id: 'sec-1', occurredAt: '2026-11-26T12:00:00.000Z', eventType: 'access_denied',
    actorId: 't-rauf', roleTokenId: 'RT_TEACHER', dataCategory: 'ACCOUNTS',
    action: 'Səlahiyyət rədd edildi (403)', method: 'GET', path: '/api/v1/categories/accounts',
    statusCode: 403, clientIp: '127.0.0.1', requestId: 'req-1',
  };
  const ev2 = {
    id: 'sec-2', occurredAt: '2026-11-26T12:01:00.000Z', eventType: 'login_success',
    actorId: 'admin-1', roleTokenId: 'RT_SYSADMIN', dataCategory: 'AUTH_SESSIONS',
    action: 'Sistemə uğurlu giriş', method: 'POST', path: '/api/auth/login',
    statusCode: 200, clientIp: '127.0.0.1', requestId: 'req-2',
  };

  await recordSecurityAuditEvent(ev1);
  await recordSecurityAuditEvent(ev2);
  const memFiltered = await listSecurityAuditEvents({ eventType: 'access_denied', actorId: 't-rauf', dataCategory: 'ACCOUNTS' });
  assert.equal(memFiltered.items.length, 1);
  assert.equal(memFiltered.total, 1);
  assert.equal((await listSecurityAuditEvents({ actorId: 'missing' })).total, 0);
  assert.equal((await listSecurityAuditEvents({ dataCategory: 'CLUBS' })).total, 0);
  const memPage1 = await listSecurityAuditEvents({ limit: 1, offset: 0 });
  assert.equal(memPage1.items.length, 1);
  assert.equal(memPage1.total, 2);
  recordSecurityAuditEventInMemory({ ...ev1, id: 'sec-cap' }, 1);
  assert.equal((await listSecurityAuditEvents()).total, 1);

  const fake = createFakePostgres();
  pgInit.setConnectionFactory(fake.connect, fake.lockSession);
  const runner = pgInit.getQueryRunner();
  try {
    await recordSecurityAuditEvent(ev1, runner);
    await recordSecurityAuditEvent(ev2, runner);
    const pgFiltered = await listSecurityAuditEvents({ eventType: 'access_denied', actorId: 't-rauf', dataCategory: 'ACCOUNTS', limit: 10, offset: 0 }, runner);
    assert.equal(pgFiltered.items.length, 1);
    assert.equal(pgFiltered.total, 1);
    assert.equal(pgFiltered.items[0].id, 'sec-1');
    const pgPage1 = await listSecurityAuditEvents({ limit: 1, offset: 0 }, runner);
    assert.equal(pgPage1.items.length, 1);
    assert.equal(pgPage1.total, 2);
    const pgPastEnd = await listSecurityAuditEvents({ limit: 1, offset: 5 }, runner);
    assert.equal(pgPastEnd.items.length, 0);
    assert.equal(pgPastEnd.total, 2);
  } finally {
    pgInit.setConnectionFactory(null, null);
  }
});

test('403 access_denied, login, rotate, logout, and mutations are auto-logged and queryable via /v1/categories/audit/security-events', async () => {
  assert.equal(classifySecurityEvent('GET', '/api/grades', 200), null);
  assert.equal(classifySecurityEvent('GET', '/api/v1/categories/accounts', 403)?.eventType, 'access_denied');
  assert.equal(classifySecurityEvent('POST', '/api/auth/login', 401)?.eventType, 'login_failed');

  assert.equal((await call('/auth/login', { method: 'POST', body: { userNumber: 'admin', password: 'WrongPassword!' } })).status, 401);
  const admin = await login('admin');
  const teacher = await login('raliyev');
  assert.equal((await call('/v1/categories/accounts', { token: teacher })).status, 403);
  const rot = await call('/v1/categories/auth-sessions/rotate', { method: 'POST', token: teacher });
  assert.equal(rot.status, 200);
  assert.equal((await call('/grades', { method: 'POST', token: rot.json.token, body: { studentId: 2, grade: 9, subject: 'Cinayət hüququ', date: '2026-10-05' } })).status, 201);
  assert.equal((await call('/v1/categories/auth-sessions/logout', { method: 'POST', token: rot.json.token })).status, 204);

  await new Promise((resolve) => setTimeout(resolve, 20));

  const denied = await call('/v1/categories/audit/security-events?eventType=access_denied&category=ACCOUNTS&actorId=t-rauf&page=1&limit=10', { token: admin });
  assert.equal(denied.status, 200);
  assert.ok(denied.json.count >= 1);

  const allEvents = await call('/v1/categories/audit/security-events', { token: admin });
  const types = new Set(allEvents.json.events.map((e) => e.eventType));
  for (const expected of ['login_failed', 'login_success', 'access_denied', 'token_rotated', 'logout', 'data_mutation']) {
    assert.ok(types.has(expected), `missing eventType: ${expected}`);
  }

  // Real pagination totals across pages (limit=1 must report full total and totalPages > 1)
  const pagedEvents = await call('/v1/categories/audit/security-events?page=1&limit=1', { token: admin });
  assert.equal(pagedEvents.status, 200);
  assert.equal(pagedEvents.json.events.length, 1);
  assert.ok(pagedEvents.json.pagination.total >= 6);
  assert.equal(pagedEvents.json.pagination.totalPages, pagedEvents.json.pagination.total);
  assert.equal(Number(pagedEvents.headers.get('x-total-count')), pagedEvents.json.pagination.total);
  assert.equal(Number(pagedEvents.headers.get('x-total-pages')), pagedEvents.json.pagination.totalPages);

  const pagedApiLogs = await call('/v1/categories/audit/api-requests?page=1&limit=1', { token: admin });
  assert.equal(pagedApiLogs.status, 200);
  assert.equal(pagedApiLogs.json.entries.length, 1);
  assert.ok(pagedApiLogs.json.pagination.total >= 5);
  assert.equal(pagedApiLogs.json.pagination.totalPages, pagedApiLogs.json.pagination.total);
  assert.equal(Number(pagedApiLogs.headers.get('x-total-count')), pagedApiLogs.json.pagination.total);

  // Unified route classification: v1 auth-sessions rotate & logout appear in leadership auditLog too
  const auditPaths = new Set((db().auditLog || []).map((entry) => entry.path));
  assert.ok(auditPaths.has('/api/v1/categories/auth-sessions/rotate'), 'v1 rotate recorded in auditLog');
  assert.ok(auditPaths.has('/api/v1/categories/auth-sessions/logout'), 'v1 logout recorded in auditLog');

  const freshTeacher = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } });
  assert.equal((await call('/v1/categories/audit/security-events', { token: freshTeacher.json.token })).status, 403);

  let finish = null;
  const mw = createApiRequestLogMiddleware(async () => undefined, async () => { throw new Error('audit-write-failed'); });
  mw({ method: 'GET', url: '/api/v1/categories/accounts', socket: { remoteAddress: '127.0.0.1' } }, { statusCode: 403, on(ev, fn) { if (ev === 'finish') finish = fn; } }, () => {});
  finish();
  await new Promise((resolve) => setTimeout(resolve, 10));
});
