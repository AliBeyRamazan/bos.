import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { takeBackupNow } from '../../dist/services/backupStatus.js';
import { backupNow } from '../../dist/services/systemService.js';
import { promoteCourses } from '../../dist/services/promotion.js';
import { db, startApp, stopApp } from './helpers.mjs';

async function withCommand(run, body) {
  const oldDir = process.env.BACKUP_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-backup-command-'));
  process.env.BACKUP_DIR = dir;
  const original = childProcess.spawn;
  childProcess.spawn = (...args) => {
    assert.equal(args[0], process.execPath);
    assert.equal(args[1].at(-1), 'backup');
    const child = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; child.emit('close', null); return true; };
    queueMicrotask(() => run(child, dir));
    return child;
  };
  syncBuiltinESMExports();
  try { await body(); }
  finally {
    childProcess.spawn = original; syncBuiltinESMExports();
    if (oldDir === undefined) delete process.env.BACKUP_DIR; else process.env.BACKUP_DIR = oldDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('backup command reports a successful verified filename and localizes spawn errors', async (context) => {
  context.mock.method(console, 'error', () => {});
  await withCommand((child, dir) => {
    fs.writeFileSync(path.join(dir, 'last-backup.json'), JSON.stringify({ ok: true, file: 'isolated.dump' })); child.emit('close', 0);
  }, async () => assert.deepEqual(await takeBackupNow(), { ok: true, file: 'isolated.dump' }));
  await withCommand((child) => child.emit('error', new Error('ENOENT: could not be started')), async () => {
    const reply = await takeBackupNow(); assert.equal(reply.ok, false); assert.match(reply.error, /alətləri tapılmadı/);
  });
});

test('backup command uses the report failure or the bounded stderr diagnostic and never returns raw tool output', async (context) => {
  context.mock.method(console, 'error', () => {});
  for (const report of [true, false]) {
    await withCommand((child, dir) => {
      if (report) fs.writeFileSync(path.join(dir, 'last-backup.json'), JSON.stringify({ ok: false, error: 'password authentication failed' }));
      child.stderr.emit('data', 'x'.repeat(3000) + '\nENOSPC: no space left\n'); child.emit('close', 1);
    }, async () => {
      const reply = await takeBackupNow(); assert.equal(reply.ok, false);
      assert.match(reply.error, report ? /şifrəsi düzgün deyil/ : /boş yer yoxdur/);
      assert.ok(!reply.error.includes('password authentication failed'));
    });
  }
});

test('a stalled backup process is terminated at its deadline and returns an error', async (context) => {
  context.mock.method(console, 'error', () => {});
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let command;
  await withCommand((child) => { command = child; }, async () => {
    const result = takeBackupNow();
    await Promise.resolve();
    context.mock.timers.tick(15 * 60_000);
    assert.equal(command.killed, true);
    assert.equal((await result).ok, false);
  });
});

test('the technical backup endpoint reports a success or failure and promotion stops when its backup fails', async (context) => {
  context.mock.method(console, 'error', () => {}); await startApp();
  const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
  try {
    await withCommand((child, dir) => { fs.writeFileSync(path.join(dir, 'last-backup.json'), JSON.stringify({ ok: true, file: 'isolated.dump' })); child.emit('close', 0); }, async () => {
      const res = response(); await backupNow({}, res); assert.equal(res.statusCode, 200); assert.equal(res.body.file, 'isolated.dump');
    });
    await withCommand((child) => child.emit('error', new Error('spawn failed')), async () => {
      const res = response(); await backupNow({}, res); assert.equal(res.statusCode, 500);
      const year = new Date().getFullYear(); db().courseLifecycle.lastPromotionYear = year - 1; const before = structuredClone(db());
      const failed = response(); await promoteCourses({ teacher: { id: 'admin-1' }, body: { year, inspectors: { 'insp-2': 'follow', 'insp-3': 'stay' } } }, failed);
      assert.equal(failed.statusCode, 503); assert.deepEqual(db(), before);
    });
  } finally { await stopApp(); }
});
