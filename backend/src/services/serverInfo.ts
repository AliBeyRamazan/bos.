// GET /api/system/server-info: the server's own settings (its .env file, see DEPLOYMENT.md) as the
// technical panel shows them, so nobody has to open the server to see them: how long sessions last,
// where backups go, whether AI reports are configured. No password, key or address of a secret is
// ever in the answer. They are changed by the server's administrator and need a restart.
import { Request, Response } from 'express';
import { GEMINI_API_KEY, IDLE_MINUTES, JWT_EXPIRES_IN } from '../config/env.js';

const env = (name: string) => (typeof process !== 'undefined' ? String(process.env?.[name] || '').trim() : '');

export function getServerInfo(_req: Request, res: Response) {
  res.json({
    sessions: { tokenLifetime: JWT_EXPIRES_IN, idleMinutes: IDLE_MINUTES },
    backups: { configured: Boolean(env('BACKUP_DIR')), copy: Boolean(env('BACKUP_COPY_DIR')), keepDays: Number(env('BACKUP_KEEP_DAYS')) || 14, keepMonths: Number(env('BACKUP_KEEP_MONTHS')) || 12 },
    ai: { configured: Boolean(GEMINI_API_KEY) },
  });
}
