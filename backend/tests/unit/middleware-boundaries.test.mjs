import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { db, startApp, stopApp } from './helpers.mjs';
import {
  getAccessContext,
  protectTargetAccount,
  requireAdmin,
  requireAdminOrInspector,
  requireAdminViewer,
  requireDataCategory,
  requireManager,
  requireRight,
  requireStudentAccessible,
  resolveRequestAccess,
} from '../../dist/middleware/accessControl.js';
import { errorResponseFormatter } from '../../dist/middleware/errorResponse.js';
import { blockMethodOverride, blockDangerousMethods, allowMethods, handle405, handleHeadMethod, httpMethodSecurity } from '../../dist/middleware/httpMethodSecurity.js';
import { getViewerAccess } from '../../dist/security/accessControl.js';
import { errorHandler } from '../../dist/middleware/logging.js';

const response = () => ({ statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, send(value) { this.body = value; return this; }, setHeader(name, value) { this.headers[name] = value; }, removeHeader(name) { delete this.headers[name]; } });
beforeEach(() => startApp());
after(stopApp);

test('unrecognized client errors receive an Azerbaijani message without internal diagnostics', (context) => {
  context.mock.method(console, 'error', () => {});
  const res = response(); errorHandler({ status: 422, message: 'private failure' }, { method: 'POST', url: '/api/test' }, res, () => {});
  assert.equal(res.statusCode, 422); assert.deepEqual(res.body, { error: 'Sorğu yerinə yetirilmədi', requestId: undefined });
});

test('role guards distinguish missing login, removed account, teacher, inspector and administrator', () => {
  for (const guard of [requireAdmin, requireAdminOrInspector]) {
    for (const [id, expected] of [[undefined, 401], ['removed-account', 403], ['t-rauf', 403], ['insp-2', guard === requireAdmin ? 403 : 200], ['admin-1', 200]]) {
      const res = response(); let calls = 0;
      guard({ teacher: id ? { id } : undefined }, res, () => calls++);
      assert.equal(res.statusCode, expected);
      assert.equal(calls, expected === 200 ? 1 : 0);
    }
  }
});

test('student access helpers enforce existence, lesson scope and manager roles at the service boundary', () => {
  const req = { teacher: { id: 't-rauf' }, query: {} };
  assert.equal(requireStudentAccessible(req, response(), db(), 1).id, 1);
  const foreign = response();
  assert.equal(requireStudentAccessible(req, foreign, db(), 4), null);
  assert.equal(foreign.statusCode, 403);
  const absent = response();
  assert.equal(requireStudentAccessible(req, absent, db(), 999), null);
  assert.equal(absent.statusCode, 404);
  const teacher = getViewerAccess(db(), 't-rauf');
  const inspector = getViewerAccess(db(), 'insp-2');
  const admin = getViewerAccess(db(), 'admin-1');
  assert.equal(requireManager(response(), teacher), false);
  assert.equal(requireManager(response(), inspector), true);
  assert.equal(requireAdminViewer(response(), inspector), false);
  assert.equal(requireAdminViewer(response(), admin), true);
  assert.equal(getAccessContext({ query: {} }, response()), null);
  assert.equal(getAccessContext({ teacher: { id: 'removed' }, query: {} }, response()), null);
});

test('Express Access Control adapter resolves and caches the Principal once across chained guards', () => {
  const req = { teacher: { id: 'admin-1' }, params: { id: 't-rauf' }, query: {} };
  const first = resolveRequestAccess(req);
  assert.ok(first.principal);
  assert.equal(req.principal, first.principal);

  let passed = 0;
  requireAdmin(req, response(), () => { passed += 1; });
  requireDataCategory('ACCOUNTS')(req, response(), () => { passed += 1; });
  requireRight('management.accounts', 'edit')(req, response(), () => { passed += 1; });
  protectTargetAccount(req, response(), () => { passed += 1; });
  const ctx = getAccessContext(req, response());

  assert.equal(passed, 4);
  assert.equal(ctx.principal, first.principal);
  assert.equal(ctx.viewer, first.principal);
  assert.equal(req.principal, first.principal);
});

