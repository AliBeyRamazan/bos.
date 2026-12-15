import { Request, Response } from 'express';
import { getMetricsSnapshot } from '../utils/metrics.js';
import { getSuspiciousSnapshot } from '../utils/suspicious.js';

const ALLOWED_LEVELS = new Set(['info', 'warn', 'error']);

export function getMetrics(req: Request, res: Response) {
  try {
    res.json({
      metrics: getMetricsSnapshot(),
      suspicious: getSuspiciousSnapshot(),
    });
  } catch (error) {
    console.error('Get metrics error:', error);
    res.status(500).json({ error: 'Monitorinq məlumatları yüklənərkən xəta baş verdi' });
  }
}

const CONTEXT_KEYS = 10;
const CONTEXT_TEXT = 300;

// The endpoint takes reports from the login screen too, so the context is reduced to a few short
// plain values before it reaches the log.
export function sanitizeClientContext(context: unknown) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return undefined;
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(context as Record<string, unknown>).slice(0, CONTEXT_KEYS)) {
    const safeKey = key.slice(0, 40);
    if (value === null) result[safeKey] = null;
    else if (typeof value === 'boolean') result[safeKey] = value;
    else if (typeof value === 'number') result[safeKey] = Number.isFinite(value) ? value : null;
    else if (typeof value === 'string') result[safeKey] = value.slice(0, CONTEXT_TEXT);
  }
  return Object.keys(result).length ? result : undefined;
}

export function logClientEvent(req: Request, res: Response) {
  try {
    const { level, message, context } = req.body || {};

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Mesaj tələb olunur' });
    }

    const normalizedLevel = typeof level === 'string' ? level.toLowerCase() : 'info';
    const finalLevel = ALLOWED_LEVELS.has(normalizedLevel) ? normalizedLevel : 'info';

    const payload = {
      requestId: req.requestId,
      level: finalLevel,
      message,
      context: sanitizeClientContext(context),
      user: req.teacher?.id ? { id: req.teacher.id } : undefined,
      ip: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
    };

    if (finalLevel === 'error') {
      console.error('[client]', payload);
    } else if (finalLevel === 'warn') {
      console.warn('[client]', payload);
    } else {
      console.info('[client]', payload);
    }

    res.status(202).json({ ok: true });
  } catch (error) {
    console.error('Log client event error:', error);
    res.status(500).json({ error: 'Klient jurnalı yazılarkən xəta baş verdi' });
  }
}
