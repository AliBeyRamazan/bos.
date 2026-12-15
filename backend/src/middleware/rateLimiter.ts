import { safeLogPath } from './logging.js';
import rateLimit from 'express-rate-limit';
import { API_RATE_LIMIT_MAX } from '../config/env.js';
import { recordSuspicious } from '../utils/suspicious.js';

// Failed sign-in attempts per client address. Each route has its own counter, so failures on one
// do not lock the address out of another. Successful requests and server-side failures (5xx) are
// not counted.
function failedAttemptLimiter(max: number, windowMinutes: number) {
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode < 400 || res.statusCode >= 500,
    handler: (req, res) => {
      console.warn(`RATE LIMIT: IP ${req.ip} bloklandi - cox sayda ugursuz cehd`);
      recordSuspicious('rate_limit', {
        ip: req.ip || req.socket.remoteAddress,
        path: safeLogPath(req.originalUrl || req.url),
        method: req.method,
      });
      res.status(429).json({
        error: 'Çox sayda uğursuz cəhd. Bir neçə dəqiqədən sonra yenidən cəhd edin.',
        retryAfter: `${windowMinutes} dəqiqə`,
      });
    },
  });
}

export const loginLimiter = failedAttemptLimiter(50, 10);
export const sessionRotateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number.isFinite(API_RATE_LIMIT_MAX) && API_RATE_LIMIT_MAX > 0 ? Math.max(60, Math.min(API_RATE_LIMIT_MAX, 120)) : 60,
  message: {
    error: 'Çox sayda sessiya yeniləmə sorğusu göndərildi. Bir qədər gözləyin.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// General API rate limiter (allows parallel frontend screen requests).
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number.isFinite(API_RATE_LIMIT_MAX) && API_RATE_LIMIT_MAX > 0 ? API_RATE_LIMIT_MAX : 600,
  message: {
    error: 'Çox sayda sorğu göndərildi. Zəhmət olmasa, bir qədər gözləyin.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});
