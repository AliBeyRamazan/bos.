// The administrators' view of the nightly backup and the weekly restore check: what the backup tool
// left in BACKUP_DIR, told as problems when something is missing, failed or old.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import { call, login, startApp, stopApp } from './helpers.mjs';
import { backupErrorMessage, backupProblems } from '../../dist/services/backupStatus.js';

let dir;
beforeEach(async () => {
  await startApp();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jurnal-backups-'));
});
afterEach(() => {
  delete process.env.BACKUP_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
});
after(stopApp);

const hoursAgo = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
const write = (name, body) => fs.writeFileSync(path.join(dir, name), JSON.stringify(body));

test('a server without BACKUP_DIR is told that nightly backups are not set up', async () => {
  const token = await login('admin');
  const response = await call('/health/backup', { token });
  assert.equal(response.status, 200);
  assert.equal(response.json.configured, false);
  assert.match(response.json.problems[0].text, /qurulmayıb/);
});

test('a recent backup and restore check raise nothing; only administrators may ask', async () => {
  process.env.BACKUP_DIR = dir;
  const at = hoursAgo(5);
  write('last-backup.json', { ok: true, at, file: 'jurnal-2026-11-03_023000.dump' });
  write('last-restore-check.json', { ok: true, at: hoursAgo(50), file: 'jurnal-2026-11-01_023000.dump' });
  const response = await call('/health/backup', { token: await login('admin') });
  assert.deepEqual(response.json.problems, []);
  assert.equal(response.json.lastBackupAt, at);
  assert.equal((await call('/health/backup', { token: await login('inspektor2') })).status, 403);
  assert.equal((await call('/health/backup', { token: await login('raliyev') })).status, 403);
  assert.equal((await call('/health/backup')).status, 401);
});

test('a failed, an old and a missing report are each told', () => {
  // Every time from one moment, so "50 hours ago" is never 49 hours and a few seconds.
  const now = Date.now();
  const hoursAgo = (hours) => new Date(now - hours * 3600000).toISOString();
  const failed = backupProblems(dir, { ok: false, at: hoursAgo(2), error: 'password authentication failed', lastSuccess: { at: hoursAgo(50), file: 'x' } }, { ok: true, at: hoursAgo(24) }, now);
  assert.ok(failed.some((problem) => /PostgreSQL hesabının adı və ya şifrəsi düzgün deyil/.test(problem.text)));
  assert.ok(failed.every((problem) => !problem.text.includes('password authentication failed')));
  assert.ok(failed.some((problem) => /50 saat əvvəl/.test(problem.text)), 'and how old the last good one is');
  const old = backupProblems(dir, { ok: true, at: hoursAgo(10) }, { ok: true, at: hoursAgo(24 * 12) }, now);
  assert.deepEqual(old.map((problem) => problem.level), ['warning']);
  assert.match(old[0].text, /12 gün əvvəl/);
  const none = backupProblems(dir, null, null, now);
  assert.deepEqual(none.map((problem) => problem.level), ['danger', 'warning']);
});

test('backup diagnostics shown in the panel are Azerbaijani and contain no raw tool output', () => {
  assert.match(backupErrorMessage('ENOSPC: no space left on device'), /boş yer yoxdur/);
  assert.match(backupErrorMessage('pg_dump could not be started (ENOENT)'), /alətləri tapılmadı/);
  assert.match(backupErrorMessage('EACCES: permission denied'), /giriş icazəsi yoxdur/);
  assert.match(backupErrorMessage('ECONNREFUSED'), /əlaqə qurulmadı/);
  assert.match(backupErrorMessage('Unrecognised native failure'), /texniki jurnalındadır/);
});

test('operations failures and a stopped monitor reach the administrators panel', async () => {
  process.env.BACKUP_DIR = dir;
  write('last-backup.json', { ok: true, at: hoursAgo(1) });
  write('last-restore-check.json', { ok: true, at: hoursAgo(1) });
  write('operations.json', { ok: false, at: hoursAgo(0), problems: ['Tətbiq serveri cavab vermir.'] });
  const token = await login('admin');
  assert.ok((await call('/health/backup', { token })).json.problems.some((problem) => /serveri cavab vermir/.test(problem.text)));
  write('operations.json', { ok: true, at: hoursAgo(1), problems: [] });
  assert.ok((await call('/health/backup', { token })).json.problems.some((problem) => /monitorinqi/.test(problem.text)));
});
