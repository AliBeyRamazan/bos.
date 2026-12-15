import { safeLogPath } from './logging.js';
import { Request, Response, NextFunction } from 'express';
import { recordSuspicious } from '../utils/suspicious.js';

const BURST_WINDOW_MS = 60 * 1000;
const BURST_THRESHOLD = 120;
const ADMIN_ABUSE_WINDOW_MS = 60 * 1000;
const ADMIN_ABUSE_THRESHOLD = 10;

type TimestampBucket = {
  timestamps: number[];
  lastTriggeredAt?: number;
};

const ipBuckets = new Map<string, TimestampBucket>();
const adminBuckets = new Map<string, TimestampBucket>();

function cleanupBucket(bucket: TimestampBucket, windowMs: number) {
  const cutoff = Date.now() - windowMs;
  bucket.timestamps = bucket.timestamps.filter((ts) => ts >= cutoff);
}

function trackBucket(key: string, bucketMap: Map<string, TimestampBucket>, windowMs: number) {
  const bucket = bucketMap.get(key) || { timestamps: [] };
  bucket.timestamps.push(Date.now());
  cleanupBucket(bucket, windowMs);
  bucketMap.set(key, bucket);
  return bucket;
}

export function burstDetector(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';

  res.on('finish', () => {
    const bucket = trackBucket(ip, ipBuckets, BURST_WINDOW_MS);

    if (bucket.timestamps.length >= BURST_THRESHOLD) {
      const now = Date.now();
      if (!bucket.lastTriggeredAt || now - bucket.lastTriggeredAt > BURST_WINDOW_MS) {
        bucket.lastTriggeredAt = now;
        recordSuspicious('request_burst', {
          ip,
          path: safeLogPath(req.originalUrl || req.url),
          method: req.method,
          count: bucket.timestamps.length,
          windowMs: BURST_WINDOW_MS,
        });
      }
    }
  });

  next();
}

export function adminAbuseDetector(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (!['POST', 'PUT', 'DELETE'].includes(method)) {
    return next();
  }

  const key = req.teacher?.id || req.ip || 'unknown';

  res.on('finish', () => {
    const bucket = trackBucket(key, adminBuckets, ADMIN_ABUSE_WINDOW_MS);

    if (bucket.timestamps.length >= ADMIN_ABUSE_THRESHOLD) {
      const now = Date.now();
      if (!bucket.lastTriggeredAt || now - bucket.lastTriggeredAt > ADMIN_ABUSE_WINDOW_MS) {
        bucket.lastTriggeredAt = now;
        recordSuspicious('admin_write_spike', {
          key,
          path: safeLogPath(req.originalUrl || req.url),
          method,
          count: bucket.timestamps.length,
          windowMs: ADMIN_ABUSE_WINDOW_MS,
        });
      }
    }
  });

  next();
}
