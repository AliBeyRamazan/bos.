// What the nightly backup and the weekly restore check (scripts/database-backup.mjs) last reported,
// for the administrators' home page: a backup that stopped is seen the next morning, not after a loss.
import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

// A nightly backup older than this, or a restore check older than this, is reported.
const BACKUP_STALE_HOURS = 36;
const CHECK_STALE_DAYS = 9;

type Report = { ok?: boolean; at?: string; file?: string; error?: string; lastSuccess?: { at?: string; file?: string } | null };
export type BackupProblem = { level: 'danger' | 'warning'; text: string };

function read(dir: string, name: string): Report | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  } catch {
    return null;
  }
}

const hoursSince = (at: string | undefined, now: number) => (at ? (now - new Date(at).getTime()) / 3600000 : Infinity);
const lastGood = (report: Report | null) => (report?.ok ? report.at : report?.lastSuccess?.at) || null;

// pg_dump and the OS report English diagnostics. Keep those in the server log, while the panel
// gives the administrator a useful Azerbaijani explanation.
export function backupErrorMessage(value: unknown) {
  const message = String(value || '');
  if (/password authentication failed|authentication failed/i.test(message)) return 'PostgreSQL hesabının adı və ya şifrəsi düzgün deyil';
  if (/ENOSPC|no space left|disk.*full/i.test(message)) return 'Ehtiyat nüsxə diskində boş yer yoxdur';
  if (/EACCES|EPERM|permission denied/i.test(message)) return 'Ehtiyat nüsxə qovluğuna giriş icazəsi yoxdur';
  if (/could not be started|ENOENT/i.test(message)) return 'PostgreSQL ehtiyat nüsxə alətləri tapılmadı. Alətlərin yolunu yoxlayın';
  if (/BACKUP_DIR is not set/i.test(message)) return 'Ehtiyat nüsxə qovluğu təyin edilməyib';
  if (/ECONNREFUSED|ECONNRESET|timeout|could not connect/i.test(message)) return 'PostgreSQL ilə əlaqə qurulmadı. Bağlantı parametrlərini yoxlayın';
  if (/SHA-?256|checksum/i.test(message)) return 'Ehtiyat nüsxənin yoxlama cəmi uyğun gəlmir';
  return 'Ətraflı məlumat serverin texniki jurnalındadır';
}

export function backupProblems(dir: string, backup: Report | null, check: Report | null, now = Date.now()): BackupProblem[] {
  if (!dir) return [{ level: 'danger', text: 'Gecəlik ehtiyat nüsxə qurulmayıb: serverdə BACKUP_DIR təyin edilməyib.' }];
  const problems: BackupProblem[] = [];
  if (!backup) problems.push({ level: 'danger', text: 'Hələ heç bir ehtiyat nüsxə alınmayıb.' });
  else if (!backup.ok) problems.push({ level: 'danger', text: `Son ehtiyat nüsxə alınmadı: ${backupErrorMessage(backup.error)}` });
  const good = lastGood(backup);
  if (backup && good && hoursSince(good, now) > BACKUP_STALE_HOURS) {
    problems.push({ level: 'danger', text: `Son uğurlu ehtiyat nüsxə ${Math.floor(hoursSince(good, now))} saat əvvəl alınıb.` });
  }
  if (!check) problems.push({ level: 'warning', text: 'Ehtiyat nüsxədən bərpa hələ yoxlanılmayıb.' });
  else if (!check.ok) problems.push({ level: 'danger', text: `Bərpa yoxlaması alınmadı: ${backupErrorMessage(check.error)}` });
  const checked = lastGood(check);
  if (check && checked && hoursSince(checked, now) > CHECK_STALE_DAYS * 24) {
    problems.push({ level: 'warning', text: `Bərpa sonuncu dəfə ${Math.floor(hoursSince(checked, now) / 24)} gün əvvəl yoxlanılıb.` });
  }
  return problems;
}

export function getBackupStatus(_req: Request, res: Response) {
  const dir = process.env.BACKUP_DIR || '';
  const backup = dir ? read(dir, 'last-backup.json') : null;
  const check = dir ? read(dir, 'last-restore-check.json') : null;
  const operations = dir ? read(dir, 'operations.json') as (Report & { problems?: string[] }) | null : null;
  const operationProblems: BackupProblem[] = !operations ? [] : hoursSince(operations.at, Date.now()) > 5 / 60
    ? [{ level: 'danger', text: 'Server monitorinqi beş dəqiqədən çoxdur yenilənmir.' }]
    : (operations.problems || []).filter((text) => typeof text === 'string').map((text) => ({ level: 'danger', text }));
  res.json({
    configured: Boolean(dir),
    lastBackupAt: lastGood(backup),
    lastRestoreCheckAt: lastGood(check),
    problems: [...backupProblems(dir, backup, check), ...operationProblems],
  });
}

const BACKUP_NOW_TIMEOUT_MS = 15 * 60_000;

/**
 * A backup at once, by the nightly script (before the courses move up). null where the server makes
 * no backups (BACKUP_DIR not set): nothing is waited for there.
 */
export function takeBackupNow(): Promise<{ ok: boolean; file?: string; error?: string } | null> {
  const dir = process.env.BACKUP_DIR || '';
  if (!dir) return Promise.resolve(null);
  const script = fileURLToPath(new URL('../../scripts/database-backup.mjs', import.meta.url));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, 'backup'], { env: process.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let errors = '';
    child.stderr?.on('data', (chunk) => {
      errors = (errors + String(chunk)).slice(-2000);
    });
    const timer = setTimeout(() => child.kill(), BACKUP_NOW_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      console.error('[backup] start failed:', error.message);
      resolve({ ok: false, error: backupErrorMessage(error.message) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const report = read(dir, 'last-backup.json');
      if (code === 0 && report?.ok) resolve({ ok: true, file: report.file });
      else {
        const diagnostic = report?.error || errors.trim().split('\n').pop() || `kod ${code}`;
        console.error('[backup] failed:', diagnostic);
        resolve({ ok: false, error: backupErrorMessage(diagnostic) });
      }
    });
  });
}
