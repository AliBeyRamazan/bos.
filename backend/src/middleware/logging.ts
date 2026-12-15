import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';

const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'authorization',
  'auth',
  'refreshToken',
  'email',
  'username',
  'name',
  'surname',
  'studentNumber',
  'phone',
  'teacher',
]);

const AUDIT_METHODS = new Set(['POST', 'PUT', 'DELETE']);
const SECRET_KEY = /password|token|authorization|secret|api.?key|image|photo|base64/i;

// Log the resource path only: query strings contain searches, which do not belong in access or
// error logs.
export function safeLogPath(url: string) {
  return String(url || '').split(/[?#]/)[0].slice(0, 300);
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > 2) {
    return '[truncated]';
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};

    Object.keys(record).forEach((key) => {
      if (SENSITIVE_KEYS.has(key) || SECRET_KEY.test(key)) {
        result[key] = '[redacted]';
        return;
      }
      result[key] = sanitizeValue(record[key], depth + 1);
    });

    return result;
  }

  if (typeof value === 'string' && value.length > 500) {
    return `${value.slice(0, 500)}...[truncated]`;
  }

  return value;
}

function sanitizePayload(payload: unknown): unknown {
  return sanitizeValue(payload, 0);
}

function formatBase(req: Request, res: Response, durationMs?: number) {
  return {
    requestId: req.requestId,
    method: req.method,
    path: safeLogPath(req.originalUrl || req.url),
    status: res.statusCode,
    durationMs,
    user: undefined,
  };
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction) {
  const supplied = req.headers['x-request-id'];
  req.requestId = typeof supplied === 'string' && /^[A-Za-z0-9._:-]{1,80}$/.test(supplied) ? supplied : randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
}

export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();

  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const base = formatBase(req, res, durationMs);
    console.info('[request]', base);
  });

  next();
}

export function auditLogger(req: Request, res: Response, next: NextFunction) {
  if (!AUDIT_METHODS.has(req.method.toUpperCase())) {
    return next();
  }

  const payload = sanitizePayload(req.body);

  res.on('finish', () => {
    const base = formatBase(req, res);
    console.info('[audit]', { ...base, body: payload });
  });

  next();
}

// What the user is told. Library errors (body-parser, multer, CORS) carry English technical texts,
// so they are replaced by Azerbaijani ones; the original text is still logged.
function userFacingErrorMessage(err: any, status: number) {
  const code = String(err?.code || '');
  if (err?.type === 'entity.too.large' || code === 'LIMIT_FILE_SIZE') {
    return 'Göndərilən məlumatın həcmi icazə verilən həddi aşır';
  }
  if (err?.type === 'entity.parse.failed') return 'Sorğunun məzmunu düzgün formatda deyil';
  if (code.startsWith('LIMIT_')) return 'Yüklənən fayl tələblərə uyğun deyil';
  if (status >= 500) return 'Serverdə gözlənilməz xəta baş verdi';
  return 'Sorğu yerinə yetirilmədi';
}

// Express recognises an error handler by its four parameters, so `_next` stays.
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  const status = err?.status || 500;
  // A JSON parse error quotes the start of the body, which for a login is the password: only the
  // kind of error and the body length are logged then.
  const message = err?.type === 'entity.parse.failed'
    ? `entity.parse.failed (body length ${Number(err?.body?.length || err?.length || 0)})`
    : err?.message || 'Internal server error';

  console.error('[error]', {
    requestId: req.requestId,
    method: req.method,
    path: safeLogPath(req.originalUrl || req.url),
    status,
    message,
  });

  res.status(status).json({
    error: userFacingErrorMessage(err, status),
    requestId: req.requestId,
  });
}