test('error formatting normalizes alternate bodies and caps individual detail messages', () => {
  const cases = [
    [400, 'Mətn', 'Mətn'], [500, null, 'Sorğu yerinə yetirilmədi'],
    [400, { message: 'Mesaj' }, 'Mesaj'], [400, { error: 7 }, 'Sorğu yerinə yetirilmədi'],
    [400, { error: { message: 3 } }, 'Sorğu yerinə yetirilmədi'],
    [200, { errors: ['x'] }, 'Sorğu yerinə yetirilmədi'],
  ];
  for (const [status, body, expected] of cases) {
    const res = response(); res.statusCode = status;
    errorResponseFormatter({ requestId: 'probe' }, res, () => {}); res.json(body);
    assert.equal(res.body.error.message, expected);
    assert.equal(res.body.requestId, 'probe');
    assert.ok(res.statusCode >= 400);
  }
  const res = response(); res.statusCode = 423;
  errorResponseFormatter({}, res, () => {});
  res.json({ error: { message: 'Bağlı', code: 'locked', details: [42, ...Array(510).fill('Qeyd')] } });
  assert.equal(res.body.error.details.length, 500);
  assert.equal(res.body.error.code, 'locked');
});

test('standalone and combined HTTP guards block override headers, forbidden and unknown verbs', () => {
  const req = (method, headers = {}) => ({ method, headers, ip: '127.0.0.1', path: '/students', socket: {} });
  for (const guard of [blockMethodOverride, httpMethodSecurity]) {
    for (const headers of [{ 'x-method': 'DELETE' }, { 'X-METHOD': 'DELETE' }]) {
      const res = response(); guard(req('POST', headers), res, () => assert.fail('override passed')); assert.equal(res.statusCode, 400);
    }
  }
  for (const guard of [blockDangerousMethods, httpMethodSecurity]) {
    const res = response(); guard(req('trace'), res, () => assert.fail('TRACE passed')); assert.equal(res.statusCode, 405);
  }
  const unsupported = response();
  httpMethodSecurity(req('BREW'), unsupported, () => assert.fail('unknown method passed'));
  assert.equal(unsupported.statusCode, 501);
  for (const guard of [blockMethodOverride, blockDangerousMethods, handle405]) {
    let calls = 0; guard(req('GET'), response(), () => calls++); assert.equal(calls, 1);
  }
});

test('route method guards expose Allow and let preflight pass without calling a protected handler', () => {
  for (const methods of [['get'], ['get', 'OPTIONS']]) {
    const guard = allowMethods(...methods);
    for (const method of ['GET', 'OPTIONS']) {
      let calls = 0; guard({ method }, response(), () => calls++); assert.equal(calls, 1);
    }
    const denied = response(); guard({ method: 'PUT' }, denied, () => assert.fail('PUT passed'));
    assert.equal(denied.statusCode, 405);
    assert.equal(denied.headers.Allow, 'GET, OPTIONS');
    assert.deepEqual(denied.body.allowedMethods, ['GET']);
  }
});

test('HEAD middleware suppresses JSON and text payloads and removes their old length', () => {
  for (const method of ['json', 'send']) {
    const res = response(); res.setHeader('Content-Length', 123); let calls = 0;
    handleHeadMethod({ method: 'HEAD' }, res, () => calls++);
    res[method]('secret');
    assert.equal(calls, 1); assert.equal(res.body, undefined); assert.equal(res.headers['Content-Length'], undefined);
  }
  const regular = response();
  handleHeadMethod({ method: 'GET' }, regular, () => {}); regular.json({ kept: true });
  assert.deepEqual(regular.body, { kept: true });
});
