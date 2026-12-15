import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

const { parseScheduleUpload } = await import('../../dist/services/scheduleUpload.js');
const { FAILED_LOGIN_LIMIT, trimFailedLogins } = await import('../../dist/services/auditLog.js');
const { sanitizeClientContext } = await import('../../dist/services/monitoring.js');

beforeEach(async () => {
  await startApp();
});

after(stopApp);

// A one-file zip whose directory understates how large the file becomes once inflated.
function lyingZip(content, declaredSize) {
  const name = Buffer.from('word/document.xml');
  const data = deflateRawSync(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(declaredSize, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(declaredSize, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const directoryOffset = local.length + name.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(directoryOffset, 16);
  return new Uint8Array(Buffer.concat([local, name, data, central, name, end]));
}

test('a DOCX that understates its size is refused before it is unpacked', async () => {
  const bomb = lyingZip(Buffer.alloc(80 * 1024 * 1024), 100);
  assert.ok(bomb.byteLength < 200 * 1024, 'the bomb itself is small');
  const result = await parseScheduleUpload(bomb, 'cedvel.docx', 1);
  assert.ok(result.error, 'refused');
  assert.equal(result.rows.length, 0);

  // A real schedule still goes through the same check.
  const valid = readFileSync(new URL('../integration/fixtures/schedule-valid.docx', import.meta.url));
  const parsed = await parseScheduleUpload(new Uint8Array(valid), 'cedvel.docx', 1);
  assert.equal(parsed.error, null, parsed.error);
  assert.ok(parsed.rows.length > 0);
});

test('failed logins keep to their share of the audit log and never push out real changes', async () => {
  const change = { path: '/api/grades', status: 201, action: 'Qiymət yazdı' };
  const failed = (index) => ({ path: '/api/auth/login', status: 401, action: `fail ${index}` });
  const log = [change];
  for (let index = 0; index < FAILED_LOGIN_LIMIT + 50; index += 1) log.push(failed(index));
  trimFailedLogins(log);
  assert.equal(log.filter((entry) => entry.status === 401).length, FAILED_LOGIN_LIMIT);
  assert.equal(log[0], change);
  assert.equal(log[1].action, 'fail 50', 'the oldest failures go first');

  // Through the API: a failed login is still recorded.
  await call('/auth/login', { method: 'POST', body: { userNumber: 'admin', password: 'Sehv123!' } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok((db().auditLog || []).some((entry) => entry.status === 401));
});

test('browser error reports are reduced to a few short plain values', async () => {
  const context = { source: 'x'.repeat(5000), line: 10, nested: { deep: true }, list: [1, 2], flag: true };
  for (let index = 0; index < 30; index += 1) context[`k${index}`] = index;
  const clean = sanitizeClientContext(context);
  assert.equal(clean.source.length, 300);
  assert.equal(clean.line, 10);
  assert.equal(clean.flag, true);
  assert.ok(!('nested' in clean) && !('list' in clean));
  assert.ok(Object.keys(clean).length <= 10);

  const big = await call('/monitoring/client', { method: 'POST', body: { level: 'error', message: 'x', context: { blob: 'y'.repeat(20000) } } });
  assert.equal(big.status, 413);
  const ok = await call('/monitoring/client', { method: 'POST', body: { level: 'error', message: 'Unhandled error', context: { line: 1 } } });
  assert.equal(ok.status, 202, ok.text);
});

test('the API answers its own page and listed origins, and refuses others', async () => {
  const dev = await call('/health', { headers: { Origin: 'http://localhost:5174' } });
  assert.equal(dev.status, 200);
  assert.equal(dev.headers.get('access-control-allow-origin'), 'http://localhost:5174');
  const foreign = await call('/health', { headers: { Origin: 'https://evil.example' } });
  assert.notEqual(foreign.status, 200);
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  // Behind the proxy the page's host arrives as X-Forwarded-Host: same origin, allowed.
  const proxied = await call('/health', { headers: { Origin: 'http://172.16.8.39', 'X-Forwarded-Host': '172.16.8.39' } });
  assert.equal(proxied.status, 200);
  assert.equal(proxied.headers.get('access-control-allow-origin'), 'http://172.16.8.39');
});

test('API responses forbid framing and loading anything', async () => {
  const response = await call('/health');
  const policy = response.headers.get('content-security-policy') || '';
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
});

import { sessionStore } from '../../dist/security/sessionStore.js';

test('a token lives eight hours at most by default and keeps claims encrypted', async () => {
  const token = await login('admin');
  assert.throws(() => JSON.parse(Buffer.from(token.split('.')[2], 'base64url').toString('utf8')));
  const payload = sessionStore.inspect(token);
  assert.equal(payload.exp - payload.iat, 8 * 60 * 60);
});
