// Live server verification script against a free PostgreSQL database (Neon / Supabase / Aiven / Docker).
// Usage: npm run db:verify:free --prefix backend
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { closeDatabase, initializeDatabase, updateDatabase } from '../dist/database/init.js';
import { closePool, getConnection, isTransactionPoolerUrl } from '../dist/database/postgres.js';
import { DATABASE_URL } from '../dist/config/env.js';
import { createApp } from '../dist/app.js';

const VERIFY_PASSWORD = 'VerifyFreeDb#2026!';
const REQUIRED_TABLES = ['app_state', 'journal_records', 'auth_sessions', 'api_request_logs', 'security_audit_logs'];

function assertPostgresUrl() {
  if (!DATABASE_URL || !/^postgres(ql)?:\/\//i.test(DATABASE_URL.trim())) {
    console.error(
      'Missing or invalid DATABASE_URL in .env.\n' +
      'For Neon: Connect -> uncheck "Connection pooling" -> paste postgresql://... into .env as DATABASE_URL=...'
    );
    process.exit(1);
  }
  if (isTransactionPoolerUrl(DATABASE_URL)) {
    console.warn('[verify-free-db] Warning: transaction-pooled URL detected (-pooler / port 6543). Use a Direct or Session URI for advisory locks.');
  }
}

async function seedVerificationUsers() {
  const hash = await bcrypt.hash(VERIFY_PASSWORD, 6);
  const now = new Date().toISOString();
  const base = (id, username, name, surname, title, extra) => ({
    id, username, password: hash, name, surname, title, kafedra: 'General',
    isAdmin: false, isInspector: false, assignedCourses: [], authVersion: 1, createdAt: now, updatedAt: now, ...extra,
  });
  await updateDatabase((db) => {
    db.teachers['verify-sysadmin'] = base('verify-sysadmin', 'VER0001', 'Texniki', 'Admin', 'Administrator', { isAdmin: true, systemAdmin: true });
    db.teachers['verify-admin'] = base('verify-admin', 'VER0002', 'Plain', 'Admin', 'Rəis müavini', { isAdmin: true, systemAdmin: false });
    db.teachers['verify-inspector'] = base('verify-inspector', 'VER0003', 'Kurs', 'İnspektoru', 'İnspektor', { isInspector: true, assignedCourses: [{ course: 2, team: 0 }] });
    db.teachers['verify-teacher'] = base('verify-teacher', 'VER0004', 'Sınaq', 'Müəllim', 'Müəllim', {});
  });
}

async function api(baseUrl, route, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}/api${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}

async function main() {
  assertPostgresUrl();
  console.log('[verify-free-db] Connecting to PostgreSQL and initializing unified schema...');
  await initializeDatabase();
  await seedVerificationUsers();

  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const health = await api(baseUrl, '/health');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-data-category'), 'PUBLIC_META');

    const v1Health = await api(baseUrl, '/v1/health');
    assert.equal(v1Health.status, 200);
    assert.equal(v1Health.json.database.status, 'connected');

    const roles = [['VER0001', 'RT_SYSADMIN'], ['VER0002', 'RT_ADMIN'], ['VER0003', 'RT_INSPECTOR'], ['VER0004', 'RT_TEACHER']];
    const tokens = {};
    for (const [username, expectedRole] of roles) {
      const res = await api(baseUrl, '/auth/login', { method: 'POST', body: { userNumber: username, password: VERIFY_PASSWORD } });
      assert.equal(res.status, 200, `login failed for ${username}: ${res.text}`);
      assert.ok(res.json.token.startsWith('ejt.v1.'));
      assert.equal(res.json.teacher.roleTokenId, expectedRole);
      tokens[expectedRole] = res.json;
    }

    const dbHealth = await api(baseUrl, '/health/db', { token: tokens.RT_SYSADMIN.token });
    assert.equal(dbHealth.status, 200, dbHealth.text);
    for (const table of REQUIRED_TABLES) {
      assert.ok(dbHealth.json.foundTables.includes(table), `missing unified table: ${table}`);
    }

    const rotated = await api(baseUrl, '/auth/session/rotate', { method: 'POST', token: tokens.RT_TEACHER.token });
    assert.equal(rotated.status, 200, rotated.text);
    assert.equal((await api(baseUrl, '/auth/profile', { token: tokens.RT_TEACHER.token })).status, 401);
    assert.equal((await api(baseUrl, '/auth/profile', { token: rotated.json.token })).status, 200);

    // Trigger a 403 access_denied event to verify security_audit_logs in real PostgreSQL
    assert.equal((await api(baseUrl, '/v1/categories/accounts', { token: rotated.json.token })).status, 403);

    await new Promise((resolve) => setTimeout(resolve, 400));

    const conn = await getConnection();
    try {
      const sessionCheck = await conn.query(
        `SELECT token_id, role_token_id, revoked_reason FROM auth_sessions WHERE token_id = $1`,
        [tokens.RT_TEACHER.session.tokenId]
      );
      assert.equal(sessionCheck.rows.length, 1);
      assert.equal(sessionCheck.rows[0].revoked_reason, 'rotated');

      const logCheck = await conn.query(`SELECT COUNT(*)::int AS count FROM api_request_logs`);
      assert.ok(logCheck.rows[0].count >= 6);

      const secAuditCheck = await conn.query(
        `SELECT COUNT(*)::int AS count FROM security_audit_logs WHERE event_type = 'access_denied'`
      );
      assert.ok(secAuditCheck.rows[0].count >= 1, '403 access_denied persisted in security_audit_logs');
      console.log(
        `[verify-free-db] SUCCESS — PostgreSQL ${dbHealth.json.version} (${dbHealth.json.database}), ` +
        `${REQUIRED_TABLES.length} unified tables verified, /api/v1/health=connected, 4 Role Token IDs + token rotation verified, ` +
        `${logCheck.rows[0].count} API request logs and ${secAuditCheck.rows[0].count} security_audit_logs (access_denied) persisted.`
      );
    } finally {
      conn.release();
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await closeDatabase();
    await closePool();
  }
}

main().catch(async (error) => {
  console.error('[verify-free-db] FAILED:', error);
  await closeDatabase().catch(() => undefined);
  await closePool().catch(() => undefined);
  process.exit(1);
});
