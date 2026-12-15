// One operations process: scheduled copies, restore drills and local health alerts. No Docker
// socket or superuser database credentials. Failure/recovery events stay on the protected disk.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { scheduledBackupDue, scheduledRestoreDue } from './operations-schedule.mjs';

const dir = process.env.BACKUP_DIR || '/backups';
const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { return null; } };
const age = (entry) => Date.now() - Date.parse((entry?.ok ? entry.at : entry?.lastSuccess?.at) || '');
const elapsed = (entry, limit) => !Number.isFinite(age(entry)) || age(entry) > limit;
const write = (name, value) => {
  const file = path.join(dir, name);
  const partial = `${file}.${randomUUID()}.partial`;
  fs.writeFileSync(partial, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(partial, file);
};
const statusFile = 'operations.json';
if (process.argv.includes('--health')) {
  const status = read(statusFile);
  process.exit(status && Date.now() - Date.parse(status.at) < 5 * 60_000 && status.ok ? 0 : 1);
}

async function monitor() {
  const problems = [];
  const checks = {};
  try {
    const response = await fetch(process.env.OPS_API_URL || 'http://app:5000/api/health', { signal: AbortSignal.timeout(5000) });
    checks.api = response.ok && (await response.json()).status === 'ok';
  } catch { checks.api = false; }
  if (!checks.api) problems.push('Tətbiq serveri cavab vermir.');
  const client = new pg.Client({ connectionTimeoutMillis: 5000, query_timeout: 5000 });
  try { await client.connect(); await client.query('SELECT 1'); checks.database = true; }
  catch { checks.database = false; problems.push('Verilənlər bazası cavab vermir.'); }
  finally { await client.end().catch(() => undefined); }
  checks.disk = true;
  for (const location of [dir, process.env.BACKUP_COPY_DIR].filter(Boolean)) {
    try {
      const stat = fs.statfsSync(location);
      if (stat.bavail * stat.bsize < Number(process.env.OPS_MIN_FREE_BYTES || 1073741824)) checks.disk = false;
    } catch { checks.disk = false; }
  }
  if (!checks.disk) problems.push('Ehtiyat nüsxə diskinə giriş yoxdur və ya boş yer azdır.');
  const backup = read('last-backup.json');
  const restore = read('last-restore-check.json');
  checks.backup = Boolean(backup?.ok) && !elapsed(backup, 36 * 3600_000);
  checks.restore = Boolean(restore?.ok) && !elapsed(restore, 9 * 86400_000);
  if (!checks.backup) problems.push('Gündəlik ehtiyat nüsxə alınmayıb və ya köhnəlib.');
  if (!checks.restore) problems.push('Ehtiyat nüsxədən bərpa yoxlanılmayıb və ya yoxlama köhnəlib.');
  const previous = read(statusFile);
  const status = { at: new Date().toISOString(), ok: !problems.length, checks, problems };
  write(statusFile, status);
  if (JSON.stringify(previous?.problems) !== JSON.stringify(problems)) {
    const event = { at: status.at, kind: status.ok ? 'recovered' : 'alert', problems };
    const events = path.join(dir, 'operations-events.jsonl');
    if (fs.existsSync(events) && fs.statSync(events).size > 5 * 1024 * 1024) fs.renameSync(events, `${events}.1`);
    fs.appendFileSync(events, `${JSON.stringify(event)}\n`, { mode: 0o600 });
    console.log(JSON.stringify(event));
  }
  return status;
}

async function job(command) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/database-backup.mjs', command], { env: process.env, stdio: 'inherit' });
    const timeout = setTimeout(() => child.kill('SIGTERM'), 15 * 60_000);
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(`${command} failed`));
    });
  });
}

const args = process.argv.slice(2);
if (args.includes('--backup') || args.includes('--verify')) {
  try { await job(args.includes('--backup') ? 'backup' : 'verify'); }
  finally { await monitor(); }
} else if (args.includes('--once')) {
  const status = await monitor();
  console.log(JSON.stringify(status));
  process.exitCode = status.ok ? 0 : 1;
} else {
  let stop = false;
  let wake;
  let lastBackupAttempt = 0;
  let lastVerifyAttempt = 0;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop = true; wake?.(); });
  while (!stop) {
    try {
      const now = Date.now();
      // A missed run is caught up after a restart. Backups are at least daily, restore drills weekly.
      if (scheduledBackupDue(read('last-backup.json'), now) && now - lastBackupAttempt > 3600_000) {
        lastBackupAttempt = now;
        try { await job('backup'); } catch { /* job wrote its detailed failure status */ }
      }
      if (read('last-backup.json')?.ok && scheduledRestoreDue(read('last-restore-check.json'), now) && now - lastVerifyAttempt > 3600_000) {
        lastVerifyAttempt = now;
        try { await job('verify'); } catch { /* job wrote its detailed failure status */ }
      }
      await monitor();
    } catch (error) { console.error('Operations check failed:', error.message); }
    if (!stop) await new Promise((resolve) => { wake = resolve; const timer = setTimeout(resolve, 60_000); wake = () => { clearTimeout(timer); resolve(); }; });
  }
}
