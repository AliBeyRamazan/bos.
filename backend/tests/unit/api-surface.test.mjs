// Discover every registered route: adding a new endpoint automatically adds an authentication
// check. Public endpoints are a deliberate allowlist, rather than silently skipped prefixes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { createApp } from '../../dist/app.js';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

const PUBLIC = new Set([
  'GET /', 'GET /api/health', 'GET /api/v1/health', 'GET /api/settings',
  'POST /api/auth/login',
  'POST /api/monitoring/client',
  'GET /api/v1/categories/public-meta',
  'POST /api/v1/categories/auth-sessions/login',
]);

function routesOf(stack, prefix = '') {
  const routes = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const path of [layer.route.path].flat()) {
        assert.equal(typeof path, 'string', 'review non-string route patterns explicitly');
        for (const method of Object.keys(layer.route.methods)) {
          routes.push({ method: method.toUpperCase(), path: prefix + path });
          if (method === 'get') routes.push({ method: 'HEAD', path: prefix + path });
        }
      }
    } else if (layer.handle?.stack) {
      const source = layer.regexp.source;
      const suffix = '\\/?(?=\\/|$)';
      assert.ok(source.startsWith('^') && source.endsWith(suffix), `Unsupported router mount: ${source}`);
      const mount = source.slice(1, -suffix.length).replaceAll('\\/', '/');
      assert.match(mount, /^\/[\w/-]+$/);
      routes.push(...routesOf(layer.handle.stack, prefix + mount));
    }
  }
  return routes;
}

const registered = routesOf(createApp()._router.stack).map((route) => ({
  ...route, path: route.path.replace(/\/$/, '') || '/',
}));
const publicRoute = (route) => PUBLIC.has(`${route.method === 'HEAD' ? 'GET' : route.method} ${route.path}`);
const protectedRoutes = registered.filter((route) => !publicRoute(route));
const resolvePath = (path) => path.replace(/:([a-zA-Z]\w*)/g, (_whole, field) => ({
  course: '2', team: '1', studentId: '1', type: 'student',
}[field] || 'aaaaaaaa-0000-4000-8000-000000000001')).replace(/^\/api/, '');
const core = () => {
  // A rejection may append its audit entry. Every other persisted field, including requests,
  // archives, AI snapshots, reference data and settings, must stay unchanged.
  const { auditLog: _auditLog, ...state } = db();
  return structuredClone(state);
};

beforeEach(async () => { await startApp(); });
after(stopApp);

test('the authentication matrix enumerates all routes and every public exception exists', () => {
  assert.ok(protectedRoutes.length > 100, 'a broken discovery must not silently reduce the check');
  for (const entry of PUBLIC) assert.ok(registered.some((route) => `${route.method} ${route.path}` === entry), entry);
  assert.equal(new Set(registered.map((route) => `${route.method} ${route.path}`)).size, registered.length, 'duplicate routes need review');
  if (process.env.TEST_ARTIFACT_DIR) {
    fs.writeFileSync(path.join(process.env.TEST_ARTIFACT_DIR, 'api-surface.json'), JSON.stringify({ publicExceptions: [...PUBLIC], registered, protectedMethodCases: protectedRoutes.length, administrationMethodCases: protectedRoutes.filter((route) => /^\/api\/(admin|system)(\/|$)/.test(route.path)).length }, null, 2) + '\n');
  }
});

for (const token of [undefined, 'not-a-signed-token']) {
  test(`every protected endpoint refuses ${token ? 'a forged token' : 'an anonymous request'} before changing data`, async (context) => {
    const before = core();
    for (const route of protectedRoutes) {
      await context.test(`${route.method} ${route.path}`, async () => {
        const response = await call(resolvePath(route.path), { method: route.method, token, ...(['POST', 'PUT'].includes(route.method) ? { body: {} } : {}) });
        assert.equal(response.status, 401, `${route.method} ${route.path}: ${response.text}`);
        if (route.method !== 'HEAD') assert.match(response.headers.get('content-type'), /application\/json/);
      });
    }
    assert.deepEqual(core(), before, 'rejected requests must not change persisted application data');
  });
}

for (const username of ['raliyev', 'inspektor2']) {
  test(`all administration and technical endpoints refuse the ${username === 'raliyev' ? 'teacher' : 'inspector'} role`, async (context) => {
    const before = core();
    const restricted = protectedRoutes.filter((route) => /^\/api\/(admin|system)(\/|$)/.test(route.path));
    assert.ok(restricted.length > 30);
    for (const route of restricted) {
      await context.test(`${route.method} ${route.path}`, async () => {
        const token = await login(username);
        const response = await call(resolvePath(route.path), { method: route.method, token, ...(['POST', 'PUT'].includes(route.method) ? { body: {} } : {}) });
        assert.equal(response.status, 403, `${route.method} ${route.path}: ${response.text}`);
      });
    }
    assert.deepEqual(core(), before);
  });
}
